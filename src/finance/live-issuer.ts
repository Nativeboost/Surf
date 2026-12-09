import { sendCardDetailCode } from '../customer/card-detail-mail';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import { issueCode, redeemCardCode } from '../customer/email-code';

const deposits = 'api::live-deposit.live-deposit';
const base = 'https://usdtcryptocard.com/api/v1/';
const loadCents = 5000; // Fixed maximum initial load for the one-card pilot.
const issuerId = /^[A-Za-z0-9_-]{1,96}$/;
const orderId = /^live-[0-9a-f]{32}$/;
const retryMs = 5 * 60_000;

async function callIssuer(path: string, body?: Record<string, unknown>, reference?: string) {
  const token = process.env.SURF_ISSUER_PILOT_TOKEN;
  if (!token) throw new Error('Issuer unavailable');
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'Cache-Control':'no-store',
      ...(body ? {'Content-Type':'application/json', 'X-Idempotency-Key':reference!} : {}) },
    body: body ? JSON.stringify(body) : undefined,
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

async function recoverCard(reference: string, bin: string) {
  // Search by the deterministic label even when the create response was lost.
  // An inconclusive search is reviewed without submitting a second issue request.
  const matches: Record<string, unknown>[] = [];
  for (let page = 1; page <= 3; page++) {
    const list = await callIssuer('cards?bin_id='+encodeURIComponent(bin)+'&page='+page+'&per_page=100');
    if (!Array.isArray(list.data) || !Number.isSafeInteger(list.total) || list.total > 300 ||
        list.page !== page || list.per_page !== 100) return null;
    matches.push(...list.data.filter(card => card?.label === reference));
    if (page * 100 >= list.total) break;
  }
  return matches.length === 1 ? projection(matches[0],reference,bin) : null;
}

export async function reconcileApprovedCard(app: Core.Strapi) {
  const reference = process.env.SURF_ISSUER_APPROVED_INVOICE || '';
  if (!orderId.test(reference) || !process.env.SURF_ISSUER_PILOT_TOKEN) return;
  const store = app.db.query(deposits);
  const where = {reference, customerRef:process.env.SURF_DEPOSIT_PILOT_SUBJECT || '', paymentState:'confirmed'};
  const row = await store.findOne({where});
  if (!row || !row.txId || row.receivedUnits !== String(BigInt(row.totalCents)*10000n)) return;
  if (row.issuerState === 'issuer_pending') {
    const bin = row.productSlug === 'virtual-card' ? process.env.SURF_ISSUER_VIRTUAL_BIN :
      row.productSlug === 'apple-google-pay' ? process.env.SURF_ISSUER_WALLET_BIN : null;
    if (!bin || !/^\d{6,8}$/.test(bin) || !process.env.SURF_CARD_SMTP_URL || !process.env.SURF_CARD_MAIL_FROM) return;
    const list = await callIssuer('bins');
    const supported = Array.isArray(list.data) && list.data.find(item => item.id === bin);
    if (!supported || (row.productSlug === 'apple-google-pay' && !(supported.apple_pay === true && supported.google_pay === true))) return;
    // Commit the claim before any external write. Only the winner may submit POST /cards.
    const claim = await store.updateMany({where:{...where,issuerState:'issuer_pending'},data:{
      issuerState:'issuing',issuerBin:bin,issuerLoadCents:loadCents,issuerAttemptAt:new Date(),issuerCheckAt:new Date(Date.now()+retryMs),
    }});
    if (!claim.count) return;
    try {
      const card = await callIssuer('cards',{bin_id:bin,amount:loadCents/100,label:reference,metadata:{surf_order:reference}},reference);
      const data = projection(card,reference,bin);
      await store.updateMany({where:{...where,issuerState:'issuing'},data:{...data,issuerState:'issued',issuerCheckAt:new Date(Date.now()+retryMs)}});
    } catch {
      await store.updateMany({where:{...where,issuerState:'issuing'},data:{issuerState:'issuer_review'}});
    }
    return;
  }
  if (!['issuing','issuer_review'].includes(row.issuerState) || !row.issuerBin) return;
  const due = await store.updateMany({where:{...where,issuerState:row.issuerState,issuerCheckAt:{$lte:new Date()}},
    data:{issuerState:'issuer_review',issuerCheckAt:new Date(Date.now()+retryMs)}});
  if (!due.count) return;
  const data = await recoverCard(reference,row.issuerBin);
  if (data) await store.updateMany({where:{...where,issuerState:'issuer_review'},data:{...data,issuerState:'issued',issuerCheckAt:new Date(Date.now()+retryMs)}});
}

export async function refreshIssuedCards(app: Core.Strapi) {
  if (!process.env.SURF_ISSUER_PILOT_TOKEN) return;
  const store = app.db.query(deposits);
  const due = {issuerState:'issued',issuerCheckAt:{$lte:new Date()}};
  const rows = await store.findMany({where:due,orderBy:{issuerCheckAt:'asc'},limit:8});
  for (const row of rows) {
    const claim = await store.updateMany({where:{...due,id:row.id},data:{issuerCheckAt:new Date(Date.now()+retryMs)}});
    if (!claim.count) continue;
    try {
      const current = projection(await callIssuer('cards/'+encodeURIComponent(row.issuerCardId)),row.reference,row.issuerBin);
      if (current.issuerCardId === row.issuerCardId && current.issuerLast4 === row.issuerLast4)
        await store.updateMany({where:{id:row.id,issuerCardId:current.issuerCardId},data:{issuerStatus:current.issuerStatus}});
    } catch { app.log.warn('Issuer card status refresh deferred.'); }
  }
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
