import { manualCleared, manualProvider, reservedIntake, type ManualEvidence, type ManualRow } from './manual-aml-evidence';
import { createHash } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { mainnets } from './custody';
import { transition } from './payment-events';
import { scoreIncoming, scorechainPassed, type ScorechainEvidence } from './scorechain';

const deposits = 'api::live-deposit.live-deposit';
const endpoint = 'https://extrnlapiendpoint.silencatech.com/';
const minute = 60_000;
const uidPattern = /^[a-zA-Z0-9_-]{1,128}$/;
const riskSignals = ['sanctions','terrorism_financing','stolen_coins','ransom','mixer','scam'];
export const automaticBusinessProvider = 'amlbot_business_v1';

export function amlConfig() {
  if (localScheduler() && process.env.AMLBOT_ENABLED !== 'true') return null;
  const accessId = process.env.AMLBOT_ACCESS_ID?.trim();
  const key = process.env.AMLBOT_ACCESS_KEY?.trim();
  const threshold = Number(process.env.AMLBOT_REVIEW_PERCENT);
  if (!accessId || !/^\d+$/.test(accessId) || !key ||
      !Number.isInteger(threshold) || threshold < 1 || threshold > 100) return null;
  return {accessId, key, threshold};
}

// Credentials used for old orders do not enroll new Business purchases.
export function automaticBusinessReady() {
  return process.env.SURF_BUSINESS_AUTOMATIC === 'true' &&
    process.env.AMLBOT_ENABLED === 'true' && !!amlConfig();
}

export function localScheduler() {
  return process.env.SURF_LIVE_SCHEDULER === 'strapi';
}

// Pin the obligation to the invoice. Losing credentials must never release a hold.
export function requiresAml() {
  return localScheduler() || process.env.AMLBOT_ENABLED === 'true';
}

export function amlQueue(row: {amlStatus?:string | null}, at:number) {
  return row.amlStatus || requiresAml()
    ? {amlStatus:'queued', nextCheckAt:new Date(at + 5 * minute)}
    : {};
}

type Decision = {
  manual?: ManualEvidence;
  scorechain?: ScorechainEvidence;
  uid?:string; score?:number; reason?:string; threshold?:number; attempts?:number;
  txId?:string; address?:string; transferIndex?:number; units?:string;
  reference?:string; tatumSender?:'not_listed';
};
export type ScreenedPayment = Omit<ManualRow,'amlDetails'> & {
  amlDetails?:Decision | null;
  priorBusinessReview?:ManualRow['amlDetails'];
};

function automaticReceipt(row:ScreenedPayment) {
  // A second assessment is additive. Revalidate the original evidence at
  // submission, polling, collection and issue without changing the saved row.
  const prior = row.priorBusinessReview;
  if (prior != null && (prior.manual?.intake !== reservedIntake ||
      !manualCleared({...row,amlProvider:manualProvider,amlStatus:'clear',amlDetails:prior}))) return false;
  const d = row.amlDetails;
  const at = new Date(row.receivedAt!).getTime();
  return row.checkoutKind === 'paid_izipay' && row.issuerProvider === 'izipay' &&
    row.productSlug === 'apple-google-pay' && row.totalCents === 500 && row.receivedUnits === '5000000' &&
    /^surf-account-[1-9]\d*$/.test(row.customerRef ?? '') && row.customerRef === process.env.SURF_BUSINESS_PILOT_SUBJECT &&
    !!row.customerEmail && row.customerEmail === process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() &&
    /^live-[a-f0-9]{32}$/.test(row.reference ?? '') && /^[a-f0-9]{64}$/.test(row.txId ?? '') &&
    /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(row.address ?? '') && !!row.treasuryAddress && row.address !== row.treasuryAddress &&
    Number.isSafeInteger(row.transferIndex) && row.transferIndex! >= 0 && !row.additionalPaymentReview &&
    at >= new Date(row.openedAt!).getTime() && at <= new Date(row.expiresAt!).getTime() &&
    row.scorechainMinimum == null && d?.tatumSender === 'not_listed' && !('manual' in d) && !('scorechain' in d) &&
    typeof d.threshold === 'number' && Number.isInteger(d.threshold) && d.threshold >= 1 && d.threshold <= 100;
}

function sameBusinessCheck(row:ScreenedPayment) {
  const d = row.amlDetails;
  return typeof d?.uid === 'string' && uidPattern.test(d.uid) && d.reference === row.reference &&
    Number.isSafeInteger(d.attempts) && d.attempts! >= 1 && d.attempts! <= 15 &&
    d.txId === row.txId && d.address === row.address && d.transferIndex === row.transferIndex &&
    d.units === row.receivedUnits;
}

export function amlCleared(row:ScreenedPayment) {
  if (row.priorBusinessReview != null && row.amlProvider !== automaticBusinessProvider) return false;
  if (row.amlProvider === manualProvider) return manualCleared(row);
  if (row.amlProvider === automaticBusinessProvider) {
    const d = row.amlDetails;
    return row.amlStatus === 'clear' && automaticReceipt(row) && sameBusinessCheck(row) &&
      typeof d?.score === 'number' && d.score >= 0 && d.score < d.threshold! / 100 && d.reason === undefined;
  }
  if (row.amlDetails?.tatumSender !== undefined) return false;
  if (row.amlDetails?.manual) return false;
  if (row.amlProvider != null) {
    const details = row.amlDetails;
    return row.amlProvider === 'scorechain' && row.amlStatus === 'clear' &&
      row.scorechainMinimum != null && !!details && !details.reason && !details.uid &&
      scorechainPassed(row, row.scorechainMinimum, details.scorechain);
  }
  // A legacy order must still have its original AMLBot decision, even with a valid Scorechain result.
  if (row.scorechainMinimum != null || row.amlDetails?.scorechain) {
    if (row.scorechainMinimum == null ||
        !scorechainPassed(row, row.scorechainMinimum, row.amlDetails?.scorechain)) return false;
  }
  if (row.amlStatus == null) return row.amlDetails == null;
  const d = row.amlDetails;
  return row.amlStatus === 'clear' && !!d?.uid && !d.reason &&
    typeof d.threshold === 'number' && d.threshold > 0 && d.threshold <= 100 &&
    typeof d.score === 'number' && d.score >= 0 && d.score < d.threshold / 100 &&
    !!row.txId && d.txId === row.txId &&
    d.address === row.address && d.transferIndex === row.transferIndex && d.units === row.receivedUnits;
}

type Order = ScreenedPayment & {id:number; address:string; txId:string; transferIndex:number; receivedUnits:string};
type Result = { status:'pending' | 'clear' | 'review'; details:Decision };

async function request(row:Order, config:NonNullable<ReturnType<typeof amlConfig>>):Promise<Result> {
  const {accessId,key,threshold} = config;
  const uid = row.amlDetails?.uid;
  const invalid:Result = {status:'review',details:{uid,reason:'invalid_response'}};
  if (!/^[a-f0-9]{64}$/.test(row.txId) || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(row.address) ||
      (row.amlStatus === 'pending' && (!uid || !uidPattern.test(uid)))) return invalid;
  // AMLBot Web API requires this signature, including for free UID lookups.
  const token = createHash('md5').update([uid || row.txId,key,accessId].join(':')).digest('hex');
  const body = new URLSearchParams({accessId,token});
  if (uid) body.set('uid',uid);
  else for (const [name,value] of Object.entries({
    hash:row.txId,address:row.address,asset:'TRX',direction:'deposit',flow:'advanced',
  })) body.set(name,value);
  const response = await fetch(endpoint + (uid ? 'recheck/' : ''), {
    method:'POST',body,redirect:'error',signal:AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('AMLBot unavailable');
  const reply = await response.json() as {result?:boolean; termsConfirmRequired?:boolean; data?:Record<string,unknown>};
  const d = reply?.data;
  if (reply?.result !== true || reply.termsConfirmRequired || !d ||
      typeof d.uid !== 'string' || !uidPattern.test(d.uid) || (uid && d.uid !== uid) ||
      d.tx !== row.txId || d.address !== row.address || d.asset !== 'TRX' ||
      (d.network != null && d.network !== 'TRX') || d.flow !== 'advanced') return invalid;
  if (d.status === 'pending') return {status:'pending',details:{uid:d.uid}};
  const tokenDetails = d.tokenDetails as Record<string,unknown> | undefined;
  if (tokenDetails?.code !== 'USDT' || tokenDetails.precision !== 6 ||
      tokenDetails.issuer !== mainnets.TRON.tokens.USDT || String(d.amount) !== row.receivedUnits) {
    return {status:'review',details:{uid:d.uid,reason:'transfer_mismatch'}};
  }
  const score = d.riskscore;
  const signals = d.signals as Record<string,unknown> | undefined;
  if (d.status !== 'success' || d.direction !== 'deposit' ||
      typeof score !== 'number' || !Number.isFinite(score) || score < 0 || score > 1 ||
      !signals || typeof signals !== 'object' || Array.isArray(signals) ||
      Object.values(signals).some(v=>typeof v !== 'number' || v < 0 || v > 1)) return invalid;
  if (row.amlProvider === automaticBusinessProvider &&
      (d.network !== 'TRX' || (typeof d.amount !== 'string' && typeof d.amount !== 'number') ||
       typeof d.hasBlackListFlag !== 'boolean' ||
       riskSignals.some(name => !Number.isFinite(signals[name])))) return invalid;
  const flagged = riskSignals.find(name=>Number(signals[name]) > 0);
  const reason = d.hasBlackListFlag || d.blackListsConnections ? 'blacklist' : flagged || (score >= threshold/100 ? 'threshold' : undefined);
  return {status:reason ? 'review' : 'clear',details:{uid:d.uid,score,threshold,reason}};
}

// Called only by the scheduled job. Reserve the paid submission before leaving
// the database. After an ambiguous POST, never spend a second credit automatically.
export async function screenDeposit(app:Core.Strapi,row:Order) {
  if (row.amlProvider === manualProvider) return;
  if (!['queued','checking','pending'].includes(row.amlStatus || '')) return;
  const store = app.db.query(deposits);
  const where = {id:row.id,paymentState:'received',txId:row.txId,address:row.address,
    amlProvider:row.amlProvider ?? {$null:true},scorechainMinimum:row.scorechainMinimum ?? {$null:true},
    transferIndex:row.transferIndex,receivedUnits:row.receivedUnits};
  const now = Date.now();
  const automatic = row.amlProvider === automaticBusinessProvider;
  if (automatic && process.env.SURF_BUSINESS_AUTOMATIC === 'false') return;
  const config = row.amlProvider == null || (automatic && automaticBusinessReady()) ? amlConfig() : null;
  const uid = row.amlDetails?.uid;
  const attempts = (row.amlDetails?.attempts ?? 0) + 1;
  const status = row.amlStatus;
  const lease = new Date(now + 2 * minute);
  const claim = await store.updateMany({
    where:{...where,amlStatus:status,nextCheckAt:{$lte:new Date(now)}},
    data:{amlStatus:'checking',nextCheckAt:lease},
  });
  if (!claim.count) return;
  let decision:Result;
  const minimum = row.scorechainMinimum;
  let scorechain = row.amlDetails?.scorechain;
  if (status === 'checking' && !uid) {
    decision = {status:'review',details:{reason:'interrupted'}};
  } else if (automatic && (!automaticReceipt(row) || (status === 'queued'
      ? Object.keys(row.amlDetails!).some(k => k !== 'threshold' && k !== 'tatumSender')
      : !sameBusinessCheck(row) || row.amlDetails?.score !== undefined ||
        (row.amlDetails?.reason !== undefined && row.amlDetails.reason !== 'unavailable')))) {
    decision = {status:'review',details:{reason:'invalid_business_receipt'}};
  } else if (row.amlProvider != null && !automatic) {
    // Only a fresh, leased receipt can spend a credit. Never retry an uncertain submission
    // or substitute another provider when the pinned policy cannot be satisfied.
    if (row.amlProvider !== 'scorechain' || minimum == null || status !== 'queued' ||
        row.amlDetails != null || attempts !== 1) {
      decision = {status:'review',details:{reason:'scorechain_invalid_state'}};
    } else {
      scorechain = await scoreIncoming(row, minimum);
      decision = scorechainPassed(row, minimum, scorechain)
        ? {status:'clear',details:{}}
        : {status:'review',details:{reason:'scorechain_' + (scorechain.reason ?? 'invalid_response')}};
    }
  } else if (!config || attempts > 15) {
    decision = {status:'review',details:{uid,reason:!config ? 'configuration' : 'timeout'}};
  } else {
    // One lease covers both paid POSTs. A pending AMLBot UID only permits polling.
    if (minimum != null && status === 'queued' && !uid && !scorechain)
      scorechain = await scoreIncoming(row, minimum);
    if ((minimum != null || scorechain) &&
        (minimum == null || !scorechainPassed(row, minimum, scorechain))) {
      decision = {status:'review',details:{uid,reason:'scorechain_' + (scorechain?.reason ?? 'missing_evidence')}};
    } else {
      try {
        decision = await request(row,automatic ? {...config,threshold:row.amlDetails!.threshold!} : config);
      } catch {
        decision = {status:uid ? 'pending' : 'review',details:{uid,reason:'unavailable'}};
      }
    }
  }
  if (automatic) {
    decision.details.reference = row.reference;
    decision.details.threshold = row.amlDetails?.threshold;
    decision.details.tatumSender = row.amlDetails?.tatumSender;
  } else if (scorechain) decision.details.scorechain = scorechain;
  const details = {...decision.details,attempts,txId:row.txId,address:row.address,
    transferIndex:row.transferIndex,units:row.receivedUnits};
  const review = decision.status === 'review';
  await transition(app,row.id,'aml_'+decision.status,{
    where:{...where,amlStatus:'checking',nextCheckAt:lease},
    data:{amlStatus:decision.status,amlDetails:details,
      ...(review ? {paymentState:'review',sweepState:'review'} : {}),
      nextCheckAt:review ? null : decision.status === 'pending' ? lease : new Date()},
  },{aml:decision.details});
}
