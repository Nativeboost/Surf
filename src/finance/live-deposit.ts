import { invoiceQr } from './customer-invoice';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { createHmac, randomUUID } from 'node:crypto';
import type { Buyer } from '../customer/invoice';
import { deriveTronAddress } from './tron-public-address';
import { checkMainnetReader, mainnetTransfers } from './tron-mainnet';
import { reconcileApprovedCard, refreshIssuedCards } from './live-issuer';
import { purchaseCents } from './product-price';

const deposits = 'api::live-deposit.live-deposit';
const treasury = 'api::treasury-wallet.treasury-wallet';
const slugs = ['virtual-card', 'apple-google-pay'];
const minute = 60000;

export function canPilot(buyer: Buyer) {
  return buyer.subject === process.env.SURF_DEPOSIT_PILOT_SUBJECT &&
    Boolean(process.env.SURF_TRON_ACCOUNT_XPUB?.startsWith('xpub') && process.env.SURF_TRONGRID_KEY);
}

export async function createLiveDeposit(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  if (!canPilot(buyer) || !slugs.includes(String(input.slug)) || input.quantity !== 1 ||
      typeof input.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(input.nonce))
    throw new errors.ValidationError('Live payment pilot unavailable.');
  const reference = 'live-' + createHmac('sha256', app.config.get<string[]>('server.app.keys')[0])
    .update(JSON.stringify([buyer.subject,input.nonce])).digest('hex').slice(0,32);
  const store = app.db.query(deposits);
  const existing = await store.findOne({where:{reference,customerRef:buyer.subject}});
  if (!existing) await checkMainnetReader();
  return app.db.transaction(async ({trx}) => {
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const saved = await store.findOne({where:{reference,customerRef:buyer.subject}});
    if (saved) {
      if (saved.productSlug !== input.slug || saved.totalCents !== input.quotedCents)
        throw new errors.ValidationError('Invoice parameters have changed.');
      return {reference};
    }
    const product = await app.db.query('api::card-product.card-product').findOne({
      where:{slug:input.slug,availability:'available'}});
    if (!product) throw new errors.ValidationError('Card unavailable.');
    const totalCents = purchaseCents(product.pilotPriceUsd ?? product.priceUsd);
    if (totalCents !== input.quotedCents) throw new errors.ValidationError('Review the updated price.');
    const xpub = process.env.SURF_TRON_ACCOUNT_XPUB!;
    const first = await deriveTronAddress(xpub,0);
    const pool = await app.db.query(treasury).findOne({where:{
      active:true, asset:'USDT',network:'TRON', addressSource:'trust_wallet',publicAddress:first.address}});
    if (!pool) throw new errors.ValidationError('Mainnet receiving account is not configured.');
    const latest = await store.findOne({orderBy:{addressIndex:'desc'},select:['addressIndex']});
    const index = (latest?.addressIndex ?? 0) + 1;
    const { address } = await deriveTronAddress(xpub,index);
    if (await app.db.query(treasury).count({where:{publicAddress:address}}) ||
        await app.db.query('api::nile-receiver.nile-receiver').count({where:{address}}))
      throw new errors.ValidationError('Use a dedicated mainnet receiving account.');
    const now = Date.now();
    await store.create({data:{documentId:randomUUID().replaceAll('-',''), reference,address,addressIndex:index,receivingAccount:first.address,
      customerRef:buyer.subject,customerEmail:buyer.email,productSlug:product.slug,productName:product.name,
      totalCents,openedAt:new Date(now),expiresAt:new Date(now+30*minute),nextCheckAt:new Date(now),
      paymentState:'awaiting',issuerState:'not_requested'}});
    return {reference};
  });
}

interface PendingDeposit {
  id: number; address: string; paymentState: string; totalCents: number;
  openedAt: string; expiresAt: string;
}

export async function checkLiveDeposit(app: Core.Strapi, row: PendingDeposit) {
  if (!process.env.SURF_TRONGRID_KEY || !['awaiting','expired'].includes(row.paymentState)) return;
  const store = app.db.query(deposits);
  const now = Date.now();
  // Claim one check before RPC so that polling tabs and background work can share it.
  const claim = await store.updateMany({where:{id:row.id,paymentState:row.paymentState,nextCheckAt:{$lte:new Date(now)}},
    data:{nextCheckAt:new Date(now+(row.paymentState==='expired'?60*minute:minute))}});
  if (!claim.count) return;
  const { transfers, overflow } = await mainnetTransfers(row.address,row.openedAt);
  const first = transfers[0];
  const where = {id:row.id,paymentState:{$in:['awaiting','expired']}};
  if (!first && !overflow) {
    if (Date.parse(row.expiresAt) <= now) await store.updateMany({where,data:{paymentState:'expired'}});
    return;
  }
  const exact = !overflow && transfers.length === 1 && first.units === BigInt(row.totalCents)*10000n &&
    first.at <= Date.parse(row.expiresAt);
  await store.updateMany({where,data:{
    paymentState:exact?'confirmed':'review', issuerState:exact?'issuer_pending':'not_requested',
    txId:first?.id, transferIndex:first?.index, receivedUnits: first?.units.toString(),
    paidAt:exact?new Date(first.at):null, nextCheckAt:null,
  }});
}

export async function recentLiveDeposits(app: Core.Strapi, buyer: Buyer) {
  return app.db.query(deposits).findMany({where:{customerRef:buyer.subject}, orderBy:{id:'desc'},limit:10,
    select:['reference','productName','totalCents','paymentState','issuerState']});
}

export async function liveInvoice(app: Core.Strapi, buyer: Buyer, reference: string) {
  const where = {reference,customerRef:buyer.subject};
  const store = app.db.query(deposits);
  const row = await store.findOne({where});
  if (!row) return null;
  await checkLiveDeposit(app,row).catch(() => app.log.warn('Mainnet payment verification deferred.'));
  const current = await store.findOne({where});
  const state = current.paymentState === 'confirmed' ? current.issuerState :
    current.paymentState === 'awaiting' && Date.parse(current.expiresAt)<=Date.now() ? 'expired' : current.paymentState;
  return {reference,mode:'tron_mainnet',state,totalCents:current.totalCents,productName:current.productName,
    quantity:1, network:'TRON',asset:'USDT',expiresAt:current.expiresAt,
    address:state==='awaiting'?current.address:null, qr:state==='awaiting'?invoiceQr(current.address):undefined};
}

export function registerLiveDeposits(app: Core.Strapi) {
  app.documents.use(async (ctx,next) => {
    if (ctx.uid === deposits && !['findOne','findFirst','findMany','count'].includes(ctx.action))
      throw new errors.ValidationError('Live deposit records are maintained by the payment service.');
    return next();
  });
}

export async function reconcileLiveDeposits(app: Core.Strapi) {
  if (process.env.SURF_TRONGRID_KEY) {
    const due = await app.db.query(deposits).findMany({where:{
      paymentState:{$in:['awaiting','expired']},nextCheckAt:{$lte:new Date()}},orderBy:{nextCheckAt:'asc'},limit:8});
    for (const row of due) await checkLiveDeposit(app,row).catch(()=>app.log.warn('Mainnet payment verification deferred.'));
  }
  await reconcileApprovedCard(app).catch(()=>app.log.warn('Issuer reconciliation deferred.'));
  await refreshIssuedCards(app);
}
