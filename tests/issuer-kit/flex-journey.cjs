// After tsc. Pure in-memory issuer and persistence, never loads secrets.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { runFlex } = require('../../dist/src/finance/issuers/flex-journey');

function fixture() {
  let posts = 0;
  let saved = null;
  const cardId = 'card_test_example';
  const transferId = 'demo-fund';
  const id = 'demo-purchase';
  const tx = { id, amount: -1, debit: true, currency: 'USD', status: 'SUCCESS', merchant: 'OPENAI' };
  const start = { balanceCents: 770, last4: '0001', purchases: [] };
  const end = { balanceCents: 670, last4: '0001', purchases: [tx] };
  const result = { id, status: 'success', balanceCents: 670 };
  const event = { cardId, transactionId: id, finalPurchaseDebit: true,
    journal: { amount: '1.00', currency: 'USD', status: 'success' } };
  const funding = { op: 'fund', cardId, transferId, state: 'credited', grossCents: 1000, netCents: 770 };
  const issuer = {
    id: 'izipay', mode: 'sandbox',
    async checkTestAccount() {},
    async fundingStatus() { return funding; },
    async testStatement() { return posts ? end : start; },
    async firstTestPurchase() {
      assert.equal(saved.state, 'reserved');
      posts++;
      return result;
    },
  };
  const input = {
    cardId, last4: '0001', transferId, gross: 1000, credited: 770,
    events: [event],
    async reserve(draft) {
      if (saved) throw new Error('Duplicate');
      saved = draft;
    },
    async save(attempt) { saved = attempt; },
  };
  return { input, issuer, tx, start, end, result, funding, event, count: () => posts,
    run: (action = 'purchase') => runFlex(action, { ...input, previous: saved }, issuer) };
}

test('purchase: journal first, one debit, signed event, independent statement and balance', async () => {
  const f = fixture();
  const r = await f.run();
  assert.equal(r.state, 'settled');
  assert.equal(r.before, 770);
  assert.equal(r.after, 670);
  await f.run();
  await f.run('verify');
  assert.equal(f.count(), 1);
});
test('parallel clicks share the unique reservation', async () => {
  const f = fixture();
  await Promise.allSettled([f.run(), f.run()]);
  assert.equal(f.count(), 1);
});
test('signed webhook arrives later: repeat reads only', async () => {
  const f = fixture();
  f.input.events = [];
  assert.equal((await f.run()).state, 'pending');
  f.input.events.push(f.event);
  assert.equal((await f.run('verify')).state, 'settled');
  assert.equal(f.count(), 1);
});
test('lost POST response: reserved, manual attribution, never repeat', async () => {
  const f = fixture();
  const submit = f.issuer.firstTestPurchase;
  f.issuer.firstTestPurchase = async () => { await submit(); throw new Error('timeout'); };
  await assert.rejects(() => f.run());
  assert.equal((await f.run()).state, 'review');
  assert.equal(f.count(), 1);
});
test('verify is read-only with no prior attempt', async () => {
  const f = fixture();
  await assert.rejects(() => f.run('verify'));
  assert.equal(f.count(), 0);
});
for (const [name, change] of [
  ['live adapter', f => f.issuer.mode = 'live'],
  ['wrong provider', f => f.issuer.id = 'other'],
  ['non-test card', f => f.input.cardId = 'card_example'],
  ['unverified account', f => f.issuer.checkTestAccount = async () => { throw new Error('blocked'); }],
  ['different top-up', f => f.funding.transferId = 'other'],
  ['wrong card', f => f.funding.cardId = 'card_test_other'],
  ['pending funding', f => f.funding.state = 'pending'],
  ['different net', f => f.funding.netCents = 769],
  ['insufficient funds', f => f.input.credited = 50],
  ['unexpected gross', f => f.input.gross = 5000],
  ['previous purchase', f => f.start.purchases.push(f.tx)],
  ['different last four', f => f.start.last4 = '9999'],
  ['unexpected starting balance', f => f.start.balanceCents = 769],
]) test('no debit: ' + name, async () => {
  const f = fixture();
  change(f);
  await assert.rejects(() => f.run());
  assert.equal(f.count(), 0);
});

for (const [name, state, change] of [
  ['purchase declined', 'declined', f => f.result.status = 'failed'],
  ['history delayed', 'pending', f => f.end.purchases = []],
  ['pending history', 'pending', f => f.tx.status = 'PENDING'],
  ['wrong transaction', 'review', f => f.tx.id = 'other'],
  ['wrong currency', 'review', f => f.tx.currency = 'EUR'],
  ['wrong merchant', 'review', f => f.tx.merchant = 'other'],
  ['wrong amount', 'review', f => f.tx.amount = -1.01],
  ['credit', 'review', f => f.tx.debit = false],
  ['duplicate purchase', 'review', f => f.end.purchases.push(f.tx)],
  ['stale balance', 'review', f => f.end.balanceCents = 770],
  ['unexpected POST balance', 'review', f => f.result.balanceCents = 669],
  ['different card event', 'pending', f => f.event.cardId = 'card_test_other'],
  ['different ID event', 'pending', f => f.event.transactionId = 'other'],
  ['non-final webhook', 'pending', f => f.event.finalPurchaseDebit = false],
  ['duplicate terminal events', 'review', f => f.input.events.push(f.event)],
  ['reversal', 'review', f => f.event.journal.status = 'reversed'],
  ['later credit reversal', 'review', f => f.input.events.push({
    ...f.event, finalPurchaseDebit: false, journal: { status: 'reversed' },
  })],
  ['amount mismatch', 'review', f => f.event.journal.amount = '2.00'],
]) test('stop at ' + state + ': ' + name, async () => {
  const f = fixture();
  change(f);
  assert.equal((await f.run()).state, state);
  await f.run('verify');
  assert.equal(f.count(), 1);
});
