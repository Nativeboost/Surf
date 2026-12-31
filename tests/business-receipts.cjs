// Run after tsc. All HTTP, outgoing messages, and database writes stay inside this process.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const path = require('node:path');
const { transition } = require('../dist/src/finance/payment-events');
const { relayLiveNotices, inspectActivationReceipt } = require('../dist/src/finance/activation-receipt');
const { acceptActivation, deliverActivationMails } = require('../dist/src/customer/activation-mail');
const transport = require('../dist/src/customer/lifecycle-mail');
const screening = require('../dist/src/finance/amlbot');

function matches(row, where) {
  return Object.entries(where).every(([key, value]) => {
    if (key === '$or') return value.some(filter => matches(row, filter));
    if (value?.$null) return row[key] == null;
    if (value?.$notNull) return row[key] != null;
    if (value?.$lte) return row[key] != null && new Date(row[key]) <= new Date(value.$lte);
    return row[key] === value;
  });
}

function fixture(t) {
  const account = { id: 8, confirmed: true, blocked: false, email: 'pilot@example.test' };
  const order = {
    id: 1, reference: 'live-' + randomUUID().replaceAll('-', ''), customerRef: 'surf-account-8',
    customerEmail: account.email, checkoutKind: 'paid_izipay', productSlug: 'apple-google-pay',
    issuerProvider: 'izipay', issuerState: 'not_requested', totalCents: 500, receivedUnits: '5000000',
    txId: '1'.repeat(64), transferIndex: 0, receivedAt: new Date(), paidAt: new Date(),
    paymentState: 'confirmed', sweepState: 'custody', amlProvider: 'manual_business_v1',
    amlStatus: 'clear', issuerFeeLimitCents: 800, surfSubsidyCents: 300,
  };
  const env = { SURF_BUSINESS_PILOT_SUBJECT: order.customerRef, SURF_BUSINESS_PILOT_EMAIL: account.email };
  for (const [key, value] of Object.entries(env)) {
    const old = process.env[key];
    t.after(() => { if (old === undefined) delete process.env[key]; else process.env[key] = old; });
    process.env[key] = value;
  }
  t.mock.method(screening, 'amlCleared', row => row.amlStatus === 'clear');
  const sent = [], outbox = [], events = [];
  const tables = {
    'api::live-deposit.live-deposit': [order], 'api::card-sale.card-sale': [],
    'api::payment-event.payment-event': events, 'api::card-activation-mail.card-activation-mail': outbox,
    'plugin::users-permissions.user': [account],
  };
  function query(uid) {
    const rows = tables[uid];
    const select = where => rows.filter(row => matches(row, where));
    function update({ where, data }) {
      const found = select(where);
      for (const row of found) Object.assign(row, data);
      return { count: found.length };
    }
    return {
      findOne: async ({ where }) => select(where)[0] ?? null,
      findMany: async ({ where }) => select(where).map(row => ({ ...row })),
      create: async ({ data }) => {
        if (rows === outbox && select({ reference: data.reference }).length) throw new Error('duplicate notice');
        rows.push({ id: rows.length + 1, ...data });
      },
      count: async ({ where }) => select(where).length, update, updateMany: update,
    };
  }
  const app = {
    db: { query, transaction: async run => run({}), dialect: { client: 'sqlite' } },
    config: { get: () => ['fixture'] }, dirs: { static: { public: path.resolve('public') } },
    log: { warn() {}, info() {}, error() {} },
  };
  const deliver = () => deliverActivationMails({ strapi: app });
  t.mock.method(transport, 'sendLifecycleMail', async (_, message, route) => {
    assert.equal(message.to, 'pilot@example.test');
    sent.push({ ...message, route });
  });
  t.mock.method(global, 'fetch', async (url, init) => {
    const proof = init.headers.Authorization.slice(7);
    if (url === 'https://api.surf.cards/api/card-activations/receive') {
      return new Response(null, { status: await acceptActivation(app, proof) });
    }
    assert.equal(url, 'https://surf.cards/dashboard/payment-lab/activation-receipt');
    const data = await inspectActivationReceipt(app, proof);
    return data ? Response.json(data) : new Response(null, { status: 404 });
  });
  const apply = (kind, data = {}) => transition(app, order.id, kind, { where: { id: order.id }, data });
  return { order, account, sent, events, outbox, apply, deliver, relay: () => relayLiveNotices(app) };
}

test('direct Business payment and activation survive one tick, retries and concurrent workers', async t => {
  const { order, apply, relay, deliver, sent, outbox } = fixture(t);
  await apply('business_received');
  await apply('issuer_issued', { issuerState: 'issued', issuerCardId: 'izipay:fixture', issuerStatus: 'active' });
  assert.notEqual(order.activationNoticeId, order.businessNoticeId);
  await Promise.all([relay(), relay()]);
  await Promise.all([deliver(), deliver()]);
  await relay();
  await deliver();
  assert.equal(outbox.length, 2);
  assert.deepEqual(sent.map(mail => mail.subject).sort(), ['Surf Card · Payment confirmed', 'Your Surf Card is active']);
  assert.match(sent.find(mail => mail.subject.includes('Payment')).text, /5\.00 USDT/);
});

test('one recovered in-review payment, never a new activation or an extra payment email', async t => {
  const { order, relay, deliver, sent, events } = fixture(t);
  Object.assign(order, { issuerState: 'issuer_review', issuerAttempts: 3, issuerReviewReason: 'issuer_confirmation_unavailable' });
  await relay();
  assert.equal(order.businessNoticeId, undefined);
  events.push({ reference: order.reference, eventKind: 'business_received' });
  await Promise.all([relay(), relay()]);
  await deliver();
  await relay();
  await deliver();
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Payment confirmed/);
  assert.doesNotMatch(sent[0].text, /card is active/i);
  assert.equal(order.businessNotifyAt, null);
});

test('Business top-up receipt uses actual customer amounts only after confirmed credit', async t => {
  const { order, apply, relay, deliver, sent } = fixture(t);
  Object.assign(order, {
    checkoutKind: 'izipay_topup', sweepState: 'confirmed', treasuryTxId: '2'.repeat(64), treasuryTransferIndex: 1,
    totalCents: 1234, topupGrossCents: 1368, surfSubsidyCents: 134, receivedUnits: '12340000', topupCreditCents: 1191,
  });
  await apply('collected');
  await apply('topup_pending', { issuerState: 'issuer_pending' });
  await relay();
  assert.equal(order.businessNoticeId, undefined);
  assert.equal(order.activationNoticeId, undefined);
  await apply('topup_credited', { issuerState: 'funded', topupReceiptId: 'fixture', topupObservedCents: 1191 });
  await relay();
  await deliver();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].route, 'funding');
  for (const part of ['12.34 USDT', '$0.43', '$11.91', order.reference]) {
    assert.ok(sent[0].text.includes(part) && sent[0].html.includes(part));
  }
  assert.doesNotMatch(sent[0].text, /13\.68|simulated|card is active/i);
});

test('unverified payment, different owner and changed destination never receive a receipt', async t => {
  const { order, account, apply, relay, deliver, sent, outbox } = fixture(t);
  await apply('business_received');
  order.amlStatus = 'pending';
  await relay();
  assert.equal(outbox.length, 0);
  order.amlStatus = 'clear';
  order.customerRef = 'surf-account-9';
  order.businessNotifyAt = new Date(0);
  await relay();
  assert.equal(outbox.length, 0);
  order.customerRef = 'surf-account-8';
  order.businessNotifyAt = new Date(0);
  await relay();
  account.email = 'changed@example.test';
  await deliver();
  assert.equal(outbox[0].state, 'review');
  assert.equal(sent.length, 0);
});

test('rejected mail retries, uncertain delivery goes to review without a duplicate', async t => {
  const { apply, relay, deliver, sent, outbox } = fixture(t);
  await apply('business_received');
  await relay();
  const send = transport.sendLifecycleMail.mock;
  send.mockImplementationOnce(async () => { throw new Error('rejected'); });
  await deliver();
  assert.equal(outbox[0].state, 'pending');
  assert.equal(outbox[0].attempts, 1);
  outbox[0].retryAt = new Date(0);
  send.mockImplementationOnce(async () => { throw new transport.UnknownDelivery(); });
  await deliver();
  await deliver();
  assert.equal(outbox[0].state, 'review');
  assert.equal(send.callCount(), 2);
  assert.equal(sent.length, 0);
});
