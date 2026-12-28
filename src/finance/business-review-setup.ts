import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { businessKeyStatus } from './issuers/paid-key';
import { existingBusinessOrder, manualMode, payerReview, supportReviewer } from './manual-aml';
import { mandate, pilotScope, readMandate, type PilotGrant } from './manual-aml-evidence';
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

// A public enrollment is a proposal for the operator, never an authorization.
// Only the independently installed Worker binding is trusted for signing.
export async function createBusinessMandate(app:Core.Strapi, actor:Actor, body:unknown) {
  if (!supportReviewer(actor) || app.db.dialect.client!=='postgres') throw new errors.ForbiddenError();
  if (!body || typeof body!=='object' || Object.keys(body).sort().join(',')!=='proof,spki') throw unavailable();
  const {spki,proof} = body as Record<string,unknown>;
  if (typeof spki!=='string' || typeof proof!=='string' || spki.length>200 || proof.length!==88) throw unavailable();
  return app.db.transaction(async ({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const {assigned,pinned,owner} = await enrollment(app);
    if (!assigned || !pinned || !manualMode() || !await unused(app)) throw unavailable();
    const proposal:PilotGrant = {pilot:pilotScope,owner,reviewer,spki,proof};
    if (!readMandate(proposal)) throw unavailable();
    const store = cases(app);
    const saved = await store.get({key:slot}) as PilotGrant|null;
    if (saved!=null) {
      if (saved.spki!==spki || readMandate(saved)?.pilot!==pilotScope) throw unavailable();
      return saved;
    }
    await store.set({key:slot,value:proposal});
    return proposal;
  });
}

// Operators can retrieve only the public proposal. Never send an invitation
// credential, wallet or signing secret to either client.
export async function reviewSetup(app: Core.Strapi, actor: Actor) {
  const operator = actor?.roles?.some(r=>r.code==='strapi-super-admin');
  if (!operator && !supportReviewer(actor)) throw new errors.ForbiddenError();
  if (app.db.dialect.client !== 'postgres') return {checks:null};
  const {assigned,pinned,owner} = await enrollment(app);
  if (!operator && !assigned) throw new errors.ForbiddenError();
  const config = mandate();
  const checks = {
    assigned, pinned, manual:manualMode(),
    receiving:!!await receivingConfig(app),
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
  if (operator) return proposal ? {checks,proposal} : {checks};
  if (!config && !proposal) return await unused(app) ? {checks,enrollmentOwner:owner} : {checks,conflict:true};
  if (!config) return {checks,proposal};
  const template = await readFile(join(process.cwd(),'tools','business-review.html'),'utf8');
  const signer = template.replace('__VERIFIED_OWNER__',owner)
    .replace('__ENROLLMENT_MODE__',config.pilot ?? 'document')
    .replace('__REVIEWER_SPKI__',config.key.export({type:'spki',format:'der'}).toString('base64'));
  if (!signer.includes(owner)) throw new Error('Invalid reviewer template');
  return {checks,proposal,signer};
}
