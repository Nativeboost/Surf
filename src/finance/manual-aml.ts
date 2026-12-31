import { buyerDigest, digest, invoiceSummary, reservedInvoice } from './business-invoice';
import { amlConfig, automaticBusinessProvider, automaticBusinessReady } from './amlbot';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { randomBytes } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { businessKeyStatus, paidKeyAllows } from './issuers/paid-key';
import type { Buyer } from '../customer/invoice';
import { events, transition, transferClaims, transferKey, txHash } from './payment-events';
import { receivingConfig } from './receiving-wallet';
import { mainnetTransfers } from './tron-mainnet';
import { addressHex } from './nile';
import { admissionFacts, authentic, belongs, mandate, manualCleared, manualProvider,
  pilotReviewerEmailHash, pilotReviewerId, pilotScope, readMandate, reservedIntake, reviewDay, scopeOf, transferFacts, validAdmission, type Mandate, type Report } from './manual-aml-evidence';

const uid = 'api::live-deposit.live-deposit';
// Store the decision in an owner-specific, write-once slot. A hold survives
// removal of the mandate and cannot silently switch to a different provider.
const slot = (subject: string) => 'payer-v1-' + subject;
const cases = (app: Core.Strapi) => app.store({type:'core',name:'surf-business-aml'});
export const payerReview = async (app: Core.Strapi, subject: string) =>
  await cases(app).get({key:slot(subject)}) as Report | null;
const invalid = () => new errors.ValidationError('Проверьте полномочия, подпись, срок и данные проверки.');
type Actor = { id:number; email:string };

// Record evidence, never an authorization bit. A staged report uses the
// same immutable slot as an offline report, so even an unbound hold bars
// replacement. Eligibility always verifies it against the Worker key.
export async function recordPayerReport(app: Core.Strapi, c: Mandate, report: Report) {
  const wallet = await receivingConfig(app);
  const row = await existingBusinessOrder(app,c);
  if (!wallet || !manualMode() || !await assignedReviewer(app,c) ||
      !authentic(c,admissionFacts(c,wallet.treasury),report) ||
      Date.now()-report.at > reviewDay ||
      (report.decision==='pass' && !eligible(c,wallet.treasury,report)) ||
      await payerReview(app,c.subject)) throw invalid();
  if (row) {
    if (c.pilot!==pilotScope || !await reviewableReceipt(app,row) ||
        (report.decision==='pass' && !await queuedScreening(app,row)) ||
        report.at < new Date(row.receivedAt).getTime()) throw invalid();
    if (report.decision==='hold') {
      const result=await transition(app,row.id,'manual_aml_hold',{
        where:{id:row.id,reference:row.reference,txId:row.txId,transferIndex:row.transferIndex,
          amlStatus:'pending',paymentState:'received',sweepState:'waiting',issuerState:'not_requested'},
        data:{amlStatus:'review',paymentState:'review',sweepState:'review',nextCheckAt:null},
      },{reviewer:'admin:'+c.reviewer,scope:report.scope,reviewedAt:report.at});
      if (result.count!==1) throw invalid();
    }
  }
  await cases(app).set({key:slot(c.subject),value:report});
}

export function manualMode() {
  return process.env.SCORECHAIN_MODE === 'off' && !process.env.SCORECHAIN_API_KEY &&
    !process.env.SCORECHAIN_MIN_SCORE;
}

// The Business reviewer is the named operator, never any administrator
// merely holding the same role. Also check the persisted active account.
export function pilotReviewer(actor: Actor & {roles?: {code:string}[]}) {
  return actor?.id===pilotReviewerId && typeof actor.email==='string' &&
    digest(actor.email.trim().toLowerCase())===pilotReviewerEmailHash &&
    actor.roles?.length===1 && actor.roles[0].code==='strapi-super-admin';
}

async function assignedReviewer(app: Core.Strapi, c: Pick<Mandate,'reviewer'|'email'|'subject'>) {
  const actor = await app.db.query('admin::user').findOne({
    where:{id:c.reviewer,isActive:true,blocked:false},select:['id','email'],
    populate:{roles:{select:['code']}},
  });
  if (!actor || !isReviewer(c,actor)) return false;
  return c.subject === 'surf-account-6'
    ? pilotReviewer(actor)
    : !!actor.roles?.some((r:{code:string}) => r.code === 'strapi-super-admin');
}

// A ticket is not evidence that someone can process it. Match the admin
// route's role and actor checks without exposing staff data to checkout.
async function reviewQueueReady(app: Core.Strapi) {
  if (!manualMode()) return false;
  const c = mandate();
  if (!c) return false;
  return await assignedReviewer(app,c) && !!await receivingConfig(app);
}

// Never downgrade an existing obligation, retry a denied invoice via a second
// provider, or accept a second order under the same mandate.
async function firstOrder(app: Core.Strapi, subject:string) {
  return app.db.query(uid).findOne({where:{$or:[{amlProvider:manualProvider},
    {customerRef:subject, checkoutKind:{$in:['paid_izipay','izipay_topup']}}]}});
}
type Order = NonNullable<Awaited<ReturnType<typeof firstOrder>>>;

export function unpaidReservation(row:Order, archived=false) {
  const marker=row.amlDetails?.manual;
  return row.customerRef==='surf-account-6' && row.checkoutKind==='paid_izipay' &&
    row.productSlug==='apple-google-pay' && row.totalCents===500 && row.issuerProvider==='izipay' &&
    row.amlProvider===manualProvider && row.amlStatus==='required' && marker?.intake===reservedIntake &&
    Object.keys(row.amlDetails).length===1 && (archived ?
      Object.keys(marker).length===2 && /^live-[a-f0-9]{32}$/.test(marker.supersededBy) &&
        marker.supersededBy!==row.reference : Object.keys(marker).length===1) &&
    row.paymentState==='expired' && row.openOrderKey==null && !!row.nextCheckAt &&
    row.issuerState==='not_requested' && !row.additionalPaymentReview &&
    [row.paymentReviewReason,row.txId,row.transferIndex,row.receivedAt,row.receivedUnits,row.paidAt,
      row.sweepState,row.signedSweep,row.sweepTxId,row.treasuryTxId,row.treasuryTransferIndex,
      row.issuerAttemptAt,row.issuerCardId,row.refundTxId,row.refundedAt].every(value=>value==null);
}

export async function reservedOrders(app:Core.Strapi,subject:string) {
  const email=process.env.SURF_BUSINESS_PILOT_EMAIL?.trim().toLowerCase();
  return app.db.query(uid).findMany({where:{$or:[{amlProvider:manualProvider},
    {customerRef:subject},...(email ? [{customerEmail:email}] : [])]},orderBy:{id:'desc'}});
}

export async function existingBusinessOrder(app: Core.Strapi, c: Pick<Buyer,'subject'>) {
  const invoice=c.subject==='surf-account-6' && await reservedInvoice(app);
  if (!invoice) return firstOrder(app,c.subject);
  const rows=await reservedOrders(app,c.subject);
  // A late receipt on a superseded address is a blocking case again.
  return rows.find(row=>row.reference!==invoice.reference && !unpaidReservation(row,true)) ??
    rows.find(row=>row.reference===invoice.reference) ?? null;
}

// The public key registered in Strapi must independently match the Worker.
// A key proof identifies the reviewer. It is never a screening decision.
export async function reservedReviewer(app:Core.Strapi,buyer:Buyer) {
  const config=mandate();
  if (buyer.subject!=='surf-account-6' || config?.pilot!==pilotScope ||
      config.subject!==buyer.subject || config.email!==buyer.email || !manualMode()) return false;
  const registered=readMandate(await cases(app).get({key:'pilot-enrollment-v1-'+buyer.subject}));
  return registered?.pilot===pilotScope && registered.owner===config.owner &&
    registered.reviewer===config.reviewer && registered.key.equals(config.key) && await assignedReviewer(app,config);
}

// Only the operator-reserved 5 USDT may wait for both reports after receipt.
export async function heldCheckout(app:Core.Strapi,buyer:Buyer,treasury:string) {
  if (buyer.subject!=='surf-account-6' || app.db.dialect.client!=='postgres' ||
      !businessKeyStatus().businessKeyBound || !paidKeyAllows('apple-google-pay',buyer.subject,buyer.email) ||
      !await reservedReviewer(app,buyer)) return false;
  const invoice=await reservedInvoice(app);
  return !!invoice && invoice.operator===pilotReviewerId && invoice.owner===buyerDigest(buyer) && invoice.treasuryHash===digest(treasury) &&
    !await payerReview(app,buyer.subject);
}

// Match the reserved address and the exact pinned identity again on disclosure
// and review. A matching marker alone is never enough to release funds.
export async function heldOrder(app:Core.Strapi,row:Order) {
  if (row?.amlDetails?.manual?.intake!==reservedIntake || row.amlProvider!==manualProvider ||
      row.checkoutKind!=='paid_izipay' || row.productSlug!=='apple-google-pay' || row.totalCents!==500 ||
      row.issuerProvider!=='izipay' || row.customerRef!=='surf-account-6' || !row.customerEmail ||
      row.issuerState!=='not_requested' || row.signedSweep || row.treasuryTxId || row.additionalPaymentReview ||
      row.paymentReviewReason || !row.address || !row.treasuryAddress || row.address===row.treasuryAddress ||
      !manualMode() || !businessKeyStatus().businessKeyBound ||
      !paidKeyAllows(row.productSlug,row.customerRef,row.customerEmail)) return false;
  const invoice=await reservedInvoice(app);
  return !!invoice && invoice.operator===pilotReviewerId && invoice.reference===row.reference &&
    invoice.addressIndex===row.addressIndex &&
    invoice.owner===buyerDigest({subject:row.customerRef,email:row.customerEmail}) &&
    invoice.destinationHash===digest(row.address) && invoice.treasuryHash===digest(row.treasuryAddress) &&
    (await receivingConfig(app))?.treasury===row.treasuryAddress &&
    (await existingBusinessOrder(app,{subject:row.customerRef}))?.id===row.id;
}

// Both the log and the deposit slot must identify one and the same allocation.
async function allocatedDeposit(app:Core.Strapi,row:Order): Promise<string|null> {
  if (typeof row.txId!=='string' || !txHash.test(row.txId) ||
      !Number.isSafeInteger(row.transferIndex) || row.transferIndex<0) return null;
  const key=transferKey(row.txId,row.transferIndex);
  const slot=row.reference+':deposit';
  const claims=await app.db.query(transferClaims).findMany({
    where:{$or:[{transferKey:key},{orderSlot:slot}]},
    select:['orderReference','orderSlot','transferKey'],limit:2,
  });
  const claim=claims[0];
  return claims.length===1 && claim.orderReference===row.reference && claim.orderSlot===slot &&
    claim.transferKey===key ? claim.transferKey : null;
}

async function reviewableDeposit(app:Core.Strapi,row:Order) {
  if (!await heldOrder(app,row) || row.paymentState!=='received' || row.amlStatus!=='pending' ||
      row.sweepState!=='waiting' || row.receivedUnits!=='5000000' || row.amlDetails.manual.admission ||
      row.amlDetails.manual.transfer || row.amlDetails.manual.sender) return null;
  const at=new Date(row.receivedAt).getTime();
  if (!(at>=new Date(row.openedAt).getTime() && at<=new Date(row.expiresAt).getTime() &&
      at<=Date.now() && at+reviewDay>=Date.now())) return null;
  return allocatedDeposit(app,row);
}

export async function reviewableReceipt(app:Core.Strapi,row:Order) {
  return !!await reviewableDeposit(app,row);
}

// Legacy checkouts may already have an unpaid window. Permit public key
// registration only, without changing that row, its clock, or its decisions.
export async function pendingReservation(app:Core.Strapi,row:Order) {
  if (!await heldOrder(app,row) || row.amlStatus!=='required' ||
      Object.keys(row.amlDetails.manual).length!==1 || Object.keys(row.amlDetails).length!==1 ||
      row.txId!=null || row.receivedAt!=null || row.receivedUnits!=null || row.sweepState!=null ||
      row.transferIndex!=null || row.paidAt!=null || row.refundTxId!=null || row.refundedAt!=null ||
      !((['allocating','awaiting'].includes(row.paymentState) && row.openOrderKey===row.customerRef) ||
         unpaidReservation(row))) return false;
  return !await app.db.query(transferClaims).findOne({where:{orderReference:row.reference}});
}

// A customer can queue one case. This slot is separate from both signed
// decisions. It is never read by checkout, settlement or issuance.
type Ticket = { reference:string; requestedAt:string };
function requestKey() {
  return businessKeyStatus().businessKeyBound
    ? 'request-v1-' + process.env.SURF_IZIPAY_BUSINESS_KEY_PIN!.split(':')[2] : null;
}
async function ticket(app: Core.Strapi) {
  const key = requestKey();
  return key ? await cases(app).get({key}) as Ticket | null : null;
}

export async function customerReview(app: Core.Strapi, buyer: Buyer) {
  if (app.db.dialect.client !== 'postgres' || !requestKey() ||
      !paidKeyAllows('apple-google-pay',buyer.subject,buyer.email) || await existingBusinessOrder(app,buyer) ||
      await app.db.query('api::flex-pilot-card.flex-pilot-card').count({where:{ownerSubject:buyer.subject}}))
    return null;
  const record = await ticket(app);
  const decision = await payerReview(app,buyer.subject);
  if (decision) {
    const wallet = await receivingConfig(app);
    return {state:wallet && await manualAdmission(app,buyer,wallet.treasury) ? 'preparing' : 'support'} as const;
  }
  if (buyer.subject==='surf-account-6' && manualMode()) {
    const invoice = await reservedInvoice(app);
    if (invoice && invoice.owner===buyerDigest(buyer)) return {state:'reserved',...invoiceSummary(invoice)} as const;
  }
  if (!record && !manualMode()) return null;
  const ready = await reviewQueueReady(app);
  if (record) return {state:ready ? 'requested' : 'paused',reference:record.reference} as const;
  return {state:ready ? 'available' : 'paused'} as const;
}

export async function requestBusinessReview(app: Core.Strapi, buyer: Buyer, input: Record<string,unknown>) {
  const key = requestKey();
  if (!key || app.db.dialect.client !== 'postgres' ||
      !paidKeyAllows('apple-google-pay',buyer.subject,buyer.email) ||
      input.slug !== 'apple-google-pay' || input.quantity !== 1 || input.quotedCents !== 500 ||
      Object.keys(input).length !== 3) return null;
  return app.db.transaction(async ({trx}) => {
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const status = await customerReview(app,buyer);
    if (status?.state === 'requested' || status?.state === 'paused' || status?.state === 'reserved') return status;
    if (status?.state !== 'available' || !await app.db.query('api::card-product.card-product').count({
      where:{slug:'apple-google-pay',issuanceType:'apple_google_pay',availability:'available'},
    })) return null;
    const request = {reference:'SC-'+randomBytes(5).toString('hex').toUpperCase(),requestedAt:new Date().toISOString()};
    await cases(app).set({key,value:request});
    return {state:'requested',reference:request.reference};
  });
}

function eligible(c: Mandate, treasury: string, r: Report | null) {
  return manualMode() && !!r && authentic(c,admissionFacts(c,treasury),r) &&
    r.decision === 'pass' && r.at + reviewDay > Date.now() + 30 * 60_000;
}

// Rechecked under the regular invoice allocation lock. No configuration
// error, network failure or previous Scorechain result selects this path.
export async function manualAdmission(app: Core.Strapi, buyer: Buyer, treasury: string) {
  const c = mandate();
  if (!c || app.db.dialect.client !== 'postgres' || buyer.subject !== c.subject ||
      buyer.email !== c.email || await existingBusinessOrder(app,c)) return null;
  const r = await payerReview(app,c.subject);
  return eligible(c,treasury,r) && await assignedReviewer(app,c) ? r : null;
}

function isReviewer(c: Pick<Mandate,'reviewer'|'email'>, actor: Actor) {
  return actor.id === c.reviewer && !!actor.email?.trim() && actor.email.trim().toLowerCase() !== c.email;
}

function authorize(c: Mandate, actor: Actor) {
  if (!isReviewer(c,actor) || (c.subject==='surf-account-6' && !pilotReviewer(actor)))
    throw new errors.ForbiddenError();
}

// Only the deposit worker runs the paid address lookup. Verify its saved
// outcome against the claimed log, never a status supplied by the browser.
async function queuedScreening(app:Core.Strapi,row:Order) {
  const entries=await app.db.query(events).findMany({
    where:{reference:row.reference,eventKind:{$in:['aml_queued','tatum_sender_hold']}},
    select:['documentId','eventKind','createdAt','details'],limit:2,
  });
  if (entries.length!==1 || entries[0].eventKind!=='aml_queued') return null;
  const {details:d,createdAt,documentId}=entries[0];
  if (typeof documentId!=='string' || !/^[0-9a-f]{32}$/.test(documentId)) return null;
  const screenedAt=new Date(createdAt).getTime();
  const receivedAt=new Date(row.receivedAt).getTime();
  const log=d?.transfers?.[0];
  if (d?.tatumSender!=='not_listed' || d.overflow!==false || d.paymentState!=='received' ||
      d.txId!==row.txId || d.transferIndex!==row.transferIndex || d.receivedUnits!=='5000000' ||
      new Date(d.receivedAt).getTime()!==receivedAt || !(screenedAt>=receivedAt && screenedAt<=Date.now()) ||
      !Array.isArray(d.transfers) || d.transfers.length!==1 || log?.id!==row.txId ||
      log.index!==row.transferIndex || log.units!=='5000000' || log.at!==receivedAt) return null;
  return {screenedAt,screeningEventId:documentId};
}

// The event identifies the log. Recover its sender from the solid TRC-20
// receipt, outside the write transaction, for both stages of the review.
async function confirmedSender(row:Order) {
  const history=await mainnetTransfers(row.address,new Date(row.openedAt).toISOString());
  const t=history.transfers[0];
  if (history.overflow || history.transfers.length!==1 || t.id!==row.txId ||
      t.index!==row.transferIndex || t.units!==5000000n || t.at!==new Date(row.receivedAt).getTime() ||
      t.at<new Date(row.openedAt).getTime() || t.at>new Date(row.expiresAt).getTime() ||
      !/^[0-9a-f]{40}$/.test(t.from) || /^0+$/.test(t.from) ||
      [row.address,row.treasuryAddress].some(a=>addressHex(a)===t.from)) return null;
  return '41'+t.from;
}

// Only a fully signed, unswept reservation can acquire a second obligation.
// The original signed decisions remain attached to the same deposit claim.
function signedAndUncollected(row:Order) {
  return row.customerRef==='surf-account-6' && row.openOrderKey===row.customerRef &&
    row.amlProvider===manualProvider && row.amlDetails?.manual?.intake===reservedIntake &&
    row.paymentState==='received' && row.sweepState==='waiting_gas' && row.issuerState==='not_requested' &&
    row.nextCheckAt!=null && new Date(row.nextCheckAt).getTime()<=Date.now() &&
    (row.issuerAttempts??0)===0 && [row.priorBusinessReview,row.issuerLease,row.issuerReviewReason,
      row.issuerAttemptAt,row.issuerCardId,row.issuerFailedAt,row.issuerFeeCents,row.paymentReviewReason,
      row.signedSweep,row.sweepTxId,row.paidAt,row.treasuryTxId,row.treasuryTransferIndex,
      row.refundTxId,row.refundedAt,row.overpayment].every(value=>value==null) && manualCleared(row);
}

export async function queueSignedBusinessCheck(app:Core.Strapi,row:Order):Promise<boolean> {
  if (app.db.dialect.client!=='postgres' || !automaticBusinessReady() ||
      !signedAndUncollected(row) || !await heldOrder(app,row)) return false;
  // Never wait on a remote node while holding a database lock.
  const sender=await confirmedSender(row);
  if (!sender || sender!==row.amlDetails.manual.sender) return false;
  return app.db.transaction(async ({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    await trx.raw('SELECT id FROM surf_live_tron_deposits WHERE id = ? FOR UPDATE',[row.id]);
    const where={id:row.id,reference:row.reference,customerRef:row.customerRef,address:row.address,
      txId:row.txId,transferIndex:row.transferIndex,receivedUnits:'5000000',receivedAt:row.receivedAt,
      amlProvider:manualProvider,amlStatus:'clear',paymentState:'received',issuerState:'not_requested',
      sweepState:'waiting_gas',priorBusinessReview:{$null:true},nextCheckAt:{$lte:new Date()}};
    const current=await app.db.query(uid).findOne({where});
    const config=amlConfig();
    if (!current || !config || !automaticBusinessReady() || !signedAndUncollected(current) ||
        current.amlDetails.manual.sender!==sender || !await heldOrder(app,current) ||
        !isDeepStrictEqual(await payerReview(app,current.customerRef),current.amlDetails.manual.admission) ||
        !await allocatedDeposit(app,current) || !await queuedScreening(app,current) ||
        await app.db.query(transferClaims).findOne({where:{orderReference:current.reference,
          orderSlot:{$in:[current.reference+':treasury',current.reference+':refund']}}})) return false;
    const changed=await transition(app,current.id,'business_rescreen_queued',{where,data:{
      priorBusinessReview:current.amlDetails,amlProvider:automaticBusinessProvider,amlStatus:'queued',
      amlDetails:{threshold:config.threshold,tatumSender:'not_listed'},sweepState:'waiting',
      nextCheckAt:new Date(Math.max(Date.now(),new Date(current.receivedAt).getTime()+5*60_000)),
    }});
    return changed.count===1;
  });
}

async function reviewReceipt(app:Core.Strapi,row:Order,sender:string|null,claimKey:string,payer?:Report) {
  if (!sender) return null;
  const screening=await queuedScreening(app,row);
  if (!screening) return null;
  // Trace references for the reviewer only. Keep the signed facts and decision separate.
  return {reference:row.reference,address:row.address,txId:row.txId,index:row.transferIndex,
    receivedAt:new Date(row.receivedAt).getTime(),sender,units:'5000000',tatumSender:'not_listed',
    ...screening,transferKey:claimKey,
    ...(payer ? {payerReports:{sanctions:payer.sanctions,source:payer.source}} : {})} as const;
}

async function inspect(app: Core.Strapi, c: Mandate) {
  const cfg = await receivingConfig(app);
  if (!cfg) return {state:'wallet_unavailable'} as const;
  let row = await existingBusinessOrder(app,c);
  const r = await payerReview(app,c.subject);
  if (!row) {
    if (!r && c.pilot===pilotScope && await reservedInvoice(app))
      return {state:await heldCheckout(app,c,cfg.treasury) ? 'awaiting_transfer' : 'hold'} as const;
    if (!r) return {state:'payer', facts:admissionFacts(c,cfg.treasury)} as const;
    return {state:eligible(c,cfg.treasury,r) ? 'payer_verified' : 'hold'} as const;
  }
  if (row.amlDetails?.manual?.intake===reservedIntake && !row.amlDetails.manual.admission) {
    if (!await reservedReviewer(app,c)) return {state:'hold'} as const;
    if (!r && await pendingReservation(app,row)) return {state:'awaiting_transfer'} as const;
    const claim=await reviewableDeposit(app,row);
    if (!claim) return {state:'hold'} as const;
    if (!r) {
      const sender=await confirmedSender(row).catch(()=>null);
      return {state:'payer',facts:admissionFacts(c,cfg.treasury),
        receipt:await reviewReceipt(app,row,sender,claim)} as const;
    }
    // Keep the receipt pending until both genuine signatures can be committed together.
    row={...row,amlDetails:{manual:{intake:reservedIntake,admission:r}}};
  }
  if (!belongs(c,row) || !validAdmission(c,row) || row.treasuryAddress !== cfg.treasury ||
      !r || row.amlDetails.manual.admission.signature !== r.signature) return {state:'hold'} as const;
  if (manualCleared(row)) return {state:'transfer_verified'} as const;
  if (['allocating','awaiting'].includes(row.paymentState) && row.amlStatus === 'required')
    return {state:'awaiting_transfer'} as const;
  if (row.paymentState !== 'received' || row.amlStatus !== 'pending' ||
      row.sweepState !== 'waiting' || row.issuerState !== 'not_requested' || row.amlDetails.manual.transfer ||
      row.receivedUnits !== '5000000' || row.paymentReviewReason || row.treasuryTxId || row.signedSweep)
    return {state:'hold'} as const;
  const claim=await allocatedDeposit(app,row);
  if (!claim) return {state:'hold'} as const;
  const sender=await confirmedSender(row);
  if (!sender) return {state:'hold'} as const;
  const receipt=row.amlDetails.manual.intake===reservedIntake
    ? await reviewReceipt(app,row,sender,claim,row.amlDetails.manual.admission) : undefined;
  return {state:'transfer',facts:transferFacts(c,row,sender),row,receipt} as const;
}

export async function businessReview(app: Core.Strapi, actor: Actor) {
  const c = mandate();
  if (app.db.dialect.client !== 'postgres') return {state:'unassigned'};
  if (process.env.SURF_BUSINESS_PILOT_SUBJECT==='surf-account-6' && !pilotReviewer(actor))
    throw new errors.ForbiddenError();
  const request = await ticket(app);
  if (!c) return {state:'unassigned',request};
  authorize(c,actor);
  if (!await assignedReviewer(app,c)) throw new errors.ForbiddenError();
  const result = await inspect(app,c);
  if (!result.facts) return {state:result.state,request};
  return {state:result.state,request,subject:c.subject,facts:result.facts,scope:scopeOf(result.facts),
    ...('receipt' in result && result.receipt!==undefined ? {receipt:result.receipt} : {})};
}

export async function submitBusinessReview(app: Core.Strapi, actor: Actor, body: unknown) {
  const c = mandate();
  if (app.db.dialect.client !== 'postgres' || !c) throw invalid();
  authorize(c,actor);
  if (!await assignedReviewer(app,c)) throw new errors.ForbiddenError();
  const result = await inspect(app,c);
  const report = body as Report;
  if (!result.facts || !authentic(c,result.facts,report) || Date.now()-report.at > reviewDay ||
      (report.decision==='pass' && 'receipt' in result && result.receipt===null)) throw invalid();
  if (result.state === 'payer') {
    if (report.decision === 'pass' && !eligible(c,result.facts.treasury,report)) throw invalid();
    return app.db.transaction(async ({trx}) => {
      await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
      // Another container may have activated a successor since inspect().
      if (c.pilot===pilotScope && await reservedInvoice(app) && !await reservedReviewer(app,c)) throw invalid();
      await recordPayerReport(app,c,report);
      return {state:report.decision === 'pass' ? 'payer_verified' : 'hold'};
    });
  }
  const {row,facts} = result;
  const pass = report.decision === 'pass';
  const amlDetails = {manual:{...row.amlDetails.manual,sender:facts.sender,transfer:report}};
  if (pass && !manualCleared({...row,amlStatus:'clear',amlDetails})) throw invalid();
  const changed = await transition(app,row.id,pass ? 'manual_aml_verified' : 'manual_aml_hold',{
    where:{id:row.id,reference:row.reference,customerRef:c.subject,customerEmail:c.email,
      checkoutKind:'paid_izipay',productSlug:'apple-google-pay',issuerProvider:'izipay',totalCents:500,
      amlProvider:manualProvider,amlStatus:'pending',paymentState:'received',sweepState:'waiting',
      issuerState:'not_requested',address:row.address,treasuryAddress:row.treasuryAddress,txId:row.txId,
      transferIndex:row.transferIndex,receivedAt:row.receivedAt,receivedUnits:'5000000',
      $or:[{additionalPaymentReview:{$null:true}},{additionalPaymentReview:false}]},
    data:{amlDetails,...(pass ? {amlStatus:'clear',nextCheckAt:new Date()} :
      {amlStatus:'review',paymentState:'review',sweepState:'review',nextCheckAt:null})},
  },{reviewer:'admin:'+actor.id,scope:report.scope,reviewedAt:report.at});
  if (changed.count !== 1) throw invalid();
  return {state:pass ? 'transfer_verified' : 'hold'};
}
