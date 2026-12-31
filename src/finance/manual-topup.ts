import type {Core} from '@strapi/strapi';
import {errors} from '@strapi/utils';
import {isDeepStrictEqual} from 'node:util';
import type {Buyer} from '../customer/invoice';
import {allocatedDeposit,confirmedSender,existingBusinessOrder,manualMode,payerReview,pilotReviewer,queuedScreening,reservedReviewer} from './manual-aml';
import {authentic,manualCleared,mandate,pilotScope,reviewDay,scopeOf,type Report} from './manual-aml-evidence';
import {approvedTopupPayer,cardDigest,manualTopupCleared,topupFacts,topupIntake,topupProvider,topupReceipt} from './manual-topup-evidence';
import {businessProduct,liveOrders,liveTopUpConfig,paidTopUp,paidWebhookSecret,pilotProduct} from './paid-card-policy';
import {transition} from './payment-events';
import {receivingConfig} from './receiving-wallet';

type Actor=Parameters<typeof pilotReviewer>[0];
const invalid=()=>new errors.ValidationError('Проверьте счёт пополнения, полномочия, срок и подпись.');

export function manualTopupEnabled(buyer:Buyer) {
  const c=mandate();
  return manualMode() && c?.pilot===pilotScope && c.subject===buyer.subject && c.email===buyer.email;
}

export async function manualTopupCard(app:Core.Strapi,buyer:Buyer,reference:string,treasury?:string) {
  if (app.db.dialect.client!=='postgres' || !manualTopupEnabled(buyer) || !liveTopUpConfig(app) ||
      !paidWebhookSecret() || pilotProduct(app,buyer)!==businessProduct || !await reservedReviewer(app,buyer)) return null;
  const wallet=await receivingConfig(app,false);
  if (!wallet || (treasury!==undefined && treasury!==wallet.treasury)) return null;
  const issue=await existingBusinessOrder(app,buyer);
  if (!issue || issue.reference!==reference || issue.paymentState!=='confirmed' || issue.issuerState!=='issued' ||
      issue.issuerStatus!=='active' || issue.issuerNetwork!=='mastercard' || !/^izipay:[A-Za-z0-9_-]{1,96}$/.test(issue.issuerCardId) ||
      issue.refundedAt || issue.refundTxId || issue.paymentReviewReason || !manualCleared(issue) ||
      (await payerReview(app,buyer.subject))?.signature!==issue.amlDetails.manual.admission.signature) return null;
  return cardDigest(issue.issuerCardId.slice(7));
}

export async function currentTopup(app:Core.Strapi,row:Record<string,any>) {
  const hash=row.amlDetails?.manual?.cardHash;
  return row.amlProvider===topupProvider && row.checkoutKind===paidTopUp && row.productSlug===businessProduct &&
    row.amlDetails?.manual?.intake===topupIntake && !!hash && !!row.treasuryAddress &&
    hash===await manualTopupCard(app,{subject:row.customerRef,email:row.customerEmail},row.topupCardReference,row.treasuryAddress);
}

async function inspect(app:Core.Strapi,actor:Actor) {
  const c=mandate();
  if (!c || app.db.dialect.client!=='postgres' || !pilotReviewer(actor) || actor.id!==c.reviewer ||
      actor.email.trim().toLowerCase()===c.email || !await reservedReviewer(app,c)) throw new errors.ForbiddenError();
  const where={openOrderKey:c.subject,customerRef:c.subject,customerEmail:c.email,checkoutKind:paidTopUp,
    amlProvider:topupProvider,amlStatus:'pending',paymentState:'received',sweepState:'waiting',issuerState:'not_requested'};
  const row=await app.db.query(liveOrders).findOne({where});
  if (!row) return null;
  const m=row.amlDetails?.manual;
  if (!m || m.transfer || row.paymentReviewReason || row.refundTxId || row.refundedAt || row.priorBusinessReview ||
      !await currentTopup(app,row) || !await allocatedDeposit(app,row) ||
      !(Date.now()<=new Date(row.receivedAt).getTime()+reviewDay)) throw invalid();
  const screening=await queuedScreening(app,row,row.receivedUnits);
  if (!screening) throw invalid();
  const sender=await confirmedSender(row,BigInt(row.receivedUnits));
  if (!sender || (m.admission && (m.sender!==sender || m.screeningEventId!==screening.screeningEventId ||
      !approvedTopupPayer(c,row)))) throw invalid();
  const manual={...m,sender,screeningEventId:screening.screeningEventId};
  const checked={...row,amlDetails:{manual}};
  if (!topupReceipt(c,checked)) throw invalid();
  const facts=topupFacts(c,checked,m.admission?'transfer':'payer');
  return {c,row,where,manual,facts,screenedAt:screening.screenedAt};
}

export async function businessTopupReview(app:Core.Strapi,actor:Actor) {
  const result=await inspect(app,actor);
  if (!result) return {state:'idle'};
  const {c,facts}=result;
  return {state:facts.stage,subject:c.subject,scope:scopeOf(facts),facts};
}

export async function submitBusinessTopupReview(app:Core.Strapi,actor:Actor,body:unknown) {
  const result=await inspect(app,actor);
  if (!result) throw invalid();
  const {c,row,where,manual,facts,screenedAt}=result;
  const report=body as Report;
  if (!authentic(c,facts,report,topupProvider) || report.at<screenedAt ||
      (manual.admission && report.at<manual.admission.at)) throw invalid();
  const payer=facts.stage==='payer', hold=report.decision==='hold';
  const amlDetails={manual:{...manual,[payer?'admission':'transfer']:report}};
  const next={...row,amlDetails,amlStatus:'clear'};
  if (!hold && !(payer ? approvedTopupPayer(c,next) : manualTopupCleared(next))) throw invalid();
  return app.db.transaction(async ({trx})=>{
    // Serialize the two decisions even though payer acceptance leaves AML pending.
    await trx('surf_live_tron_deposits').where({id:row.id}).forUpdate().first('id');
    const current=await app.db.query(liveOrders).findOne({where:{...where,id:row.id}});
    if (!current || !isDeepStrictEqual(current,row) || !await currentTopup(app,current) ||
        !await allocatedDeposit(app,current) || Date.now()>facts.receivedAt+reviewDay ||
        (await queuedScreening(app,current,current.receivedUnits))?.screeningEventId!==manual.screeningEventId) throw invalid();
    const status=hold ? {amlStatus:'review',paymentState:'review',sweepState:'review',nextCheckAt:null}
      : payer ? {} : {amlStatus:'clear',nextCheckAt:new Date()};
    const event=hold?'manual_topup_hold':payer?'manual_topup_payer_verified':'manual_topup_transfer_verified';
    const changed=await transition(app,row.id,event,{where:{...where,id:row.id},data:{amlDetails,...status}},
      {reviewer:'admin:'+actor.id,scope:report.scope,reviewedAt:report.at});
    if (changed.count!==1) throw invalid();
    return {state:hold?'hold':payer?'payer_verified':'transfer_verified'};
  });
}
