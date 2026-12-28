import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { businessKeyStatus } from './issuers/paid-key';
import { manualMode, supportReviewer } from './manual-aml';
import { mandate } from './manual-aml-evidence';
import { issuanceConfig, paidWebhookSecret, topUpLimits } from './paid-card-policy';
import { receivingConfig } from './receiving-wallet';

type Actor = {id:number; email:string; roles?:{code:string}[]};
const reviewer = 2;
const subject = 'surf-account-6';

// Read-only. An operator can diagnose enrollment, but cannot download a
// personalized signer in place of the reviewer or register a public key here.
export async function reviewSetup(app: Core.Strapi, actor: Actor) {
  const operator = actor?.roles?.some(r=>r.code==='strapi-super-admin');
  if (!operator && !supportReviewer(actor)) throw new errors.ForbiddenError();
  if (app.db.dialect.client !== 'postgres') return {checks:null};
  const current = await app.db.query('admin::user').findOne({
    where:{id:reviewer,isActive:true,blocked:false},select:['id','email'],
    populate:{roles:{select:['code']}},
  });
  const assigned = !!current && supportReviewer(current);
  if (!operator && !assigned) throw new errors.ForbiddenError();
  const email = process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? '';
  const pinned = businessKeyStatus().businessKeyBound &&
    subject === process.env.SURF_BUSINESS_PILOT_SUBJECT && email !== 'support@surf.cards';
  const config = mandate();
  const checks = {
    assigned, pinned, manual:manualMode(),
    receiving:!!await receivingConfig(app),
    issue:!!issuanceConfig(), hook:!!paidWebhookSecret(), limits:!!topUpLimits(),
    enrolled:!!config && config.reviewer===reviewer && config.subject===subject && pinned,
  };
  if (operator || !assigned || !pinned || !checks.manual) return {checks};
  const template = await readFile(join(process.cwd(),'tools','business-review.html'),'utf8');
  const owner = createHash('sha256').update(subject+'\n'+email).digest('hex');
  const signer = template.replace('__VERIFIED_OWNER__',owner);
  if (signer === template) throw new Error('Invalid reviewer template');
  return {checks,signer};
}
