import type { IssuerAdapter } from './contract';

type Result = Awaited<ReturnType<NonNullable<IssuerAdapter['firstTestPurchase']>>>;
export type Attempt = {
  state: 'reserved' | 'review' | 'pending' | 'declined' | 'settled';
  before: number;
  last4: string;
  result?: Result;
  after?: number;
};
type Evidence = {
  cardId: string;
  transactionId?: string;
  finalPurchaseDebit?: boolean;
  journal?: { amount?: string; currency?: string; status?: string };
};
type Input = {
  cardId: string;
  last4: string | null;
  transferId: string;
  gross: number;
  credited: number;
  events: Evidence[];
  previous: Attempt | null;
  reserve: (attempt: Attempt) => Promise<void>;
  save: (attempt: Attempt) => Promise<void>;
};

// Called only after the staging bridge authenticated the request and matched
// the Flex+ order, issued card, signed issuance and top-up notifications.
export async function runFlex(action: 'purchase' | 'verify', input: Input, issuer: IssuerAdapter) {
  const { cardId, transferId, credited, gross } = input;
  if (issuer.id !== 'izipay' || issuer.mode !== 'sandbox' ||
      !issuer.checkTestAccount || !issuer.testStatement || !issuer.fundingStatus ||
      !issuer.firstTestPurchase || !/^card_test_[A-Za-z0-9_-]+$/.test(cardId) ||
      !Number.isSafeInteger(credited) || credited < 100 || credited > gross ||
      gross !== 1000 || !transferId) throw new Error('Ineligible test order');
  await issuer.checkTestAccount();
  const topup = await issuer.fundingStatus(cardId, transferId);
  if (topup.op !== 'fund' || topup.cardId !== cardId ||
      topup.transferId !== transferId || topup.state !== 'credited' ||
      topup.grossCents !== gross || topup.netCents !== credited)
    throw new Error('Top-up does not match');

  let attempt = input.previous;
  if (!attempt) {
    if (action !== 'purchase') throw new Error('No purchase to verify');
    const before = await issuer.testStatement(cardId);
    if (before.purchases.length || before.balanceCents !== credited ||
        (input.last4 !== null && before.last4 !== input.last4))
      throw new Error('Starting position does not match');
    attempt = { state: 'reserved', before: credited, last4: before.last4 };
    // This insert must win the two DB unique constraints before the POST.
    // A transport failure leaves the reservation in place across restarts.
    await input.reserve(attempt);
    const result = await issuer.firstTestPurchase(cardId);
    attempt = { ...attempt, result, state: result.status === 'failed' ? 'declined' : 'pending' };
    await input.save(attempt);
  }
  // A lost response does not prove which transaction the POST created.
  // Even a plausible later debit needs manual attribution in that case.
  const after = await issuer.testStatement(cardId);
  const { result } = attempt;
  let state: Attempt['state'] = 'review';
  if (result && attempt.before === credited && after.last4 === attempt.last4) {
    const tx = after.purchases[0];
    const matches = input.events.filter(e =>
      e.cardId === cardId && e.transactionId === result.id &&
      (e.finalPurchaseDebit === true || e.journal?.status === 'reversed'));
    const signed = matches[0]?.journal;
    if (result.status === 'failed') {
      state = 'declined';
    } else if (after.purchases.length > 1 || matches.length > 1 ||
        (tx && (tx.id !== result.id || tx.amount !== -1 || tx.currency !== 'USD' ||
          !tx.debit || tx.merchant.toUpperCase() !== 'OPENAI')) ||
        (matches.length && (!signed || signed.currency !== 'USD' ||
          Number(signed.amount) !== 1 || signed.status !== 'success')) ||
        result.balanceCents !== credited - 100) {
      state = 'review';
    } else if (!tx || tx.status === 'PENDING' || !signed) {
      state = 'pending';
    } else if (tx.status === 'SUCCESS' && after.balanceCents === credited - 100) {
      state = 'settled';
    }
  }
  const updated = { ...attempt, state, after: after.balanceCents };
  // A concurrent read may see the reservation while the POST is in flight.
  // Do not overwrite the later issuer receipt with the empty reservation.
  if (result) await input.save(updated);
  return updated;
}
