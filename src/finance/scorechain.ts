import { mainnets } from './custody';

// Commercial Risk Scoring API. Never use the sandbox RPC or the free sanctions endpoint here.
const endpoint = 'https://api.scorechain.com/v1/scoringAnalysis';
const coin = mainnets.TRON.tokens.USDT;
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const transaction = /^[a-f0-9]{64}$/;
const validScore = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 100;

function apiKey() {
  const key = process.env.SCORECHAIN_API_KEY;
  return key && /^[!-~]+$/.test(key) ? key : null;
}

// Public to the operator only. Never include credentials or use the AMLBot percentage.
export function scorechainPolicy() {
  const mode = process.env.SCORECHAIN_MODE;
  const threshold = process.env.SCORECHAIN_MIN_SCORE;
  if (mode === 'off' || (!mode && !threshold && !process.env.SCORECHAIN_API_KEY))
    return { state: 'off' as const, minimum: null };
  const minimum = Number(threshold);
  if (mode !== 'required' || !apiKey() || !validScore(minimum) || String(minimum) !== threshold)
    return { state: 'incomplete' as const, minimum: null };
  return { state: 'required' as const, minimum };
}

type Receipt = { txId?: string; address?: string; transferIndex?: number; receivedUnits?: string };
type Reason = 'configuration' | 'unavailable' | 'invalid_response' | 'risk_signal' | 'below_minimum';
export type ScorechainEvidence = {
  minimum: number;
  reason?: Reason;
  id?: string;
  score?: number;
  txId?: string;
  address?: string;
  transferIndex?: number;
  units?: string;
};

function validReceipt(row: Receipt) {
  return typeof row.txId === 'string' && transaction.test(row.txId) &&
    typeof row.address === 'string' && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(row.address) &&
    Number.isSafeInteger(row.transferIndex) && row.transferIndex! >= 0 &&
    typeof row.receivedUnits === 'string' && /^[1-9]\d*$/.test(row.receivedUnits);
}

export function scorechainPassed(row: Receipt, minimum: number, evidence?: ScorechainEvidence) {
  return validScore(minimum) && validReceipt(row) && evidence?.minimum === minimum &&
    !evidence.reason && typeof evidence.id === 'string' && uuid.test(evidence.id) &&
    validScore(evidence.score) && evidence.score >= minimum &&
    evidence.txId === row.txId && evidence.address === row.address &&
    evidence.transferIndex === row.transferIndex && evidence.units === row.receivedUnits;
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Operator-initiated connectivity check. No customer data, analysis POST or clearance.
export async function scorechainCoverage() {
  const key = apiKey();
  if (!key) return 'missing_key';
  try {
    const response = await fetch('https://api.scorechain.com/v1/blockchains', {
      headers: { 'X-API-KEY': key, Accept: 'application/json' },
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(8000),
    });
    if (response.status === 401 || response.status === 403) return 'denied';
    if (response.status !== 200) return 'unavailable';
    const chains: unknown = await response.json();
    if (!Array.isArray(chains)) return 'unavailable';
    const tron = chains.filter(chain => record(chain) && chain.id === 'TRON');
    if (tron.length !== 1 || tron[0].isTestnet !== false) return 'unavailable';
    if (tron[0].coverageType === 'MINIMAL') return 'minimal';
    return tron[0].coverageType === 'FULL' ? 'full' : 'unavailable';
  } catch {
    return 'unavailable';
  }
}

// Scorechain uses higher scores for lower risk. Never average away a risk indicator
// or a sanctioned counterparty, even when the overall score is above policy.
const blockedTypes = new Set(['Sanction list', 'Terrorism', 'Ransomware', 'Scam', 'Phishing',
  'Community reported scam', 'Hack', 'Mixing service', 'Mixing pattern', 'Child abuse', 'Darkweb']);
function riskSignal(value: Record<string, unknown>) {
  return value.severity !== 'LOW_RISK' && value.severity !== 'NO_RISK' && value.severity !== 'MEDIUM_RISK';
}
function flaggedParty(value: unknown, minimum: number) {
  return !record(value) || typeof value.type !== 'string' || !value.type.trim() ||
    typeof value.score !== 'number' || !Number.isFinite(value.score) || value.score < minimum || value.score > 100 ||
    value.listType === 'BLOCKLIST' || blockedTypes.has(value.type) || riskSignal(value);
}

export async function scoreIncoming(row: Receipt, minimum: number): Promise<ScorechainEvidence> {
  const key = apiKey();
  if (!key || !validScore(minimum)) return { minimum, reason: 'configuration' };
  if (!validReceipt(row)) return { minimum, reason: 'invalid_response' };
  const request = {
    objectType: 'TRANSACTION', objectId: row.txId, analysisType: 'INCOMING', blockchain: 'TRON', coin,
  };
  let data: unknown;
  try {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: { 'X-API-KEY': key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(request),
    });
    if (response.status !== 200) return { minimum, reason: 'unavailable' };
    data = await response.json();
  } catch {
    // The request could already have consumed a credit. No retry on an ambiguous POST.
    return { minimum, reason: 'unavailable' };
  }
  const invalid: ScorechainEvidence = { minimum, reason: 'invalid_response' };
  if (!record(data) || typeof data.id !== 'string' || !uuid.test(data.id) || !record(data.request) ||
      !record(data.analysis) || !validScore(data.lowestScore)) return invalid;
  const echo = data.request;
  if (Object.entries(request).some(([k, v]) => echo[k] !== v)) return invalid;
  const { incoming, assigned } = data.analysis;
  if (!record(incoming) || incoming.hasResult !== true || !record(incoming.result)) return invalid;
  const result = incoming.result;
  if (!validScore(result.score) || !Array.isArray(result.risks) ||
      !Array.isArray(result.details) || !result.details.length) return invalid;
  let score = result.score;
  let flagged = result.risks.length > 0 || result.details.some(item => flaggedParty(item, minimum)) || riskSignal(result);
  if (assigned != null) {
    if (!record(assigned) || typeof assigned.hasResult !== 'boolean') return invalid;
    if (assigned.hasResult) {
      const own = assigned.result;
      if (!record(own) || !validScore(own.score) || !Array.isArray(own.risks)) return invalid;
      score = Math.min(score, own.score);
      flagged ||= own.risks.length > 0 || riskSignal(own);
    } else if (assigned.result != null) return invalid;
  }
  if (score !== data.lowestScore) return invalid;
  return {
    minimum, id: data.id, score, txId: row.txId, transferIndex: row.transferIndex,
    address: row.address, units: row.receivedUnits,
    ...(flagged ? { reason: 'risk_signal' as const } : score < minimum ? { reason: 'below_minimum' as const } : {}),
  };
}
