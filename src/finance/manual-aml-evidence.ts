import { createHash, createPublicKey, verify } from 'node:crypto';
import { mainnets } from './custody';
import { businessKeyStatus, paidKeyAllows } from './issuers/paid-key';

// A single external compliance mandate. No signing key, client-supplied
// reviewer identity, default approver or "manual clear" flag in this service.
export const manualProvider = 'manual_business_v1';
export const directBusinessIssue = () => process.env.SURF_BUSINESS_DIRECT_ISSUE === 'true';
export const verifyBusinessReceipt = () => directBusinessIssue() || process.env.SURF_BUSINESS_DIRECT_ISSUE === 'verify';
export const reservedIntake = 'reserved_tron_5_v1';
const product = 'apple-google-pay';
const units = '5000000';
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const hash = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
export const reviewDay = 86_400_000;

// The pilot names an exact technical scope. It makes no assertion that a
// policy document exists. A key proof cannot serve as either case report.
export const pilotScope = 'surf-business-pilot-tron-5-v1';
// Single named reserving operator for this pilot. The e-mail pin is server-only.
export const pilotReviewerId = 1;
export const pilotReviewerEmailHash = '9920e93a254b753e3043bdec945677517c83e5278e763b021d563660f4d1d589';
export type PilotGrant = {pilot:typeof pilotScope; owner:string; reviewer:typeof pilotReviewerId; spki:string; proof:string};

export function readMandate(raw:unknown) {
  try {
    if (!raw || typeof raw!=='object' || Array.isArray(raw)) return null;
    const fields = Object.keys(raw).sort().join(',');
    const {owner,policy,reviewer,spki,pilot,proof} = raw as Record<string,unknown>;
    const subject = process.env.SURF_BUSINESS_PILOT_SUBJECT!;
    const email = process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase()!;
    if (!businessKeyStatus().businessKeyBound || !paidKeyAllows(product, subject, email) ||
        !hash(owner) || digest(subject + '\n' + email) !== owner ||
        (subject==='surf-account-6' && (reviewer!==pilotReviewerId || !email ||
          digest(email.trim())===pilotReviewerEmailHash)) ||
        typeof reviewer!=='number' || !Number.isSafeInteger(reviewer) || reviewer < 1 ||
        typeof spki !== 'string' || spki.length > 200) return null;
    const key = createPublicKey({format:'der', type:'spki', key:Buffer.from(spki,'base64')});
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
        key.export({type:'spki', format:'der'}).toString('base64') !== spki) return null;
    if (fields==='owner,policy,reviewer,spki' && hash(policy))
      return {subject,email,owner,policy,reviewer,key};
    if (fields!=='owner,pilot,proof,reviewer,spki' || pilot!==pilotScope ||
        subject!=='surf-account-6' ||
        typeof proof!=='string' || !/^[A-Za-z0-9+/]{86}==$/.test(proof)) return null;
    const payload = Buffer.from(JSON.stringify([pilotScope,owner,reviewer,spki]));
    const signature = Buffer.from(proof,'base64');
    if (signature.toString('base64')!==proof ||
        !verify('sha256',payload,{key,dsaEncoding:'ieee-p1363'},signature)) return null;
    return {subject,email,owner,pilot:pilotScope,reviewer,key};
  } catch { return null; }
}

export function mandate() {
  try { return readMandate(JSON.parse(process.env.SURF_BUSINESS_AML_MANDATE ?? 'null')); }
  catch { return null; }
}
export type Mandate = NonNullable<ReturnType<typeof mandate>>;
export type Report = {
  scope: string; at: number; decision: 'pass' | 'hold'; sanctions: string;
  source: string; assessment: string; signature: string;
};
export type ManualEvidence = {
  intake?: typeof reservedIntake | 'business_topup_v1'; cardHash?:string; screeningEventId?:string; admission?: Report; sender?: string; transfer?: Report;
};
export type ManualRow = {
  amlProvider?: string | null; scorechainMinimum?: number | null;
  amlStatus?: string | null; amlDetails?: {manual?: ManualEvidence} | null;
  customerEmail?: string; customerRef?: string; checkoutKind?: string; issuerProvider?: string;
  topupCardReference?:string; topupGrossCents?:number; topupCreditCents?:number;
  totalCents?: number; productSlug?: string; reference?: string; treasuryAddress?: string;
  address?: string; txId?: string; transferIndex?: number; receivedUnits?: string;
  receivedAt?: string; openedAt?: string; expiresAt?: string; additionalPaymentReview?: boolean;
};

// The reviewer can see the exact facts before generating a key. Only a
// verified public mandate can authenticate a decision over those facts.
export function admissionFacts(c: Pick<Mandate,'owner'|'reviewer'|'pilot'|'policy'>, treasury: string) {
  return {provider:manualProvider, stage:'payer', owner:c.owner,
    ...(c.pilot===pilotScope ? {pilot:pilotScope} : {policy:c.policy}), reviewer:c.reviewer,
    product, quantity:1, network:'TRON-mainnet', contract:mainnets.TRON.tokens.USDT, units, treasury};
}
export function transferFacts(c: Mandate, row: ManualRow, sender: string) {
  return {...admissionFacts(c,row.treasuryAddress!),stage:'transfer',
    prior:digest(row.amlDetails!.manual!.admission!.signature), reference:row.reference, sender,
    address:row.address, txId:row.txId, index:row.transferIndex, receivedAt:new Date(row.receivedAt!).getTime()};
}
export const scopeOf = (facts: object) => digest(JSON.stringify(facts));

// Report hashes identify the three distinct case files retained by Compliance.
// The authority signs the ordered tuple, independent of JSONB field ordering.
export function authentic(c: Mandate, facts: object, r?: Report, domain:typeof manualProvider|'manual_business_topup_v1'=manualProvider): r is Report {
  try {
    if (!r || Object.keys(r).length !== 7 || r.scope !== scopeOf(facts) ||
        !Number.isSafeInteger(r.at) || r.at < 1 || r.at > Date.now() ||
        !['pass','hold'].includes(r.decision) || ![r.sanctions,r.source,r.assessment].every(hash) ||
        new Set([r.sanctions,r.source,r.assessment]).size !== 3 ||
        typeof r.signature !== 'string' || !/^[A-Za-z0-9+/]{86}==$/.test(r.signature)) return false;
    const payload = JSON.stringify([domain,r.scope,r.at,r.decision,r.sanctions,r.source,r.assessment]);
    return verify('sha256',Buffer.from(payload),{key:c.key,dsaEncoding:'ieee-p1363'},Buffer.from(r.signature,'base64'));
  } catch { return false; }
}

export function belongs(c: Mandate, row: ManualRow) {
  return row.amlProvider === manualProvider && row.scorechainMinimum == null &&
    row.customerRef === c.subject && row.customerEmail === c.email && row.checkoutKind === 'paid_izipay' &&
    row.issuerProvider === 'izipay' && row.productSlug === product && row.totalCents === 500 &&
    /^live-[a-f0-9]{32}$/.test(row.reference ?? '') && !!row.address && !!row.treasuryAddress &&
    row.address !== row.treasuryAddress && !row.additionalPaymentReview;
}

export function validAdmission(c: Mandate, row: ManualRow) {
  const r = row.amlDetails?.manual?.admission;
  const opened = new Date(row.openedAt!).getTime();
  const expiry = new Date(row.expiresAt!).getTime();
  if (!belongs(c,row) || Object.keys(row.amlDetails ?? {}).length !== 1 ||
      !authentic(c,admissionFacts(c,row.treasuryAddress!),r) || r.decision!=='pass' || !(expiry>opened)) return false;
  if (row.amlDetails?.manual?.intake===reservedIntake) {
    const at = new Date(row.receivedAt!).getTime();
    return c.pilot===pilotScope && c.subject==='surf-account-6' && c.reviewer===pilotReviewerId &&
      at>=opened && at<=expiry && expiry-opened<=30*60_000 && r.at>=at && r.at<=at+reviewDay;
  }
  return row.amlDetails?.manual?.intake===undefined && opened>=r.at && expiry<=r.at+reviewDay;
}

// Reverify both signatures and the complete receipt on every settlement and
// issuer path. An expired, denied or missing mandate cannot become a legacy row.
export function manualCleared(row: ManualRow) {
  const c = mandate();
  const m = row.amlDetails?.manual;
  const at = new Date(row.receivedAt!).getTime();
  if (!c || row.amlStatus !== 'clear' || !validAdmission(c,row) || !m?.admission || !m.sender ||
      !/^41[0-9a-f]{40}$/.test(m.sender) || !hash(row.txId) || row.receivedUnits !== units ||
      !Number.isSafeInteger(row.transferIndex) || row.transferIndex! < 0 ||
      !(at >= new Date(row.openedAt!).getTime() && at <= new Date(row.expiresAt!).getTime())) return false;
  const r = m.transfer;
  return authentic(c,transferFacts(c,row,m.sender),r) && r.decision === 'pass' &&
    r.at >= at && r.at >= m.admission.at && r.at <= at + reviewDay && r.assessment !== m.admission.assessment;
}
