import { invoiceSummary, reservedInvoice } from './business-invoice';
import { reserveBusinessInvoice } from './live-deposit';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { businessKeyStatus } from './issuers/paid-key';
import { existingBusinessOrder, manualMode, payerReview, recordPayerReport, supportReviewer } from './manual-aml';
import { admissionFacts, mandate, pilotScope, readMandate, scopeOf, type PilotGrant, type Report } from './manual-aml-evidence';
import { issuanceConfig, paidWebhookSecret, topUpLimits } from './paid-card-policy';
import { receivingConfig } from './receiving-wallet';

type Actor = {id:number; email:string; roles?:{code:string}[]};
const reviewer = 2;
const subject = 'surf-account-6';
const slot = 'pilot-enrollment-v1-' + subject;
const cases = (app:Core.Strapi) => app.store({type:'core',name:'surf-business-aml'});
const unavailable = () => new errors.ValidationError('Нельзя изменить мандат. Обновите статус Business.');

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

async function unused(app:Core.Strapi) {
  return process.env.SURF_BUSINESS_AML_MANDATE===undefined &&
    !await payerReview(app,subject) && !await existingBusinessOrder(app,{subject}) &&
    !await app.db.query('api::flex-pilot-card.flex-pilot-card').count({where:{ownerSubject:subject}});
}

// The operator can reserve only the fixed invitation. Owner identity for
// payment still comes from the independent authenticated customer service.
export async function issueBusinessInvoice(app:Core.Strapi, actor:Actor, input:unknown) {
  if (!actor?.roles?.some(role=>role.code==='strapi-super-admin') ||
      !Number.isSafeInteger(actor.id) || actor.id===reviewer || app.db.dialect.client!=='postgres')
    throw new errors.ForbiddenError();
  const body = input as Record<string,unknown>;
  if (!body || Object.keys(body).sort().join(',')!=='quantity,quotedCents,slug' ||
      body.slug!=='apple-google-pay' || body.quantity!==1 || body.quotedCents!==500)
    throw new errors.ValidationError('Invalid Business invoice terms.');
  const buyer = {subject,email:process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? ''};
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
    if (!assigned || !pinned || !manualMode() || !await unused(app)) throw unavailable();
    const proposal:PilotGrant = {pilot:pilotScope,owner,reviewer,spki,proof};
    const candidate = readMandate(proposal);
    if (!candidate || candidate.pilot!==pilotScope) throw unavailable();
    const store = cases(app);
    const saved = await store.get({key:slot}) as PilotGrant|null;
    if (saved!=null && (saved.spki!==spki || readMandate(saved)?.pilot!==pilotScope)) throw unavailable();
    if (fields==='proof,report,spki') {
      if (!report || typeof report!=='object' || Array.isArray(report)) throw unavailable();
      await recordPayerReport(app,candidate,report as Report);
    }
    if (saved==null) await store.set({key:slot,value:proposal});
    return saved ?? proposal;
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
  const invalid = (saved!=null && !proposal) ||
    (process.env.SURF_BUSINESS_AML_MANDATE!==undefined && !checks.enrolled) ||
    (proposal && config && (config.pilot!==pilotScope ||
      config.key.export({type:'spki',format:'der'}).toString('base64')!==proposal.spki));
  if (invalid) return {checks,conflict:true};
  const reserved = await reservedInvoice(app);
  if (reserved && reserved.owner!==owner) return {checks,conflict:true};
  const invoice = reserved && !await existingBusinessOrder(app,{subject})
    ? {invoice:invoiceSummary(reserved),...(operator ? {issuerTopUpBps:reserved.issuerTopUpBps} : {})}
    : {};
  if (proposal && !config && await payerReview(app,subject)) return {checks,proposal,awaitingBinding:true,...invoice};
  if (operator) {
    const canReserve = !reserved && checks.receiving && checks.issue && checks.hook && checks.limits && await unused(app);
    return {checks,...invoice,...(proposal ? {proposal} : {}),...(canReserve ? {canReserve:true} : {})};
  }
  if (!config) {
    if (!await unused(app)) return {checks,conflict:true};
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
