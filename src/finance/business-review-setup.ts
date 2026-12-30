import { buyerDigest, digest, invoiceSummary, reservedInvoice } from './business-invoice';
import { businessCollectionStatus } from './business-collection-status';
import { businessPilotPrice, createLiveDeposit, liveInvoice, renewableOrder, renewBusinessInvoice, reserveBusinessInvoice } from './live-deposit';
import { createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { businessKeyStatus } from './issuers/paid-key';
import { existingBusinessOrder, heldCheckout, manualMode, pendingReservation, reviewableReceipt, payerReview, recordPayerReport, supportReviewer } from './manual-aml';
import { admissionFacts, mandate, pilotScope, readMandate, scopeOf, type PilotGrant, type Report } from './manual-aml-evidence';
import { issuanceConfig, paidWebhookSecret, topUpLimits } from './paid-card-policy';
import { receivingConfig } from './receiving-wallet';

type Actor = {id:number; email:string; roles?:{code:string}[]};
const reviewer = 2;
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
  const assigned = !!current && supportReviewer(current);
  const email = process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? '';
  const pinned = businessKeyStatus().businessKeyBound &&
    subject === process.env.SURF_BUSINESS_PILOT_SUBJECT && email !== 'support@surf.cards';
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
  if (!actor?.roles?.some(role=>role.code==='strapi-super-admin') ||
      !Number.isSafeInteger(actor.id) || actor.id===reviewer || app.db.dialect.client!=='postgres')
    throw new errors.ForbiddenError();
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
  if (!supportReviewer(actor) || app.db.dialect.client!=='postgres') throw new errors.ForbiddenError();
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
    if (reserved && reserved.owner!==owner) throw unavailable();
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

// Operators receive only public setup data. Treasury facts are restricted
// to the assigned reviewer. No private signing material leaves the device.
export async function reviewSetup(app: Core.Strapi, actor: Actor) {
  const operator = actor?.roles?.some(r=>r.code==='strapi-super-admin');
  if (!operator && !supportReviewer(actor)) throw new errors.ForbiddenError();
  if (app.db.dialect.client !== 'postgres') return {checks:null};
  const {assigned,pinned,owner} = await enrollment(app);
  if (!operator && !assigned) throw new errors.ForbiddenError();
  const config = mandate();
  const wallet = await receivingConfig(app);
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
    (process.env.SURF_BUSINESS_AML_MANDATE!==undefined && !checks.enrolled) ||
    (proposal && config && (config.pilot!==pilotScope ||
      config.key.export({type:'spki',format:'der'}).toString('base64')!==proposal.spki));
  if (invalid) return {checks:{...checks,enrolled:false},conflict:true};
  const reserved = await reservedInvoice(app);
  if (reserved && (reserved.owner!==owner || (config && !proposal)))
    return {checks:{...checks,enrolled:false},conflict:true};
  const buyer={subject,email:process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? ''};
  const order=reserved ? await existingBusinessOrder(app,buyer) : null;
  if (order && (order.reference!==reserved?.reference || order.customerRef!==subject ||
      order.customerEmail!==buyer.email)) return {checks,conflict:true};
  const invoice = reserved ? {invoice:invoiceSummary(reserved),
    registration:{
      checkedAt:new Date().toISOString(),
      role:operator ? 'operator' : 'reviewer',
      // A display-only identifier. Decisions and bindings always use the full key.
      keyId:proposal ? digest(proposal.spki).slice(0,16) : null,
    },
    ...(operator ? {issuerTopUpBps:reserved.issuerTopUpBps,
      ...(reserved.operator===actor.id && (!order || ['allocating','awaiting','received'].includes(order.paymentState))
        ? {collection:await businessCollectionStatus(app)} : {})} : {})} : {};
  if (operator && reserved && order) {
    const current=await liveInvoice(app,buyer,reserved.reference);
    const qrReady=!!current && current.state==='awaiting' && !!current.address && !!current.qr &&
      current.totalCents===500 && digest(current.address)===reserved.destinationHash &&
      new Date(current.expiresAt).getTime()>Date.now();
    Object.assign(invoice,{payment:{state:current?.state,expiresAt:current?.expiresAt,qrReady}});
  }
  if (proposal && !config && (order || await payerReview(app,subject)))
    return {checks,proposal,awaitingBinding:true,...invoice};
  if (operator) {
    const canReserve = !reserved && checks.receiving && checks.issue && checks.hook && checks.limits && await unused(app);
    const canOpen = reserved && !order && reserved.operator===actor.id && wallet && checks.issue &&
      checks.hook && checks.limits && await heldCheckout(app,buyer,wallet.treasury);
    const canRenew = reserved && order?.paymentState==='expired' && reserved.operator===actor.id &&
      checks.issue && checks.hook && checks.limits && await renewableOrder(app,buyer);
    const quoteReady=canOpen && await businessPilotPrice(app,buyer).catch(()=>null)===5;
    return {checks,...invoice,...(proposal ? {proposal} : {}),...(canReserve ? {canReserve:true} : {}),
      ...(canRenew ? {canRenew:true} : {}),...(quoteReady ? {quoteReady:true} : {}),
      ...(canOpen ? {canOpen:true} : {})};
  }
  if (!config) {
    // Register a public key first. This step does not solicit or accept an
    // early transfer assessment, disclose an address or start the clock.
    if (reserved && (!order || await pendingReservation(app,order))) {
      if (!await unused(app,false,true)) return {checks,conflict:true};
      return {checks,...invoice,proposal,enrollmentOwner:owner,waitingForReceipt:true};
    }
    if (order && !await reviewableReceipt(app,order)) return {checks,...invoice,waitingForReceipt:true};
    if (!await unused(app,true)) return {checks,conflict:true};
    const facts = wallet?.treasury ? admissionFacts({owner,reviewer,pilot:pilotScope},wallet.treasury) : undefined;
    return {checks,proposal,...invoice,enrollmentOwner:owner,
      ...(facts ? {intake:{facts,scope:scopeOf(facts)}} : {})};
  }
  const template = await readFile(join(process.cwd(),'tools','business-review.html'),'utf8');
  const signer = template.replace('__VERIFIED_OWNER__',owner)
    .replace('__ENROLLMENT_MODE__',config.pilot ?? 'document')
    .replace('__REVIEWER_SPKI__',config.key.export({type:'spki',format:'der'}).toString('base64'));
  if (!signer.includes(owner)) throw new Error('Invalid reviewer template');
  return {checks,proposal,...invoice,signer,...(config.pilot===pilotScope ? {device:{
    owner,spki:config.key.export({type:'spki',format:'der'}).toString('base64')
  }} : {})};
}
