import { buyerDigest, digest, invoiceSummary, reservedInvoice } from './business-invoice';
import { businessCollectionStatus } from './business-collection-status';
import { businessPilotPrice, createLiveDeposit, liveInvoice, renewableOrder, renewBusinessInvoice, reserveBusinessInvoice } from './live-deposit';
import { createHash, randomBytes, verify } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { businessKeyStatus } from './issuers/paid-key';
import { existingBusinessOrder, heldCheckout, heldOrder, manualMode, pendingReservation, reviewableReceipt, payerReview, recordPayerReport, pilotReviewer, reservedReviewer } from './manual-aml';
import { directBusinessIssue, verifyBusinessReceipt, admissionFacts, mandate, manualCleared, pilotReviewerId as reviewer, pilotReviewerEmailHash, pilotScope, readMandate, scopeOf, type PilotGrant, type Report } from './manual-aml-evidence';
import { issuanceConfig, paidWebhookSecret, topUpLimits } from './paid-card-policy';
import { receivingConfig } from './receiving-wallet';

type Actor = {id:number; email:string; roles?:{code:string}[]};
const subject = 'surf-account-6';
const slot = 'pilot-enrollment-v1-' + subject;
const cases = (app:Core.Strapi) => app.store({type:'core',name:'surf-business-aml'});
const unavailable = () => new errors.ValidationError('Нельзя изменить мандат. Обновите статус Business.');

// Strapi's scoped get() uses findOne and can return null for an unrecognised
// record type. Do not mistake an undecodable or duplicate row for a free slot.
async function consistentSlot(app:Core.Strapi, grant:PilotGrant|null|undefined) {
  const count = await app.db.query('strapi::core-store').count({
    where:{key:'core_surf-business-aml_'+slot,environment:null,tag:null},
  });
  return count === (grant == null ? 0 : 1);
}

async function enrollment(app: Core.Strapi) {
  const current = await app.db.query('admin::user').findOne({
    where:{id:reviewer,isActive:true,blocked:false},select:['id','email'],
    populate:{roles:{select:['code']}},
  });
  const assigned = !!current && pilotReviewer(current);
  const email = process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? '';
  const pinned = businessKeyStatus().businessKeyBound &&
    subject === process.env.SURF_BUSINESS_PILOT_SUBJECT && !!email && digest(email.trim())!==pilotReviewerEmailHash;
  const owner = createHash('sha256').update(subject+'\n'+email).digest('hex');
  return {assigned,pinned,owner};
}

async function unused(app:Core.Strapi,allowReceipt=false,keyOnly=false) {
  const order = await existingBusinessOrder(app,{subject});
  return process.env.SURF_BUSINESS_AML_MANDATE===undefined &&
    !await payerReview(app,subject) && (!order || (allowReceipt && await reviewableReceipt(app,order)) ||
      (keyOnly && await pendingReservation(app,order))) &&
    !await app.db.query('api::flex-pilot-card.flex-pilot-card').count({where:{ownerSubject:subject}});
}

// Only the reserving operator can open this invoice for the pinned customer.
// The QR and address stay in the authenticated customer view.
export async function issueBusinessInvoice(app:Core.Strapi, actor:Actor, input:unknown) {
  if (!pilotReviewer(actor) || app.db.dialect.client!=='postgres') throw new errors.ForbiddenError();
  const account=await enrollment(app);
  if (!account.assigned || !account.pinned) throw new errors.ForbiddenError();
  const body = input as Record<string,unknown>;
  const keys = body && Object.keys(body).sort().join(',');
  const open = keys==='quantity,quotedCents,reference,slug';
  const renew = keys==='quantity,quotedCents,renew,slug';
  if (!body || (!open && !renew && keys!=='quantity,quotedCents,slug') ||
      body.slug!=='apple-google-pay' || body.quantity!==1 || body.quotedCents!==500)
    throw new errors.ValidationError('Invalid Business invoice terms.');
  const buyer = {subject,email:process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? ''};
  if (open || renew) {
    const invoice=await reservedInvoice(app);
    if (!invoice || invoice.reference!==(renew ? body.renew : body.reference) || invoice.operator!==actor.id ||
        invoice.owner!==buyerDigest(buyer) || !businessKeyStatus().businessKeyBound)
      throw new errors.ForbiddenError();
    if (renew) return renewBusinessInvoice(app,buyer,invoice.reference);
    const current=await existingBusinessOrder(app,buyer);
    if (current) {
      if (current.reference!==invoice.reference || current.customerRef!==subject ||
          current.customerEmail!==buyer.email) throw unavailable();
      return {reference:invoice.reference};
    }
    return createLiveDeposit(app,buyer,{slug:invoice.slug,quantity:1,quotedCents:invoice.amountCents,
      nonce:randomBytes(16).toString('hex')});
  }
  return reserveBusinessInvoice(app,buyer,actor.id,async()=>{
    const state = await enrollment(app);
    const proposal = await cases(app).get({key:slot}) as PilotGrant|null;
    return state.assigned && state.pinned && manualMode() && await unused(app) &&
      (!proposal || readMandate(proposal)?.pilot===pilotScope);
  });
}

// A public enrollment is a proposal for the operator, never an authorization.
// Only the independently installed Worker binding is trusted for signing.
export async function createBusinessMandate(app:Core.Strapi, actor:Actor, body:unknown) {
  if (!pilotReviewer(actor) || app.db.dialect.client!=='postgres') throw new errors.ForbiddenError();
  if (!body || typeof body!=='object') throw unavailable();
  const fields = Object.keys(body).sort().join(',');
  if (fields!=='proof,spki' && fields!=='proof,report,spki') throw unavailable();
  const {spki,proof,report} = body as Record<string,unknown>;
  if (typeof spki!=='string' || typeof proof!=='string' || spki.length>200 || proof.length!==88) throw unavailable();
  return app.db.transaction(async ({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const {assigned,pinned,owner} = await enrollment(app);
    if (!assigned || !pinned || !manualMode() || !await unused(app,true,fields==='proof,spki')) throw unavailable();
    const reserved=await reservedInvoice(app);
    if (reserved && (reserved.owner!==owner || reserved.operator!==reviewer)) throw unavailable();
    const proposal:PilotGrant = {pilot:pilotScope,owner,reviewer,spki,proof};
    const candidate = readMandate(proposal);
    if (!candidate || candidate.pilot!==pilotScope) throw unavailable();
    const store = cases(app);
    const saved = await store.get({key:slot}) as PilotGrant|null;
    if (!await consistentSlot(app,saved) ||
        (saved!=null && (saved.spki!==spki || readMandate(saved)?.pilot!==pilotScope))) throw unavailable();
    if (fields==='proof,report,spki') {
      // The combined enrollment path is only for a first-time signature.
      // Do not record a new decision if a previously bound key goes offline.
      if (saved && reserved && await existingBusinessOrder(app,{subject})) throw unavailable();
      if (!report || typeof report!=='object' || Array.isArray(report)) throw unavailable();
      await recordPayerReport(app,candidate,report as Report);
    }
    if (saved) return saved;
    await store.set({key:slot,value:proposal});
    const confirmed = await store.get({key:slot}) as PilotGrant|null;
    if (!confirmed || confirmed.spki!==spki || confirmed.proof!==proof ||
        readMandate(confirmed)?.pilot!==pilotScope || !await consistentSlot(app,confirmed)) throw unavailable();
    return confirmed;
  });
}

// The incident identifies an access problem. It cannot grant signing rights.
// One immutable record per paid reference. Never accept keys, reports, contact
// details or free text from the browser here.
const accessSlot=(reference:string)=>'signing-access-v1-'+reference;
type AccessIncident={
  id:string; reference:string; openedAt:string; actor:number; keyDigest:string; receiptDigest:string;
};
async function accessIncident(app:Core.Strapi,reference:string) {
  const record=await cases(app).get({key:accessSlot(reference)}) as AccessIncident|null;
  if (record==null) return null;
  if (record.reference!==reference || record.actor!==reviewer || !/^KR-[0-9A-F]{24}$/.test(record.id) ||
      typeof record.openedAt!=='string' || !Number.isFinite(Date.parse(record.openedAt)) ||
      ![record.keyDigest,record.receiptDigest].every(value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value)))
    throw unavailable();
  return record;
}
function incidentSummary(record:AccessIncident) {
  const {id,reference,openedAt,keyDigest}=record;
  return {id,reference,openedAt,keyId:keyDigest.slice(0,16)};
}
function receiptDigestOf(row:NonNullable<Awaited<ReturnType<typeof existingBusinessOrder>>>) {
  return digest(JSON.stringify([row.reference,row.txId,row.transferIndex,row.receivedUnits,
    new Date(row.receivedAt).getTime(),row.address,row.treasuryAddress]));
}
const recordCount=(app:Core.Strapi,key:string)=>app.db.query('strapi::core-store').count({
  where:{key:'core_surf-business-aml_'+key,environment:null,tag:null},
});
export async function requestSigningRecovery(app:Core.Strapi, actor:Actor, body:unknown) {
  if (!pilotReviewer(actor) || app.db.dialect.client!=='postgres') throw new errors.ForbiddenError();
  const input=body as Record<string,unknown>;
  if (!input || typeof input!=='object' || Array.isArray(input) ||
      Object.keys(input).sort().join(',')!=='keyId,reference' || typeof input.reference!=='string' ||
      !/^live-[a-f0-9]{32}$/.test(input.reference) || typeof input.keyId!=='string') throw unavailable();
  return app.db.transaction(async ({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const config=mandate();
    if (!config || config.subject!==subject || config.pilot!==pilotScope ||
        !await reservedReviewer(app,config) || await payerReview(app,subject)) throw unavailable();
    const saved=await cases(app).get({key:slot}) as PilotGrant|null;
    if (!saved || !await consistentSlot(app,saved)) throw unavailable();
    const keyDigest=digest(saved.spki);
    const row=await existingBusinessOrder(app,config);
    if (keyDigest.slice(0,16)!==input.keyId || !row || row.reference!==input.reference ||
        row.customerEmail!==config.email || !await reviewableReceipt(app,row)) throw unavailable();
    const reference=String(row.reference);
    const receiptDigest=receiptDigestOf(row);
    const key=accessSlot(reference);
    const count=()=>recordCount(app,key);
    const before=await accessIncident(app,reference);
    if (await count()!==(before ? 1 : 0)) throw unavailable();
    const record=before ?? {id:'KR-'+randomBytes(12).toString('hex').toUpperCase(),
      reference,openedAt:new Date().toISOString(),actor:actor.id,keyDigest,receiptDigest};
    if (!before) await cases(app).set({key,value:record});
    const confirmed=await accessIncident(app,reference);
    if (!confirmed || confirmed.id!==record.id || confirmed.receiptDigest!==receiptDigest ||
        confirmed.keyDigest!==keyDigest || await count()!==1) throw unavailable();
    return incidentSummary(confirmed);
  });
}

// Separate from enrollment. A paid, unsigned reservation may have one proposed
// successor. The Worker pin must change out of band before a POST can commit it.
type Rotation={
  incidentId:string; reference:string; receiptDigest:string; proposedAt:string;
  actor:number; previous:PilotGrant; replacement:PilotGrant; rotationProof:string;
};
const rotationSlot=(reference:string)=>'signing-rotation-v1-'+reference;
const activatedSlot=(reference:string)=>'signing-activated-v1-'+reference;
function validRotation(r:Rotation,incident:AccessIncident) {
  const c=readMandate(r?.replacement);
  if (!c || c.pilot!==pilotScope || readMandate(r.previous)?.pilot!==pilotScope ||
      r.previous.spki===r.replacement.spki || r.actor!==reviewer ||
      r.reference!==incident.reference || r.incidentId!==incident.id ||
      digest(r.previous.spki)!==incident.keyDigest || r.receiptDigest!==incident.receiptDigest ||
      !Number.isFinite(Date.parse(r.proposedAt)) || typeof r.rotationProof!=='string' ||
      !/^[A-Za-z0-9+/]{86}==$/.test(r.rotationProof)) return false;
  const challenge=['surf-business-reviewer-rotation-v1',c.owner,r.reference,r.incidentId,
    r.previous.spki,r.replacement.spki];
  const sig=Buffer.from(r.rotationProof,'base64');
  return sig.toString('base64')===r.rotationProof && verify('sha256',Buffer.from(JSON.stringify(challenge)),
    {key:c.key,dsaEncoding:'ieee-p1363'},sig);
}

async function proposedKey(app:Core.Strapi,incident:AccessIncident) {
  const key=rotationSlot(incident.reference);
  const r=await cases(app).get({key}) as Rotation|null;
  if (await recordCount(app,key)!==(r==null?0:1) || (r!=null && !validRotation(r,incident))) throw unavailable();
  return r;
}

async function unsignedReceipt(app:Core.Strapi,incident:AccessIncident) {
  const row=await existingBusinessOrder(app,{subject});
  return !!row && row.reference===incident.reference && receiptDigestOf(row)===incident.receiptDigest &&
    row.customerEmail===process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() &&
    !row.paidAt && !row.refundTxId && !row.refundedAt && !row.issuerAttemptAt && !row.issuerCardId &&
    !row.sweepTxId && await reviewableReceipt(app,row) &&
    await recordCount(app,accessSlot(incident.reference))===1 &&
    await recordCount(app,'payer-v1-'+subject)===0 && !await payerReview(app,subject) &&
    await recordCount(app,activatedSlot(incident.reference))===0 &&
    !await app.db.query('api::flex-pilot-card.flex-pilot-card').count({where:{ownerSubject:subject}});
}

function rotationView(r:Rotation,ready:boolean) {
  return {incidentId:r.incidentId,reference:r.reference,keyId:digest(r.replacement.spki).slice(0,16),
    replacement:r.replacement,ready};
}

export async function rotateSigningKey(app:Core.Strapi,actor:Actor,body:unknown) {
  if (!pilotReviewer(actor) || app.db.dialect.client!=='postgres') throw new errors.ForbiddenError();
  if (!body || typeof body!=='object' || Array.isArray(body)) throw unavailable();
  const {reference,incidentId,proof,rotationProof,spki,action}=body as Record<string,unknown>;
  const fields=Object.keys(body).sort().join(',');
  if (typeof reference!=='string' || !/^live-[a-f0-9]{32}$/.test(reference) ||
      typeof spki!=='string' || spki.length>200 ||
      !(action==='prepare' && fields==='action,incidentId,proof,reference,rotationProof,spki' ||
        action==='activate' && fields==='action,incidentId,reference,spki')) throw unavailable();
  return app.db.transaction(async({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const {assigned,pinned,owner}=await enrollment(app);
    const c=mandate();
    const store=cases(app);
    const incident=await accessIncident(app,reference);
    const previous=await store.get({key:slot}) as PilotGrant|null;
    if (!assigned || !pinned || !manualMode() || c?.pilot!==pilotScope || c.owner!==owner ||
        !incident || incident.id!==incidentId || !previous || !await consistentSlot(app,previous) ||
        readMandate(previous)?.pilot!==pilotScope || digest(previous.spki)!==incident.keyDigest ||
        !await unsignedReceipt(app,incident)) throw unavailable();
    const stored=await proposedKey(app,incident);
    if (action==='prepare') {
      if (!await reservedReviewer(app,c) || typeof proof!=='string' || typeof rotationProof!=='string') throw unavailable();
      const replacement:PilotGrant={pilot:pilotScope,owner,reviewer,spki,proof};
      const attempt={previous,replacement,rotationProof,actor:actor.id,incidentId:incident.id,
        reference,receiptDigest:incident.receiptDigest,proposedAt:new Date().toISOString()};
      if (!validRotation(attempt,incident) || (stored && stored.replacement.spki!==spki)) throw unavailable();
      if (!stored) await store.set({key:rotationSlot(reference),value:attempt});
      const result=await proposedKey(app,incident);
      if (!result || result.replacement.spki!==spki) throw unavailable();
      return rotationView(result,false);
    }
    // The browser cannot supply the trusted pin or substitute a new public key at activation.
    if (!stored || stored.replacement.spki!==spki || stored.previous.proof!==previous.proof ||
        c.key.export({type:'spki',format:'der'}).toString('base64')!==spki) throw unavailable();
    const key=activatedSlot(reference);
    const event={incidentId:incident.id,reference,actor:actor.id,at:new Date().toISOString(),
      previous:incident.keyDigest,replacement:digest(spki),receiptDigest:incident.receiptDigest};
    await store.set({key,value:event});
    await store.set({key:slot,value:stored.replacement});
    const audit=await store.get({key}) as typeof event|null;
    if (audit?.replacement!==event.replacement || audit?.incidentId!==incident.id ||
        await recordCount(app,key)!==1 || !await consistentSlot(app,stored.replacement) ||
        !await reservedReviewer(app,c)) throw unavailable();
    return {reference,activated:true,keyId:event.replacement.slice(0,16)};
  });
}

// Operators receive only public setup data. Treasury facts are restricted
// to the assigned reviewer. No private signing material leaves the device.
export async function reviewSetup(app: Core.Strapi, actor: Actor) {
  const operator = actor?.roles?.some(r=>r.code==='strapi-super-admin');
  if (!operator) throw new errors.ForbiddenError();
  const combined = pilotReviewer(actor);
  if (app.db.dialect.client !== 'postgres') return {checks:null};
  const {assigned,pinned,owner} = await enrollment(app);
  const config = mandate();
  const wallet = await receivingConfig(app,verifyBusinessReceipt());
  const checks = {
    assigned, pinned, manual:manualMode(),
    receiving:!!wallet,
    issue:!!issuanceConfig(), hook:!!paidWebhookSecret(), limits:!!topUpLimits(),
    enrolled:!!config && config.reviewer===reviewer && config.subject===subject && pinned,
  };
  if (!assigned || !pinned || !checks.manual) return {checks};
  const saved = await cases(app).get({key:slot}) as PilotGrant|null;
  const proposal = saved && readMandate(saved)?.pilot===pilotScope ? saved : undefined;
  const invalid = !await consistentSlot(app,saved) || (saved!=null && !proposal) ||
    (process.env.SURF_BUSINESS_AML_MANDATE!==undefined && !checks.enrolled);
  if (invalid) return {checks:{...checks,enrolled:false},conflict:true};
  const reserved = await reservedInvoice(app);
  if (reserved && (reserved.owner!==owner || reserved.operator!==reviewer || (config && !proposal)))
    return {checks:{...checks,enrolled:false},conflict:true};
  const incident=reserved ? await accessIncident(app,reserved.reference).catch(()=>null) : null;
  const workerKey=config?.key.export({type:'spki',format:'der'}).toString('base64');
  const pending=combined && proposal && incident && config?.pilot===pilotScope &&
    incident.keyDigest===digest(proposal.spki) && await unsignedReceipt(app,incident);
  const next=pending && incident ? await proposedKey(app,incident) : null;
  const changed=!!(proposal && config && (config.pilot!==pilotScope || workerKey!==proposal.spki));
  if (changed && (!next || next.replacement.spki!==workerKey))
    return {checks:{...checks,enrolled:false},conflict:true};
  const buyer={subject,email:process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? ''};
  const order=reserved ? await existingBusinessOrder(app,buyer) : null;
  if (order && (order.reference!==reserved?.reference || order.customerRef!==subject ||
      order.customerEmail!==buyer.email)) return {checks,conflict:true};
  const registration={
    checkedAt:new Date().toISOString(),
    role:combined ? 'operator_reviewer' : 'operator',
    keyId:proposal ? digest(proposal.spki).slice(0,16) : null,
  };
  const direct = verifyBusinessReceipt();
  const invoice = reserved ? {invoice:invoiceSummary(reserved),issuerTopUpBps:reserved.issuerTopUpBps,
    ...(!direct && combined && (!order || ['allocating','awaiting','received'].includes(order.paymentState))
      ? await businessCollectionStatus(app) : {})} : {};
  if (reserved && order) {
    const current=await liveInvoice(app,buyer,reserved.reference);
    const qrReady=!!current && current.state==='awaiting' && !!current.address && !!current.qr &&
      current.totalCents===500 && digest(current.address)===reserved.destinationHash &&
      new Date(current.expiresAt).getTime()>Date.now();
    Object.assign(invoice,{payment:{state:current?.state,expiresAt:current?.expiresAt,qrReady}});
    // This is a read-only summary. Only the issuer worker can request a card.
    if (direct && current && !changed && checks.enrolled && wallet?.treasury===order.treasuryAddress &&
        ['received','confirmed'].includes(order.paymentState) && manualCleared(order) &&
        (await payerReview(app,subject))?.signature===order.amlDetails.manual.admission.signature)
      return {checks,registration,proposal,...invoice,reviewComplete:true,
        verificationPending:order.paymentState==='received',
        issuePaused:order.sweepState==='custody' && order.issuerState==='not_requested' && !directBusinessIssue()};
  }
  // Collection is an outbound transfer. Only the assigned operator can
  // resolve a real gas wait after both signed decisions. Never gate intake.
  let funding:{trxFundingAddress?:string}={};
  if (!direct && combined && checks.enrolled && reserved && order?.paymentState==='received' &&
      order.sweepState==='waiting_gas' && manualCleared(order) &&
      ('collection' in invoice && (invoice.collection==='inactive' || invoice.collection==='low'))) {
    const current=await existingBusinessOrder(app,buyer);
    if (current?.id===order.id && current.reference===reserved.reference &&
        current.paymentState==='received' && current.sweepState==='waiting_gas' &&
        !current.sweepTxId && manualCleared(current) && await heldOrder(app,current))
      funding={trxFundingAddress:current.address};
  }
  const overview={checks,...funding,...invoice,...(incident && order ? {signingIncident:incidentSummary(incident)} : {}),
    ...(pending ? {canRotate:true} : {}),...(next ? {rotation:rotationView(next,changed)} : {}),
    ...(reserved || combined || proposal ? {registration} : {}),
    ...(proposal ? {proposal} : {})};
  if (changed) return {...overview,checks:{...checks,enrolled:false}};
  if (proposal && !config && (order || await payerReview(app,subject)))
    return {...overview,awaitingBinding:true};
  if (!combined) return overview;

  // A single response drives the two panels. Never skip the key setup or
  // the signed case simply because the reviewer is also the operator.
  const ready = (!direct || directBusinessIssue()) && checks.receiving && checks.issue && checks.hook && checks.limits;
  const canReserve = !reserved && ready && await unused(app);
  const canOpen = reserved && !order && wallet && ready && await heldCheckout(app,buyer,wallet.treasury);
  const canRenew = reserved && order?.paymentState==='expired' && ready && await renewableOrder(app,buyer);
  const quoteReady=canOpen && await businessPilotPrice(app,buyer).catch(()=>null)===5;
  const panel={...overview,...(canReserve ? {canReserve:true} : {}),
    ...(canRenew ? {canRenew:true} : {}),...(quoteReady ? {quoteReady:true} : {}),
    ...(canOpen ? {canOpen:true} : {})};
  if (!config) {
    // Register a public key first. This step does not solicit or accept an
    // early transfer assessment, disclose an address or start the clock.
    if (reserved && (!order || await pendingReservation(app,order))) {
      if (!await unused(app,false,true)) return {checks,conflict:true};
      return {...panel,enrollmentOwner:owner,waitingForReceipt:true};
    }
    if (order && !await reviewableReceipt(app,order)) return {...panel,waitingForReceipt:true};
    if (!await unused(app,true)) return {checks,conflict:true};
    const facts = wallet?.treasury ? admissionFacts({owner,reviewer,pilot:pilotScope},wallet.treasury) : undefined;
    return {...panel,enrollmentOwner:owner,
      ...(facts ? {intake:{facts,scope:scopeOf(facts)}} : {})};
  }
  const template = await readFile(join(process.cwd(),'tools','business-review.html'),'utf8');
  const signer = template.replace('__VERIFIED_OWNER__',owner)
    .replace('__ENROLLMENT_MODE__',config.pilot ?? 'document')
    .replace('__REVIEWER_SPKI__',config.key.export({type:'spki',format:'der'}).toString('base64'));
  if (!signer.includes(owner)) throw new Error('Invalid reviewer template');
  return {...panel,signer,...(config.pilot===pilotScope ? {device:{
    owner,spki:config.key.export({type:'spki',format:'der'}).toString('base64')
  }} : {})};
}
