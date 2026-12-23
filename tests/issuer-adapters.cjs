const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHmac } = require('node:crypto');
const { readProvider } = require('../dist/src/finance/provider');
const {
  providerForProduct,
  adapterFor,
  cardRoute,
  storedCardId,
} = require('../dist/src/finance/issuers/registry');
const base = 'https://izipay.me/api/v1/';
const ok = (data) => Response.json({ success: true, data });
const binding = {
  id: 'card_A',
  network: 'mastercard',
  last4: '0042',
  reference: 'surf_1',
  bin: '900001',
};
function config(t, extra = {}) {
  const env = {
    SURF_PROVIDER: 'izipay',
    SURF_PROVIDER_MODE: 'sandbox',
    IZIPAY_SANDBOX_KEY: 'izpk_test_example',
    IZIPAY_SANDBOX_SIGNING_SECRET: 'test-only',
    ...extra,
  };
  for (const [k, v] of Object.entries(env)) {
    const last = process.env[k];
    t.after(() => {
      if (last === undefined) delete process.env[k];
      else process.env[k] = last;
    });
    process.env[k] = v;
  }
}

test('product routes and legacy card IDs remain isolated across provider changes', (t) => {
  config(t, {
    SURF_FLEX_ISSUER: 'izipay',
    SURF_BUSINESS_ISSUER: 'usdtcryptocard',
  });
  assert.equal(providerForProduct('virtual-card'), 'izipay');
  assert.equal(providerForProduct('apple-google-pay'), 'usdtcryptocard');
  assert.throws(() => providerForProduct('physical-crypto-card'));
  assert.deepEqual(cardRoute({ issuerCardId: 'card_A' }), {
    provider: 'usdtcryptocard',
    id: 'card_A',
  });
  const stored = storedCardId('izipay', 'card_A');
  assert.notEqual(stored, storedCardId('usdtcryptocard', 'card_A'));
  process.env.SURF_FLEX_ISSUER = 'usdtcryptocard';
  assert.equal(
    cardRoute({ issuerProvider: 'izipay', issuerCardId: stored }).provider,
    'izipay',
  );
  assert.throws(() =>
    cardRoute({ issuerProvider: 'izipay', issuerCardId: 'card_A' }),
  );
  assert.throws(() => cardRoute({ issuerCardId: stored }));
  assert.throws(() => adapterFor('constructor', 'live'));
  assert.throws(() => adapterFor('usdtcryptocard', 'sandbox'));
  assert.equal(adapterFor('izipay', 'live').submitTest, undefined);
});

test('IZIPAY live reporting uses the live credential and refuses a nested sandbox marker', async (t) => {
  config(t, {
    IZIPAY_LIVE_KEY: 'izpk_live_fixture',
    IZIPAY_LIVE_SIGNING_SECRET: 'live-signing-fixture',
  });
  let sandbox = true;
  const request = t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(url, base + 'balance');
    assert.equal(opts.method, 'GET');
    assert.equal(opts.headers.Authorization, 'Bearer izpk_live_fixture');
    assert.equal(opts.headers['User-Agent'], 'SurfCards-IZIPAY/1.0');
    assert.equal(
      opts.headers['X-Signature'],
      createHmac('sha256', 'live-signing-fixture')
        .update([opts.headers['X-Timestamp'], 'GET', '/api/v1/balance', ''].join('\n'))
        .digest('hex'),
    );
    return ok({
      account_balance: { balance_usd: 20.25, sandbox },
      cards_stats: { issued: 0 },
    });
  });
  const adapter = adapterFor('izipay', 'live');
  await assert.rejects(adapter.balance(), /Invalid issuer response/);
  sandbox = false;
  assert.equal((await adapter.balance()).balance, 20.25);
  assert.equal(adapter.submitTest, undefined);
  process.env.IZIPAY_LIVE_KEY = 'izpk_test_wrong_environment';
  await assert.rejects(adapter.balance(), /Missing or mismatched IZIPAY credential/);
  assert.equal(request.mock.callCount(), 2);
});

test('IZIPAY reporting signs the actual query, strips secrets and preserves UTC and signed amounts', async (t) => {
  config(t);
  const request = t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(opts.method, 'GET');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers.Authorization, 'Bearer izpk_test_example');
    const path = url.slice('https://izipay.me'.length);
    assert.equal(
      opts.headers['X-Signature'],
      createHmac('sha256', 'test-only')
        .update([opts.headers['X-Timestamp'], 'GET', path, ''].join('\n'))
        .digest('hex'),
    );
    if (url === base + 'balance')
      return ok({
        account_balance: { balance_usd: 52.11 },
        cards_stats: { issued: 3 },
        sandbox: true,
      });
    if (url === base + 'cards?status=issued&page=1&limit=5')
      return ok({
        cards: [
          {
            card_id: 'card_A',
            last4: '0042',
            issue_status: 'issued',
            brand: 'mastercard',
            card_type: 'visa',
            balance: 0.1,
            is_frozen: true,
            cvv: 'private',
            cardholder_email: 'private',
          },
        ],
      });
    assert.equal(url, base + 'cards/card_A/transactions?limit=5&offset=0');
    return ok({
      card_id: 'card_A',
      transactions: [
        {
          id: 'tx_1',
          date: '2026-12-10 09:00:00',
          amount: -3.15,
          merchant: 'Surf',
          currency: 'USD',
          type: 'purchase',
          status: 'PENDING',
        },
      ],
    });
  });
  assert.equal((await readProvider('cards', true)).source, 'demo');
  assert.equal((await readProvider('bins')).unsupported, true);
  assert.equal((await readProvider('transactions')).selectCard, true);
  await assert.rejects(readProvider('transactions', false, '../balance'));
  assert.equal(request.mock.callCount(), 0);
  assert.deepEqual((await readProvider('balance')).data, {
    currency: 'USD',
    issued: 3,
    balance: 52.11,
    cardBalance: null,
    pending: null,
    active: null,
  });
  const cards = await readProvider('cards');
  assert.equal(cards.source, 'sandbox');
  assert.deepEqual(cards.data, [
    {
      id: 'card_A',
      network: 'mastercard',
      last4: '0042',
      status: 'frozen',
      balance: 0.1,
    },
  ]);
  assert.deepEqual((await readProvider('transactions', false, 'card_A')).data, [
    {
      id: 'tx_1',
      date: '2026-12-10T09:00:00Z',
      amount: -3.15,
      merchant: 'Surf',
      currency: 'USD',
      type: 'purchase',
      status: 'PENDING',
    },
  ]);
  assert.equal(request.mock.callCount(), 3);
});
test('no cross-environment or legacy token fallback and no raw upstream errors', async (t) => {
  config(t, {
    IZIPAY_SANDBOX_KEY: 'izpk_live_fixture',
    IZIPAY_LIVE_KEY: 'izpk_test_fixture',
  });
  const request = t.mock.method(global, 'fetch', async () =>
    Response.json(
      { success: false, error: { message: 'private' } },
      { status: 409 },
    ),
  );
  await assert.rejects(readProvider('balance'), /credential/);
  process.env.SURF_PROVIDER_MODE = 'live';
  await assert.rejects(readProvider('balance'), /credential/);
  process.env.SURF_PROVIDER = 'unknown';
  await assert.rejects(readProvider('cards'), /Unknown/);
  assert.equal(request.mock.callCount(), 0);
  process.env.SURF_PROVIDER = 'izipay';
  process.env.IZIPAY_LIVE_KEY = 'izpk_live_example';
  await assert.rejects(readProvider('balance'), {
    message: 'Provider returned 409',
  });
  request.mock.mockImplementation(async () => ok({ sandbox: true, cards: [] }));
  await assert.rejects(readProvider('cards'), /Invalid issuer/);
  request.mock.mockImplementation(async () =>
    ok({ card_id: 'card_B', transactions: [] }),
  );
  await assert.rejects(
    readProvider('transactions', false, 'card_A'),
    /Invalid issuer/,
  );
  request.mock.mockImplementation(async () => {
    throw Error('private');
  });
  await assert.rejects(readProvider('balance'), {
    message: 'Issuer unavailable',
  });
});
test('IZIPAY cardholder reveal checks reference, brand, payment, suffix and state', async (t) => {
  config(t, {
    IZIPAY_CARD_KEY: 'izpk_live_card',
    IZIPAY_LIVE_KEY: 'izpk_live_reporting',
  });
  const card = {
    brand: 'mastercard',
    last4: '0042',
    number: '0000000000000042',
    cvv: '000',
    exp_month: '11',
    exp_year: '2030',
    is_frozen: false,
  };
  let data = {
    card_id: 'card_A',
    client_card_ref: 'surf_1',
    payment_status: 'paid',
    issue_status: 'issued',
    card,
  };
  t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer izpk_live_card');
    assert.equal(url, base + 'cards/card_A');
    return ok(data);
  });
  const service = adapterFor('izipay', 'live', 'customer');
  await assert.rejects(adapterFor('izipay', 'live').inspect(binding));
  const result = await service.inspect(binding);
  assert.equal(result.status, 'active');
  assert.equal((await result.reveal()).expYear, 2030);
  assert.equal(JSON.stringify(result), '{"status":"active"}');
  for (const patch of [
    { last4: '0000' },
    { reference: 'other' },
    { network: 'visa' },
    { id: '../' },
  ])
    await assert.rejects(service.inspect({ ...binding, ...patch }));
  card.is_frozen = true;
  await assert.rejects((await service.inspect(binding)).reveal());
  card.is_frozen = false;
  card.cvv = '';
  await assert.rejects((await service.inspect(binding)).reveal());
  data.payment_status = 'pending';
  await assert.rejects(service.inspect(binding));
});
test('legacy card checks BIN and label before its separate details endpoint', async (t) => {
  config(t, { SURF_ISSUER_PILOT_TOKEN: 'test-pilot' });
  const issuer = adapterFor('usdtcryptocard', 'live', 'customer');
  const req = t.mock.method(global, 'fetch', async (url, opts) => {
    assert.equal(opts.headers.Authorization, 'Bearer test-pilot');
    if (url.endsWith('/cards/card_A'))
      return Response.json({
        ...binding,
        bin_id: '900001',
        label: 'surf_1',
        status: 'active',
      });
    assert.ok(url.endsWith('/cards/card_A/details'));
    return Response.json({
      id: binding.id,
      pan: '0000000000000042',
      cvv: '000',
      exp_month: 12,
      exp_year: 2030,
    });
  });
  await assert.rejects(issuer.inspect({ ...binding, bin: '123456' }));
  await assert.rejects(issuer.inspect({ ...binding, reference: 'other' }));
  const inspected = await issuer.inspect(binding);
  assert.equal(req.mock.callCount(), 3);
  assert.equal((await inspected.reveal()).expMonth, 12);
});
test('test issue, freeze and funding use explicit products, exact raw-body signature and conservative receipts', async (t) => {
  config(t);
  const adapter = adapterFor('izipay', 'sandbox');
  const key = 'a'.repeat(64);
  let product;
  t.mock.method(global, 'fetch', async (url, opts) => {
    const h = opts.headers;
    assert.equal(h['X-Idempotency-Key'], key);
    const path = new URL(url).pathname;
    assert.equal(
      h['X-Signature'],
      createHmac('sha256', 'test-only')
        .update([h['X-Timestamp'], 'POST', path, opts.body].join('\n'))
        .digest('hex'),
    );
    if (path.endsWith('/issue')) {
      assert.equal(JSON.parse(opts.body).card_type, product);
      return ok({ issue_status: 'paid_pending_issue', card_id: 'card_A' });
    }
    if (path.endsWith('/freeze'))
      return ok({ card_id: 'card_A', is_frozen: true });
    if (path.endsWith('/unfreeze'))
      return ok({ card_id: 'card_A', is_frozen: false });
    return ok({
      card_id: 'card_A',
      topup_id: 't1',
      amount_usd: 5,
      amount_on_card: 4.5,
      status: 'unexpected',
    });
  });
  for (const [slug, type] of [
    ['virtual-card', 'mastercard_online'],
    ['apple-google-pay', 'mastercard_applepay'],
  ]) {
    product = type;
    assert.equal(
      (
        await adapter.submitTest(
          {
            op: 'issue',
            product: slug,
            reference: 'test',
            email: 'test@example.test',
          },
          key,
        )
      ).state,
      'pending',
    );
  }
  for (const op of ['freeze', 'unfreeze'])
    assert.equal(
      (await adapter.submitTest({ op, cardId: 'card_A' }, key)).state,
      op === 'freeze' ? 'frozen' : 'active',
    );
  assert.equal(
    (
      await adapter.submitTest(
        { op: 'fund', cardId: 'card_A', grossCents: 500 },
        key,
      )
    ).state,
    'review',
  );
  await assert.rejects(
    adapter.submitTest({ op: 'fund', cardId: 'card_A', grossCents: 501 }, key),
  );
  await assert.rejects(
    adapter.submitTest({ op: 'fund', cardId: 'card_A', grossCents: 499 }, key),
  );
});
