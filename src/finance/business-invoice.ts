import { createHash, randomBytes } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import type { Buyer } from '../customer/invoice';

// One durable commercial invoice. It has no signing authority, payment
// window, transfer claim or ledger entry. Retain its index after opening.
const slot = 'business-invoice-tron-5-v1';
const store = (app: Core.Strapi) => app.store({type:'core',name:'surf-business-aml'});
export const digest = (value:string) => createHash('sha256').update(value).digest('hex');
export const buyerDigest = (buyer:Buyer) => digest(buyer.subject+'\n'+buyer.email);
type Invoice = {
  reference:string; owner:string; createdAt:string; operator:number;
  slug:'apple-google-pay'; amountCents:500; asset:'USDT'; network:'TRON';
  addressIndex:number; destinationHash:string; treasuryHash:string;
  issuerFeeLimitCents:number; issuerTopUpBps:number;
};

export async function reservedInvoice(app:Core.Strapi) {
  if (app.db.dialect.client!=='postgres') return null;
  const r = await store(app).get({key:slot}) as Invoice|null;
  if (r==null) return null;
  if (!/^live-[a-f0-9]{32}$/.test(r.reference) || r.slug!=='apple-google-pay' ||
      r.amountCents!==500 || r.network!=='TRON' || r.asset!=='USDT' ||
      ![r.owner,r.destinationHash,r.treasuryHash].every(s=>/^[a-f0-9]{64}$/.test(s)) ||
      !Number.isSafeInteger(r.addressIndex) || r.addressIndex<1 || r.addressIndex>0x7fffffff ||
      !Number.isSafeInteger(r.issuerFeeLimitCents) || r.issuerFeeLimitCents<=0 ||
      !Number.isSafeInteger(r.issuerTopUpBps) || r.issuerTopUpBps<0 || r.issuerTopUpBps>=10000)
    throw new Error('Invalid Business invoice record');
  return r;
}

export function invoiceSummary({reference,amountCents,asset,network}:Invoice) {
  return {reference,amountCents,asset,network};
}

// Called under the same advisory lock as live-deposit address allocation.
export async function saveInvoice(app: Core.Strapi, fields:Pick<Invoice,'owner'|'operator'|'addressIndex'|
  'destinationHash'|'treasuryHash'|'issuerFeeLimitCents'|'issuerTopUpBps'>, replace?:string) {
  const prior=await reservedInvoice(app);
  if (app.db.dialect.client!=='postgres' || prior?.reference!==replace ||
      (prior && (prior.owner!==fields.owner || prior.operator!==fields.operator ||
        prior.addressIndex>=fields.addressIndex || prior.destinationHash===fields.destinationHash ||
        prior.treasuryHash!==fields.treasuryHash || fields.issuerFeeLimitCents>prior.issuerFeeLimitCents)))
    throw new Error('Invoice conflict');
  const invoice:Invoice = {...fields,slug:'apple-google-pay',amountCents:500,asset:'USDT',network:'TRON',
    reference:'live-'+randomBytes(16).toString('hex'),createdAt:new Date().toISOString()};
  await store(app).set({key:slot,value:invoice});
  return invoiceSummary(invoice);
}
