import { events, recordEvent } from './payment-events';
import { allocated } from './overpayment';
import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';

export const activationUid = 'api::card-activation.card-activation';
const depositUid = 'api::live-deposit.live-deposit';
const purchaseRef = /^live-[a-f0-9]{32}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

type Activation = {reference:string;cardRef:string;productName:string;origin:string;activatedAt:string};
function present(row: Activation) {
  const last4 = String(parseInt(row.cardRef.slice(-6),16)%10000).padStart(4,'0');
  return {reference:row.reference,cardId:row.cardRef,productName:row.productName,origin:row.origin,
    providerMode:'simulation',network:'Demo',status:'active',last4};
}

export async function testCards(app:Core.Strapi,buyer:Buyer) {
  const rows = await app.db.query(activationUid).findMany({where:{customerRef:buyer.subject},orderBy:{id:'desc'}});
  return rows.map(present);
}

export async function testCardDetails(app:Core.Strapi,buyer:Buyer,reference:unknown) {
  if (typeof reference !== 'string') return null;
  const row = await app.db.query(activationUid).findOne({where:{reference,customerRef:buyer.subject,providerMode:'simulation'}});
  if (!row) return null;
  const activated = new Date(row.activatedAt);
  return {pan:'000000000000'+present(row).last4,cvv:'000',expMonth:activated.getUTCMonth()+1,
    expYear:activated.getUTCFullYear()+3,providerMode:'simulation'};
}

type Source = {kind:'purchase';reference:string;owner?:string} |
  {kind:'gift';nonce:string;customerRef:string;slug:string};

// Internal callers provide the authenticated actor. Customer endpoints can only pass a purchase + owner.
export function acceptedReceipt(app:Core.Strapi,row:Parameters<typeof allocated>[1] & {
  paymentState:string; receivedAt?:unknown; paidAt?:unknown; treasuryTxId?:string; sweepState?:string
}) {
  if (!row.txId || !allocated(app,row)) return false;
  if (row.paymentState==='confirmed') return !!row.paidAt && !!row.treasuryTxId;
  return row.paymentState==='received' && !!row.receivedAt && !row.treasuryTxId &&
    ['waiting','waiting_gas','broadcast'].includes(row.sweepState ?? '');
}

async function receiptTotals(app:Core.Strapi) {
  let after=0, paidCount=0, paidCents=0, received=0n, collected=0n, owed=0n;
  for (;;) {
    const batch=await app.db.query(depositUid).findMany({
      where:{id:{$gt:after},paymentState:{$in:['received','confirmed']}},
      select:['id',...receiptFields],orderBy:{id:'asc'},limit:250
    });
    for (const row of batch) {
      after=row.id;
      if (!acceptedReceipt(app,row)) continue;
      paidCount++;
      paidCents+=row.totalCents;
      received+=BigInt(row.receivedUnits);
      owed+=BigInt(row.overpayment?.creditUnits ?? 0);
      if (row.paymentState==='confirmed') collected+=BigInt(row.receivedUnits);
    }
    if (batch.length<250) break;
  }
  return {paidCount,paidCents,receivedUnits:String(received),collectedUnits:String(collected),
    pendingUnits:String(received-collected),owedUnits:String(owed)};
}
const receiptFields=['reference','customerRef','address','receivedUnits','totalCents','paymentState','paidAt',
  'txId','treasuryTxId','sweepState','overpayment','receivedAt','transferIndex','treasuryAddress'];

export async function activateTestCard(app:Core.Strapi,source:Source,actor:string) {
  if (source.kind === 'purchase' ? typeof source.reference !== 'string' || !purchaseRef.test(source.reference) :
    !uuid.test(source.nonce) || !/^surf-account-[1-9]\d{0,14}$/.test(source.customerRef) ||
    !['virtual-card','apple-google-pay'].includes(source.slug) || !/^admin:[1-9]\d*$/.test(actor))
    throw new errors.ValidationError('Проверьте заказ, продукт и ID получателя.');
  const reference = source.kind === 'purchase' ? source.reference : 'gift-'+source.nonce;
  return app.db.transaction(async ({trx})=>{
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082345, hashtext(?))',[reference]);
    const store = app.db.query(activationUid);
    let depositId:number|undefined;
    let customerRef:string, productSlug:string, productName:string;
    if (source.kind === 'purchase') {
      const row = await app.db.query(depositUid).findOne({where:{reference,...(source.owner ? {customerRef:source.owner} : {})}});
      if (!row) return null;
      if (!acceptedReceipt(app,row) || !['not_requested','issuer_pending'].includes(row.issuerState))
        throw new errors.ValidationError('Активация доступна после подтверждения платежа по этому заказу.');
      depositId=row.id;
      ({customerRef,productSlug,productName}=row);
    } else {
      customerRef = source.customerRef; productSlug = source.slug;
      const recipient = await app.db.query('plugin::users-permissions.user').findOne({
        where:{id:Number(customerRef.slice('surf-account-'.length)),confirmed:true,blocked:false},select:['id']});
      if (!recipient) throw new errors.ValidationError('Активный получатель с таким Customer ID не найден.');
      const product = await app.db.query('api::card-product.card-product').findOne({where:{slug:productSlug}});
      if (!product) throw new errors.ValidationError('Продукт не найден.');
      productName = product.name;
    }
    const existing = await store.findOne({where:{reference}});
    if (existing) {
      if (existing.customerRef!==customerRef || existing.productSlug!==productSlug)
        throw new errors.ValidationError('Запрос уже обработан для другого получателя или продукта.');
      return present(existing);
    }
    const row = await store.create({data:{documentId:randomUUID().replaceAll('-',''),reference,customerRef,productSlug,productName,
      origin:source.kind,providerMode:'simulation',cardRef:'test-'+randomUUID(),activatedAt:new Date(),activatedBy:actor}});
    if (depositId) await recordEvent(app,depositId,'test_activation',{actor});
    return present(row);
  });
}

export async function liveSales(app:Core.Strapi,page:number) {
  const payments = app.db.query(depositUid);
  const grants = app.db.query(activationUid);
  const [rows,count,totals,gifts] = await Promise.all([
    payments.findMany({orderBy:{id:'desc'},limit:20,offset:(page-1)*20,
      select:[...receiptFields,'productName','customerEmail','issuerState']}),
    payments.count({}),receiptTotals(app),
    grants.findMany({where:{origin:'gift'},orderBy:{id:'desc'},limit:10,select:['reference','customerRef','productName','activatedAt','activatedBy']})
  ]);
  const active = rows.length ? await grants.findMany({where:{reference:{$in:rows.map(r=>r.reference)}},select:['reference']}) : [];
  const history=rows.length ? await app.db.query(events).findMany({
    where:{reference:{$in:rows.map(r=>r.reference)}},orderBy:{id:'asc'},
    select:['id','reference','eventKind','createdAt','details']}) : [];
  const refs = new Set(active.map(r=>r.reference));
  return {rows:rows.map(({issuerState,overpayment,transferIndex,treasuryAddress,...r})=>({...r,history:history.filter(e=>e.reference===r.reference),creditUnits:overpayment?.creditUnits,reviewedBy:overpayment?.actor,reviewedAt:overpayment?.at,activated:refs.has(r.reference),
    canActivate:acceptedReceipt(app,{...r,overpayment,transferIndex,treasuryAddress}) && ['not_requested','issuer_pending'].includes(issuerState) && !refs.has(r.reference)})),
    count,...totals,gifts};
}
