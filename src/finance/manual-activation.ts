import { manualProvider } from './manual-aml-evidence';
import { amlCleared, type ScreenedPayment } from './amlbot';
import { events, recordEvent } from './payment-events';
import { allocated } from './overpayment';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';

export const activationUid = 'api::card-activation.card-activation';
const depositUid = 'api::live-deposit.live-deposit';
const purchaseRef = /^live-[a-f0-9]{32}$/;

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

export function acceptedReceipt(app:Core.Strapi,row:Parameters<typeof allocated>[1] & ScreenedPayment & {
  paymentState:string; receivedAt?:unknown; paidAt?:unknown; treasuryTxId?:string; sweepState?:string
}) {
  if (!amlCleared(row) || !row.txId || !allocated(app,row)) return false;
  if (row.paymentState==='confirmed') return !!row.paidAt && (!!row.treasuryTxId ||
    (row.sweepState==='custody' && row.amlProvider===manualProvider && !!row.receivedAt));
  return row.paymentState==='received' && !!row.receivedAt && !row.treasuryTxId &&
    ['waiting','waiting_gas','broadcast'].includes(row.sweepState ?? '');
}

async function receiptTotals(app:Core.Strapi) {
  let after=0, paidCount=0, paidCents=0, received=0n, collected=0n, owed=0n, refunded=0n;
  for (;;) {
    const batch=await app.db.query(depositUid).findMany({
      where:{id:{$gt:after},paymentState:{$in:['received','confirmed','review']}},
      select:['id',...receiptFields],orderBy:{id:'asc'},limit:250
    });
    for (const row of batch) {
      after=row.id;
      // A disputed outgoing transfer does not cancel an already verified incoming payment.
      const disputed=amlCleared(row) && row.sweepState==='review' && ['received','review'].includes(row.paymentState) &&
        row.txId && row.receivedAt && allocated(app,row);
      if (!disputed && !acceptedReceipt(app,row)) continue;
      if (row.checkoutKind !== 'izipay_topup' && (row.checkoutKind !== 'paid_izipay' || row.issuerState === 'issued')) {
        paidCount++;
        paidCents+=row.totalCents;
      }
      received+=BigInt(row.receivedUnits);
      owed+=BigInt(row.overpayment?.creditUnits ?? 0);
      if (row.checkoutKind === 'paid_izipay' && row.issuerState === 'issuer_failed') {
        if (row.refundedAt) refunded+=BigInt(row.receivedUnits);
        else owed+=BigInt(row.receivedUnits);
      }
      if (row.paymentState==='confirmed' && row.treasuryTxId) collected+=BigInt(row.receivedUnits);
    }
    if (batch.length<250) break;
  }
  return {paidCount,paidCents,receivedUnits:String(received),collectedUnits:String(collected),
    pendingUnits:String(received-collected),owedUnits:String(owed),refundedUnits:String(refunded)};
}
const receiptFields=['customerEmail','productSlug','issuerProvider','openedAt','expiresAt','amlStatus','amlDetails','priorBusinessReview','amlProvider','scorechainMinimum','reference','customerRef','address','receivedUnits','totalCents','paymentState','paidAt',
  'txId','treasuryTxId','sweepState','overpayment','receivedAt','transferIndex','treasuryAddress',
  'checkoutKind','issuerState','paymentReviewReason','issuerReviewReason','issuerFeeCents','refundedAt','refundTxId',
  'additionalPaymentReview','topupReceiptId','topupGrossCents','topupCardReference','topupCreditCents','topupObservedCents'];

export async function flagPayment(app:Core.Strapi,reference:string,action:unknown,actor:string) {
  if (!purchaseRef.test(reference) || (action!=='take' && action!=='release') || !/^admin:[1-9]\d*$/.test(actor))
    throw new errors.ValidationError('Проверьте заказ и действие.');
  return app.db.transaction(async ({trx})=>{
    if (app.db.dialect.client==='postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082345, hashtext(?))',[reference]);
    const row=await app.db.query(depositUid).findOne({where:{reference}});
    if (!row) throw new errors.ValidationError('Заказ не найден.');
    const last=await app.db.query(events).findOne({where:{reference,eventKind:{$in:['take','release']}},orderBy:{id:'desc'}});
    const owner=last?.eventKind==='take'?last.details.actor:null;
    if (owner && owner!==actor) throw new errors.ValidationError('Заказ уже взял другой администратор.');
    if (Boolean(owner)!==(action==='take')) await recordEvent(app,row.id,action,{actor});
    return {reference};
  });
}

export async function liveSales(app:Core.Strapi,page:number,queue='all',search='',actor='') {
  const review={$or:[{amlProvider:{$in:['manual_business_v1','manual_business_topup_v1']},amlStatus:'pending'},{paymentState:'review'},{sweepState:'review'},{issuerState:'issuer_review'},
    {issuerReviewReason:{$in:['missing_payment_evidence','topup_terms_or_liquidity']}},{additionalPaymentReview:true}]};
  const debt={$or:[{overpayment:{$notNull:true}},{issuerState:'issuer_failed',refundedAt:{$null:true}}]};
  const filters:Record<string,Record<string,unknown>>={
    all:{},open:{$or:[review,{paymentState:'received'},debt,{
      checkoutKind:{$in:['paid_izipay','izipay_topup']},paymentState:'confirmed',issuerState:{$in:['not_requested','issuing','issuer_pending']},
    }]},review,debt,
    gas:{sweepState:'waiting_gas'},pending:{$or:[{paymentState:'received'},{sweepState:'custody'}]},collected:{paymentState:'confirmed',treasuryTxId:{$notNull:true}}
  };
  if (!Object.hasOwn(filters,queue) || search.length>128) throw new errors.ValidationError('Проверьте фильтр.');
  const where=search?{$and:[filters[queue],{$or:['reference','customerEmail','address','txId','sweepTxId','treasuryTxId']
    .map(field=>({[field]:{$containsi:search}}))}]}:filters[queue];
  const payments = app.db.query(depositUid);
  const grants = app.db.query(activationUid);
  const [rows,count,totals] = await Promise.all([
    payments.findMany({where,orderBy:{id:'desc'},limit:20,offset:(page-1)*20,
      select:[...receiptFields,'sweepTxId','productName']}),
    payments.count({where}),receiptTotals(app),
  ]);
  const active = rows.length ? await grants.findMany({where:{reference:{$in:rows.map(r=>r.reference)}},select:['reference']}) : [];
  const history=rows.length ? await app.db.query(events).findMany({
    where:{reference:{$in:rows.map(r=>r.reference)}},orderBy:{id:'asc'},
    select:['id','reference','eventKind','createdAt','details']}) : [];
  const owners=new Map<string,string>();
  for (const e of history) {
    if (e.eventKind==='take') owners.set(e.reference,e.details.actor);
    if (e.eventKind==='release') owners.delete(e.reference);
  }
  const refs = new Set(active.map(r=>r.reference));
  return {rows:rows.map(({overpayment,transferIndex,treasuryAddress,amlDetails,priorBusinessReview,...r})=>({...r,
    ...(amlDetails?.manual ? {} : {amlDetails}),owner:owners.get(r.reference),mine:!!actor && owners.get(r.reference)===actor,history:history.filter(e=>e.reference===r.reference),creditUnits:overpayment?.creditUnits,reviewedBy:overpayment?.actor,reviewedAt:overpayment?.at,activated:refs.has(r.reference)})),
    count,...totals};
}
