import { sendCardDetailCode } from '../customer/card-detail-mail';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import { issueCode, redeemCardCode } from '../customer/email-code';

const deposits = 'api::live-deposit.live-deposit';
const base = 'https://usdtcryptocard.com/api/v1/';
const issuerId = /^[A-Za-z0-9_-]{1,96}$/;
const orderId = /^live-[0-9a-f]{32}$/;

async function callIssuer(path: string) {
  const token = process.env.SURF_ISSUER_PILOT_TOKEN;
  if (!token) throw new Error('Issuer unavailable');
  const response = await fetch(base + path, {
    method:'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Cache-Control':'no-store' },
  });
  if (!response.ok) throw new Error('Issuer unavailable');
  return response.json() as Promise<Record<string, any>>;
}

function projection(card: Record<string, unknown>, reference: string, bin: string) {
  if (card.label !== reference || card.bin_id !== bin || typeof card.id !== 'string' || !issuerId.test(card.id) ||
      typeof card.last4 !== 'string' || !/^\d{4}$/.test(card.last4) ||
      typeof card.network !== 'string' || !['visa','mastercard'].includes(card.network.toLowerCase()) ||
      typeof card.status !== 'string' || !['active','frozen','terminated'].includes(card.status))
    throw new Error('Unverified issuer response');
  return {issuerCardId:card.id, issuerLast4:card.last4, issuerNetwork:card.network.toLowerCase(), issuerStatus:card.status};
}

export async function issuedCards(app: Core.Strapi,buyer: Buyer) {
  const cards = await app.db.query(deposits).findMany({where:{customerRef:buyer.subject,paymentState:'confirmed',issuerState:'issued'},
    select:['reference','productName','issuerLast4','issuerNetwork','issuerStatus'],orderBy:{id:'desc'}});
  return cards.map(c=>({reference:c.reference,productName:c.productName,last4:c.issuerLast4,network:c.issuerNetwork,status:c.issuerStatus}));
}

export async function cardRequisites(app: Core.Strapi,buyer: Buyer,action: string,input: Record<string,unknown>) {
  if (typeof input.reference !== 'string' || !orderId.test(input.reference)) return null;
  const store = app.db.query(deposits);
  const where = {reference:input.reference,customerRef:buyer.subject,paymentState:'confirmed',issuerState:'issued'};
  const row = await store.findOne({where});
  if (!row || !issuerId.test(row.issuerCardId || '')) return null;
  const purpose = JSON.stringify(['card-details',buyer.subject,row.reference,row.issuerCardId]);
  if (action === 'card-code') {
    const challenge = await issueCode(app,buyer.email,buyer.subject, (to,code,expiresAt)=>
      sendCardDetailCode(to,code,expiresAt,row.issuerLast4),purpose);
    if (!challenge) throw new errors.ValidationError('Try again later.');
    return {challenge:challenge.challenge,expiresAt:challenge.expiresAt};
  }
  if (typeof input.challenge !== 'string' || !/^[a-f0-9]{48}$/.test(input.challenge) ||
      typeof input.code !== 'string' || !/^\d{6}$/.test(input.code) ||
      await redeemCardCode(app,buyer.email,input.challenge,input.code,purpose) !== 'verified')
    throw new errors.ValidationError('Invalid or expired code.');
  const path = 'cards/'+encodeURIComponent(row.issuerCardId);
  const current = projection(await callIssuer(path),row.reference,row.issuerBin);
  if (current.issuerCardId !== row.issuerCardId || current.issuerLast4 !== row.issuerLast4) return null;
  await store.updateMany({where,data:{issuerStatus:current.issuerStatus}});
  if (current.issuerStatus !== 'active') return null;
  const {id,pan,cvv,exp_month,exp_year} = await callIssuer(path+'/details');
  if (id !== row.issuerCardId || typeof pan !== 'string' || !/^\d{13,19}$/.test(pan) || !pan.endsWith(row.issuerLast4) ||
      typeof cvv !== 'string' || !/^\d{3,4}$/.test(cvv) || !Number.isInteger(exp_month) || exp_month<1 || exp_month>12 ||
      !Number.isInteger(exp_year) || exp_year<2000 || exp_year>2100) throw new Error('Invalid issuer details');
  return {pan,cvv,expMonth:exp_month,expYear:exp_year};
}
