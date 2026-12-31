import {createHash} from 'node:crypto';
import {mainnets} from './custody';
import {authentic, mandate, pilotScope, reviewDay, type Mandate, type ManualRow} from './manual-aml-evidence';

export const topupProvider='manual_business_topup_v1';
export const topupIntake='business_topup_v1';
export const cardDigest=(id:string)=>createHash('sha256').update('izipay:'+id).digest('hex');
const ref=/^live-[a-f0-9]{32}$/;
const hash=/^[a-f0-9]{64}$/;

// The issue grant identifies the key only. Neither issue report authorizes a
// reload. Both new signatures cover this receipt and its exact destination.
export function topupFacts(c:Mandate,row:ManualRow,stage:'payer'|'transfer') {
  const m=row.amlDetails!.manual!;
  return {provider:topupProvider,stage,owner:c.owner,reviewer:c.reviewer,product:'apple-google-pay',
    network:'TRON-mainnet',contract:mainnets.TRON.tokens.USDT,units:row.receivedUnits,
    treasury:row.treasuryAddress,reference:row.reference,cardReference:row.topupCardReference,
    cardHash:m.cardHash,customerCents:row.totalCents,issuerCents:row.topupGrossCents,creditCents:row.topupCreditCents,
    sender:m.sender,address:row.address,txId:row.txId,index:row.transferIndex,receivedAt:new Date(row.receivedAt!).getTime(),
    screeningEventId:m.screeningEventId,...(stage==='transfer' ?
      {prior:createHash('sha256').update(m.admission!.signature).digest('hex')} : {})};
}

export function topupReceipt(c:Mandate,row:ManualRow) {
  const m=row.amlDetails?.manual;
  const amount=row.totalCents!, gross=row.topupGrossCents!, credit=row.topupCreditCents!;
  const at=new Date(row.receivedAt!).getTime(), start=new Date(row.openedAt!).getTime(), end=new Date(row.expiresAt!).getTime();
  return c.pilot===pilotScope && row.amlProvider===topupProvider && row.scorechainMinimum==null &&
    row.customerRef===c.subject && row.customerEmail===c.email && row.checkoutKind==='izipay_topup' &&
    row.issuerProvider==='izipay' && row.productSlug==='apple-google-pay' && !row.additionalPaymentReview &&
    ref.test(row.reference??'') && ref.test(row.topupCardReference??'') && row.reference!==row.topupCardReference &&
    !!row.address && !!row.treasuryAddress && row.address!==row.treasuryAddress &&
    Number.isSafeInteger(amount) && amount>=500 && amount<=50000 && row.receivedUnits===String(amount*10000) &&
    Number.isSafeInteger(gross) && gross>=500 && gross>=credit && credit===amount-Math.floor((amount*350+5000)/10000) &&
    hash.test(row.txId??'') && Number.isSafeInteger(row.transferIndex) && row.transferIndex!>=0 &&
    start<end && end-start<=1800000 && at>=start && at<=end && at<=Date.now() &&
    Object.keys(row.amlDetails??{}).length===1 && m?.intake===topupIntake && hash.test(m.cardHash??'') &&
    /^41(?!0{40}$)[a-f0-9]{40}$/.test(m.sender??'') && /^[a-f0-9]{32}$/.test(m.screeningEventId??'');
}

export function approvedTopupPayer(c:Mandate,row:ManualRow) {
  const r=row.amlDetails?.manual?.admission, at=new Date(row.receivedAt!).getTime();
  return topupReceipt(c,row) && authentic(c,topupFacts(c,row,'payer'),r,topupProvider) &&
    r.decision==='pass' && r.at>=at && r.at<=at+reviewDay;
}

export function manualTopupCleared(row:ManualRow) {
  const c=mandate(), m=row.amlDetails?.manual;
  if (!c || row.amlStatus!=='clear' || !m?.admission || !approvedTopupPayer(c,row)) return false;
  const r=m.transfer;
  return authentic(c,topupFacts(c,row,'transfer'),r,topupProvider) && r.decision==='pass' &&
    r.at>=m.admission.at && r.at<=new Date(row.receivedAt!).getTime()+reviewDay && r.assessment!==m.admission.assessment;
}
