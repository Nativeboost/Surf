import type {Core} from '@strapi/strapi';
import type {Buyer} from '../customer/invoice';
import {errors} from '@strapi/utils';
import {createHmac,randomUUID} from 'node:crypto';
import {pilotPrice} from './pilot';
import {purchaseCents} from './product-price';
import {invoiceQr} from './customer-invoice';
import {paymentUri,classify,receivers,preflight,scan} from './network-reader';

export const networkUid='api::network-invoice.network-invoice';
const invalid=()=>new errors.ValidationError('Network invoice unavailable. Refresh before paying.');
async function available(app:Core.Strapi) {
  if(!process.env.TATUM_API_KEY || !process.env.SURF_USDT_PILOT) return [];
  const pool=receivers();
  if(!pool.length) return [];
  const used=await app.db.query(networkUid).findMany({where:{address:{$in:pool.map(r=>r.address)}},select:['address']});
  return pool.filter(r=>!used.some((x:any)=>x.address===r.address));
}
export async function pilotNetworks(app:Core.Strapi) {
  try {return [...new Set((await available(app)).map(r=>r.network))];}
  catch {app.log.warn('USDT pilot configuration unavailable'); return [];}
}
export async function openNetwork(app:Core.Strapi,buyer:Buyer,input:Record<string,unknown>) {
  if(typeof input.nonce!=='string'|| !/^[a-f0-9]{32}$/.test(input.nonce) || input.quantity!==1 ||
    typeof input.slug!=='string'|| !['virtual-card','apple-google-pay'].includes(input.slug)) throw invalid();
  const reference='live-'+createHmac('sha256',app.config.get<string[]>('server.app.keys')[0])
    .update(JSON.stringify(['network',buyer.subject,input.nonce])).digest('hex').slice(0,32);
  const store=app.db.query(networkUid);
  const saved=await store.findOne({where:{reference,customerRef:buyer.subject}});
  if(saved) {
    if(saved.network!==input.network||saved.productSlug!==input.slug||saved.totalCents!==input.quotedCents) throw invalid();
    return {reference};
  }
  async function quote() {
    const product=await app.db.query('api::card-product.card-product').findOne({where:{slug:input.slug,availability:'available'}});
    const price=product && pilotPrice(product,buyer.email);
    if(!price||purchaseCents(price)!==input.quotedCents) throw invalid();
    return {totalCents:purchaseCents(price),productName:product.name,productSlug:product.slug};
  }
  await quote();
  const receiver=(await available(app)).find(c=>c.network===input.network);
  if(!receiver || await app.db.query('api::treasury-wallet.treasury-wallet').count({
    where:{publicAddress:{$eqi:receiver.address}}})) throw invalid();
  const cursor=await preflight(receiver);
  const now=Date.now();
  // Unique address and reference constraints arbitrate concurrent checkouts.
  await store.create({data:{...receiver,...await quote(),cursor,reference,customerRef:buyer.subject,
    documentId:randomUUID().replaceAll('-',''),openedAt:new Date(now),expiresAt:new Date(now+1800000),
    nextCheckAt:new Date(now),paymentState:'awaiting'}});
  return {reference};
}
async function check(app:Core.Strapi,row:any) {
  const store=app.db.query(networkUid);
  const now=Date.now();
  const claim=await store.updateMany({where:{id:row.id,nextCheckAt:{$lte:new Date(now)},cursor:row.cursor},
    data:{nextCheckAt:new Date(now+60000)}});
  if(!claim.count) return;
  const {rows,cursor,overflow}=await scan(row);
  const end=Date.parse(row.expiresAt);
  const history=row.evidence?.rows || [];
  const all=row.network==='SOLANA'?rows:[...history,...rows];
  if(history.length && !all.length) throw invalid();
  let state=overflow?'review':classify(all,row.totalCents,row.decimals,Date.parse(row.openedAt),end);
  if(state==='awaiting' && now>=end) state='expired';
  const next=state==='review'?null:new Date(now+(now>end+3600000?3600000:60000));
  await store.updateMany({where:{id:row.id,cursor:row.cursor,paymentState:row.paymentState},
    data:{cursor,paymentState:state,evidence:{rows:all,overflow},nextCheckAt:next}});
}
export async function reconcileNetworks(app:Core.Strapi) {
  const due=await app.db.query(networkUid).findMany({where:{nextCheckAt:{$lte:new Date()}},orderBy:{nextCheckAt:'asc'},limit:4});
  await Promise.all(due.map((r:any)=>check(app,r).catch(()=>app.log.warn('Network invoice check deferred'))));
}
export async function networkView(app:Core.Strapi,buyer:Buyer,reference:string) {
  const where={reference,customerRef:buyer.subject};
  const store=app.db.query(networkUid);
  const prior=await store.findOne({where});
  if(!prior) return null;
  await check(app,prior).catch(()=>app.log.warn('Network verification deferred'));
  const r=await store.findOne({where});
  const state=r.paymentState==='awaiting' && Date.parse(r.expiresAt)<=Date.now()?'expired':r.paymentState;
  const address=state==='awaiting'?r.address:null;
  return {reference,mode:'network_pilot',state,totalCents:r.totalCents,productName:r.productName,
    quantity:1,network:r.network,asset:'USDT',paymentQr:address?invoiceQr(paymentUri(r,r.totalCents)):undefined,expiresAt:r.expiresAt,address,
    qr:address?invoiceQr(address):undefined};
}
