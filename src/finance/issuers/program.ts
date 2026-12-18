// Server-side sandbox profiles. No HTTP route accepts this object, the adapter,
// the tariff or screening results from a browser.
import { amlCleared, type ScreenedPayment } from '../amlbot';
import { mainnets } from '../custody';
import { quoteTopUp } from '../top-up';
import {
  identifier,
  requireValue,
  type IssuerAdapter,
  type Product,
  type Receipt,
} from './contract';
import { hash, SandboxError } from './journal';

type Tariff = {
  version: string;
  retailBps: number;
  costBps: number;
  fixedCents: number;
  basis: 'gross' | 'credit' | 'deduct';
  minimumNetCents: number;
};

export type Funding = Extract<Receipt, { op: 'fund' }>;
export type LoadPlan = ReturnType<typeof quoteLoad> & { cardId: string };
export type Statement = {
  account: string;
  issuer: string;
  environment: 'sandbox';
  currency: 'USD';
  operationKey: string;
  transferId: string;
  cardId: string;
  debitCents: number;
  feeCents: number;
  creditCents: number;
  state: 'credited' | 'failed';
};
export type ProgramAdapter = Omit<IssuerAdapter, 'id'> & {
  id: string;
  mode: 'sandbox';
  account: string;
  submitTest: NonNullable<IssuerAdapter['submitTest']>;
  fundingStatus: NonNullable<IssuerAdapter['fundingStatus']>;
  // Independent statement, not the POST response or an unverified notification.
  statement(transferId: string): Promise<Statement | null>;
  // Optional, authenticated read by merchant reference for a lost POST response.
  findTransfer?(
    operationKey: string,
  ): Promise<Pick<
    Statement,
    | 'account'
    | 'issuer'
    | 'environment'
    | 'operationKey'
    | 'cardId'
    | 'transferId'
  > | null>;
};
export type Program = {
  adapter: ProgramAdapter;
  product: Product;
  bin: string;
  applePay: boolean;
  googlePay: boolean;
  tariff: Tariff;
  maxExposureCents: number;
};

export type LoadSource = ScreenedPayment & {
  network: 'TRON';
  asset: 'USDT';
  contract: string;
  confirmed: boolean;
  sanctions: boolean;
  otherFlags: boolean;
  txId: string;
  transferIndex: number;
  address: string;
  receivedUnits: string;
  // Binding from the trusted order record, never a client-provided verdict.
  programKey: string;
  cardId: string;
};

export function programScope(program: Program) {
  const { adapter, product, bin } = program;
  requireValue(
    adapter.mode === 'sandbox' &&
      /^[a-z0-9-]{1,40}$/.test(identifier(adapter.id)),
  );
  requireValue(product === 'virtual-card' || product === 'apple-google-pay');
  requireValue(/^\d{6,8}$/.test(identifier(bin)));
  const provider =
    'sandbox:' + adapter.id + ':' + hash(identifier(adapter.account));
  return {
    provider,
    programKey: hash(JSON.stringify([provider, product, bin])),
  };
}

export function checkProgram(program: Program) {
  if (
    program.product === 'apple-google-pay' &&
    (program.applePay !== true || program.googlePay !== true)
  )
    throw new SandboxError(403, 'Wallet capabilities not verified');
  if (
    !Number.isSafeInteger(program.maxExposureCents) ||
    program.maxExposureCents < 0
  )
    throw new SandboxError(503, 'Invalid exposure limit');
}

export function sourceKey(
  source: LoadSource | undefined,
  programKey: string,
  cardId: string,
  customerCents: number,
) {
  // This test lane is strictly 1:1 USDT/USD. No rounding of token dust.
  if (
    !source ||
    source.programKey !== programKey ||
    source.cardId !== cardId ||
    source.network !== 'TRON' ||
    source.asset !== 'USDT' ||
    source.contract !== mainnets.TRON.tokens.USDT ||
    typeof source.txId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(source.txId) ||
    !Number.isSafeInteger(source.transferIndex) ||
    source.transferIndex < 0 ||
    typeof source.address !== 'string' ||
    !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(source.address) ||
    source.receivedUnits !== String(customerCents * 10000) ||
    source.confirmed !== true ||
    source.sanctions !== false ||
    source.otherFlags !== false ||
    source.amlStatus !== 'clear' ||
    !amlCleared(source) ||
    typeof source.amlDetails?.uid !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(source.amlDetails.uid) ||
    typeof source.amlDetails.threshold !== 'number' ||
    !Number.isInteger(source.amlDetails.threshold) ||
    source.amlDetails.threshold > 60
  )
    throw new SandboxError(403, 'Screened funding evidence required');
  // Uniqueness spans all orders, accounts, issuers and programs.
  return hash(
    JSON.stringify([
      source.network,
      source.contract,
      source.txId,
      source.transferIndex,
    ]),
  );
}

export function quoteLoad(customerCents: number, t: Tariff) {
  requireValue(
    Number.isSafeInteger(customerCents) &&
      customerCents > 0 &&
      customerCents <= 1_000_000,
  );
  requireValue(
    Number.isSafeInteger(t.fixedCents) &&
      t.fixedCents >= 0 &&
      t.fixedCents <= 1_000_000,
  );
  requireValue(
    Number.isSafeInteger(t.minimumNetCents) && t.minimumNetCents > 0,
  );
  requireValue(
    Number.isInteger(t.costBps) && t.costBps >= 0 && t.costBps < 10000,
  );
  const { card, fee } = quoteTopUp(BigInt(customerCents), t.retailBps, 0);
  const fixed = BigInt(t.fixedCents);
  const pct = (v: bigint) => (v * BigInt(t.costBps) + 5000n) / 10000n;
  let debit: bigint;
  if (t.basis === 'deduct') {
    // Find the smallest debit yielding the exact agreed credit after rounding.
    let lo = card + fixed,
      hi = BigInt(customerCents);
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      if (mid - pct(mid) - fixed < card) lo = mid + 1n;
      else hi = mid;
    }
    debit = lo;
    requireValue(debit - pct(debit) - fixed === card);
  } else {
    requireValue(t.basis === 'credit' || t.basis === 'gross');
    debit =
      card + fixed + pct(t.basis === 'credit' ? card : BigInt(customerCents));
  }
  requireValue(
    card >= BigInt(t.minimumNetCents) && debit <= BigInt(customerCents),
  );
  return {
    version: identifier(t.version),
    customerCents,
    retailFeeCents: Number(fee),
    grossCents: Number(debit),
    netCents: Number(card),
    feeCents: Number(debit - card),
    marginCents: customerCents - Number(debit),
  };
}

export async function verifySettlement(
  adapter: ProgramAdapter,
  key: string,
  plan: LoadPlan,
  r: Funding,
) {
  if (r.cardId !== plan.cardId || r.grossCents !== plan.grossCents)
    throw new SandboxError(409, 'Unexpected funding target');
  if (r.state !== 'credited' && r.state !== 'failed') return;
  const line = await adapter.statement(identifier(r.transferId));
  verifyLine(adapter, key, plan, r, line);
}

export function verifyLine(
  adapter: ProgramAdapter,
  key: string,
  plan: LoadPlan,
  r: Funding,
  line: Statement | null,
) {
  const paid = r.state === 'credited';
  if (
    r.op !== 'fund' ||
    r.cardId !== plan.cardId ||
    r.grossCents !== plan.grossCents ||
    (!paid && r.state !== 'failed')
  )
    throw new SandboxError(409, 'Non-final or conflicting load');
  if (
    !line ||
    line.environment !== 'sandbox' ||
    line.issuer !== adapter.id ||
    line.account !== adapter.account ||
    line.operationKey !== key ||
    line.currency !== 'USD' ||
    line.cardId !== plan.cardId ||
    line.transferId !== r.transferId ||
    line.state !== r.state ||
    line.debitCents !== (paid ? plan.grossCents : 0) ||
    line.creditCents !== (paid ? plan.netCents : 0) ||
    line.feeCents !== (paid ? plan.feeCents : 0) ||
    (r.netCents ?? 0) !== line.creditCents
  )
    throw new SandboxError(409, 'Statement does not confirm this load');
}
