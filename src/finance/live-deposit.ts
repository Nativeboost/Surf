import { relayLiveNotices } from './activation-receipt';
import { providerForProduct } from './issuers/registry';
import { amlConfig, amlQueue, requiresAml, screenDeposit } from './amlbot';
import { events, recordEvent, transition } from './payment-events';
import { pilotPrice } from './pilot';
import { receivingConfig } from './receiving-wallet';
import { invoiceQr } from './customer-invoice';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { createHmac, randomUUID } from 'node:crypto';
import type { Buyer } from '../customer/invoice';
import { deriveTronAddress } from './tron-public-address';
import { checkMainnetReader, mainnetTransfers, transferHistory } from './tron-mainnet';
import { reconcileTreasury } from './tron-collection';
import { activationUid, acceptedReceipt } from './manual-activation';
import { purchaseCents } from './product-price';

const deposits = 'api::live-deposit.live-deposit';
const treasury = 'api::treasury-wallet.treasury-wallet';
const slugs = ['virtual-card', 'apple-google-pay'];
const minute = 60000;

export async function createLiveDeposit(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  const config = await receivingConfig(app);
  if (!config || !slugs.includes(String(input.slug)) || input.quantity !== 1 ||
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
    if (requiresAml() && !amlConfig()) throw new errors.ValidationError('Live payment pilot unavailable.');
    const product = await app.db.query('api::card-product.card-product').findOne({
      where:{slug:input.slug,availability:'available'}});
    if (!product) throw new errors.ValidationError('Card unavailable.');
    const issuerProvider = providerForProduct(product.slug);
    const price = pilotPrice(product, buyer.email);
    if (price === null) throw new errors.ValidationError('Live payment pilot unavailable.');
    const totalCents = purchaseCents(price);
    if (totalCents !== input.quotedCents) throw new errors.ValidationError('Review the updated price.');
    const xpub = config.xpub;
    const first = await deriveTronAddress(xpub,0);
    const destination = config.treasury;
    const pool = await app.db.query(treasury).findOne({where:{
      active:true, asset:'USDT',network:'TRON', addressSource:'trust_wallet',publicAddress:destination}});
    if (!pool || first.address===destination) throw new errors.ValidationError('Mainnet receiving account is not configured.');
    const latest = await store.findOne({orderBy:{addressIndex:'desc'},select:['addressIndex']});
    const index = (latest?.addressIndex ?? 0) + 1;
    const { address } = await deriveTronAddress(xpub,index);
    if (await app.db.query(treasury).count({where:{publicAddress:address}}) ||
        await app.db.query('api::nile-receiver.nile-receiver').count({where:{address}}))
      throw new errors.ValidationError('Use a dedicated mainnet receiving account.');
    const history = await transferHistory(address, 0);
    if (history.overflow || history.ids.size) throw new errors.ValidationError('Receiving address needs review.');
    const now = Date.now();
    const created=await store.create({data:{documentId:randomUUID().replaceAll('-',''), reference,address,addressIndex:index,receivingAccount:first.address,treasuryAddress:destination,
      customerRef:buyer.subject,customerEmail:buyer.email,issuerProvider,productSlug:product.slug,productName:product.name,
      totalCents,openedAt:new Date(now),expiresAt:new Date(now+30*minute),nextCheckAt:new Date(now),
      ...(requiresAml() ? {amlStatus:'required'} : {}),
      paymentState:'awaiting',issuerState:'not_requested'}});
    await recordEvent(app,created.id,'opened');
    return {reference};
  });
}

interface PendingDeposit {
  amlStatus?:string;
  id: number; address: string; paymentState: string; totalCents: number;
  openedAt: string; expiresAt: string;
}

export async function checkLiveDeposit(app: Core.Strapi, row: PendingDeposit) {
  if (!process.env.TATUM_API_KEY || !['awaiting','expired'].includes(row.paymentState)) return;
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
    if (row.paymentState==='awaiting' && Date.parse(row.expiresAt) <= now) await transition(app,row.id,'expired',{where:{...where,paymentState:'awaiting'},data:{paymentState:'expired'}});
    return;
  }
  const exact = !overflow && transfers.length === 1 && first.units === BigInt(row.totalCents)*10000n &&
    first.at <= Date.parse(row.expiresAt);
  const queue = exact ? amlQueue(row,first.at) : {};
  await transition(app,row.id,exact ? ('amlStatus' in queue ? 'aml_queued' : 'accepted') : 'review',{where,data:{
    paymentState:exact?'received':'review', issuerState:'not_requested',
    txId:first?.id, transferIndex:first?.index, receivedUnits: first?.units.toString(),
    receivedAt:exact?new Date(first.at):null, sweepState:exact?'waiting':null, nextCheckAt:exact?new Date():null,...queue,
  }},{overflow,transfers:transfers.map(t=>({id:t.id,index:t.index,units:String(t.units),at:t.at}))});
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
  const accepted=acceptedReceipt(app,current);
  const activation = accepted && await app.db.query(activationUid).findOne({where:{reference, customerRef:buyer.subject}});
  const state = accepted ? activation ? 'simulated_active' :
    ['not_requested','issuer_pending'].includes(current.issuerState) ? 'payment_received' : current.issuerState :
    current.paymentState==='received' && ['queued','checking','pending'].includes(current.amlStatus) ? 'received' :
    ['received','confirmed'].includes(current.paymentState) ? 'review' :
    current.paymentState === 'awaiting' && Date.parse(current.expiresAt)<=Date.now() ? 'expired' : current.paymentState;
  return {reference,mode:'tron_mainnet',state,totalCents:current.totalCents,productName:current.productName,
    quantity:1, network:'TRON',asset:'USDT',expiresAt:current.expiresAt,
    address:state==='awaiting'?current.address:null, qr:state==='awaiting'?invoiceQr(current.address):undefined};
}

export function registerLiveDeposits(app: Core.Strapi) {
  app.documents.use(async (ctx,next) => {
    if ((ctx.uid === events || ctx.uid === deposits || ctx.uid === activationUid) && !['findOne','findFirst','findMany','count'].includes(ctx.action))
      throw new errors.ValidationError('Live deposit records are maintained by the payment service.');
    return next();
  });
}

export async function reconcileLiveDeposits(app: Core.Strapi) {
  if (process.env.TATUM_API_KEY) {
    const due = await app.db.query(deposits).findMany({where:{
      paymentState:{$in:['awaiting','expired']},nextCheckAt:{$lte:new Date()}},orderBy:{nextCheckAt:'asc'},limit:8});
    const received = await app.db.query(deposits).findMany({where:{paymentState:'received',nextCheckAt:{$lte:new Date()}},orderBy:{nextCheckAt:'asc'},limit:8});
    for (const row of received) {
      if (row.amlStatus != null && row.amlStatus !== 'clear') {
        await screenDeposit(app,row).catch(()=>app.log.warn('AML screening deferred.'));
      } else {
        await reconcileTreasury(app,row).catch(()=>app.log.warn('Mainnet collection deferred.'));
      }
    }
    for (const row of due) await checkLiveDeposit(app,row).catch(()=>app.log.warn('Mainnet payment verification deferred.'));
    await relayLiveNotices(app).catch(()=>app.log.warn('Card payment email relay deferred.'));
  }
}
