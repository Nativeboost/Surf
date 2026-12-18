const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  issuerCatalog,
  issuerReport,
} = require('../dist/src/finance/issuers/reports');
const {
  adapterFor,
  registeredIssuers,
  sandboxWebhook,
} = require('../dist/src/finance/issuers/registry');

function fixture(t, vars = {}) {
  const previous = process.env;
  process.env = {
    SURF_PROVIDER_MODE: 'live',
    SURF_PROVIDER_TOKEN: 'fake-private',
    IZIPAY_LIVE_KEY: 'izpk_live_fake-private',
    IZIPAY_SANDBOX_KEY: 'izpk_test_fake-private',
    IZIPAY_SANDBOX_WEBHOOK_SECRET: 'fake-private',
    ...vars,
  };
  t.after(() => {
    process.env = previous;
  });
  return t.mock.method(global, 'fetch', () => {
    throw Error('Unexpected outbound request');
  });
}
const find = (id) => issuerCatalog().issuers.find((item) => item.id === id);

test('v1 exposes the registered issuer capabilities without credentials or network access', async (t) => {
  const request = fixture(t, { SURF_BUSINESS_ISSUER: 'izipay' });
  const catalog = issuerCatalog();
  assert.equal(catalog.apiVersion, 'v1');
  assert.deepEqual(
    catalog.issuers.map((i) => i.id),
    registeredIssuers,
  );
  assert.deepEqual(catalog.routes, {
    'virtual-card': 'usdtcryptocard',
    'apple-google-pay': 'izipay',
  });
  assert.equal(catalog.defaultIssuer, 'usdtcryptocard');
  assert.doesNotMatch(
    JSON.stringify(catalog),
    /fake-private|SIGNING_SECRET|_TOKEN/,
  );
  assert.equal(find('usdtcryptocard').reporting, 'configured');
  assert.equal(find('izipay').reporting, 'disabled');
  assert.equal(find('usdtcryptocard').transactionsScope, 'account');
  assert.equal(find('izipay').transactionsScope, 'card');
  for (const item of catalog.issuers) {
    assert.equal(item.liveWrites, false);
    assert.equal(item.testCommandsEnabled, false);
    assert(item.modes.length);
    for (const scope of ['admin', 'customer']) {
      if (item.modes.includes('live'))
        assert.equal(adapterFor(item.id, 'live', scope).submitTest, undefined);
      else assert.throws(() => adapterFor(item.id, 'live', scope));
    }
  }
  await assert.rejects(issuerReport('izipay', 'balance'), {
    status: 403,
    code: 'disabled',
  });
  assert.equal(request.mock.callCount(), 0);
});

test('additional reporting never selects a writer or webhook recipient', async (t) => {
  const request = fixture(t, {
    SURF_PROVIDER_MODE: 'sandbox',
    SURF_PROVIDER: 'usdtcryptocard',
    SURF_REPORTING_ISSUERS: ' izipay ',
    SURF_ISSUER_SANDBOX_COMMANDS: 'true',
  });
  assert.equal(find('usdtcryptocard').reporting, 'unsupported_mode');
  assert.equal(find('izipay').reporting, 'configured');
  assert.equal(find('izipay').testCommandsEnabled, false);
  assert.equal(sandboxWebhook('izipay'), null);
  assert.equal(sandboxWebhook('__proto__'), null);
  process.env.SURF_PROVIDER = 'izipay';
  assert.equal(find('izipay').testCommandsEnabled, true);
  assert.equal(sandboxWebhook('izipay').namespace, 'izipay-sandbox');
  assert.equal(
    adapterFor('izipay', 'sandbox', 'customer').submitTest,
    undefined,
  );
  process.env.IZIPAY_SANDBOX_KEY = 'izpk_live_wrong';
  assert.equal(find('izipay').testCommandsEnabled, false);
  await assert.rejects(issuerReport('izipay', 'balance'), {
    status: 503,
    code: 'missing_credentials',
  });
  process.env.SURF_PROVIDER_MODE = 'demo';
  assert.equal(sandboxWebhook('izipay'), null);
  await assert.rejects(issuerReport('izipay', 'cards'), {
    status: 403,
    code: 'demo',
  });
  assert.equal(request.mock.callCount(), 0);
});

test('v1 fails closed on unknown routes, configuration and issuer overrides', async (t) => {
  const request = fixture(t, { SURF_REPORTING_ISSUERS: 'izipay' });
  for (const bad of [
    '__proto__',
    'constructor',
    'toString',
    'other',
    'https://example.test',
  ]) {
    await assert.rejects(issuerReport(bad, 'cards'), {
      status: 404,
      code: 'unknown_issuer',
    });
    await assert.rejects(issuerReport('izipay', bad), {
      status: 404,
      code: 'unknown_report',
    });
  }
  for (const cardId of [
    undefined,
    null,
    '',
    'a/b',
    'a'.repeat(97),
    ['x', 'y'],
  ]) {
    await assert.rejects(issuerReport('izipay', 'transactions', { cardId }), {
      status: 400,
      code: 'invalid_card_id',
    });
  }
  await assert.rejects(
    issuerReport('usdtcryptocard', 'transactions', { cardId: 'one' }),
    { status: 400, code: 'unexpected_parameter' },
  );
  await assert.rejects(issuerReport('izipay', 'balance', { mode: 'sandbox' }), {
    status: 400,
    code: 'unexpected_parameter',
  });
  await assert.rejects(issuerReport('usdtcryptocard', 'terms'), {
    status: 422,
    code: 'unsupported_report',
  });
  process.env.SURF_REPORTING_ISSUERS = 'izipay,constructor';
  await assert.rejects(issuerReport('izipay', 'cards'), {
    status: 503,
    code: 'invalid_configuration',
  });
  assert.equal(request.mock.callCount(), 0);
});

test('v1 keeps transaction scope, host, credential and projections isolated', async (t) => {
  const request = fixture(t, { SURF_REPORTING_ISSUERS: 'izipay' });
  const row = {
    id: 'tx1',
    currency: 'USD',
    amount: 2.1,
    type: 'refund',
    private: 'redacted',
  };
  request.mock.mockImplementation(async (url, options) => {
    assert.equal(options.method, 'GET');
    if (
      url ===
      'https://izipay.me/api/v1/cards/card_123/transactions?limit=5&offset=0'
    ) {
      assert.equal(
        options.headers.Authorization,
        'Bearer izpk_live_fake-private',
      );
      return Response.json({
        success: true,
        data: {
          card_id: 'card_123',
          transactions: [
            {
              ...row,
              merchant: 'Shop',
              date: '2026-05-03 10:00:00',
              status: 'approved',
            },
          ],
        },
      });
    }
    assert.equal(
      url,
      'https://usdtcryptocard.com/api/v1/transactions?page=1&per_page=5',
    );
    assert.equal(options.headers.Authorization, 'Bearer fake-private');
    return Response.json({
      data: [
        {
          ...row,
          merchant: { name: 'Shop' },
          created_at: '2026-05-03T10:00:00Z',
        },
      ],
    });
  });
  const card = await issuerReport('izipay', 'transactions', {
    cardId: 'card_123',
  });
  const account = await issuerReport('usdtcryptocard', 'transactions');
  assert.deepEqual(card.data, [{ ...account.data[0], status: 'approved' }]);
  assert.doesNotMatch(JSON.stringify([card, account]), /redacted/);
  request.mock.mockImplementation(async () =>
    Response.json({
      success: true,
      data: { card_id: 'different', transactions: [] },
    }),
  );
  await assert.rejects(
    issuerReport('izipay', 'transactions', { cardId: 'card_123' }),
    { status: 502, code: 'issuer_unavailable' },
  );
  assert.equal(request.mock.callCount(), 3);
});

test('v1 terms distinguish cents, percentages, unknown values and no daily cap', async (t) => {
  const request = fixture(t, {
    SURF_PROVIDER: 'izipay',
    SURF_PROVIDER_MODE: 'sandbox',
  });
  const pricing = {
    visa_issue_usd: 4.25,
    visa_topup_commission_pct: 2.5,
    mastercard_issue_usd: 0,
    mastercard_topup_commission_pct: 0,
  };
  const limits = {
    rate_limit_per_min: 60,
    max_cards_per_day: 0,
    cards_used_today: 3,
  };
  request.mock.mockImplementation(async (url, options) => {
    assert.equal(url, 'https://izipay.me/api/v1/balance');
    assert.equal(
      options.headers.Authorization,
      'Bearer izpk_test_fake-private',
    );
    return Response.json({
      success: true,
      data: { sandbox: true, pricing, limits, company_name: 'redacted' },
    });
  });
  const terms = () => issuerReport('izipay', 'terms');
  assert.deepEqual(await terms(), {
    apiVersion: 'v1',
    issuer: 'izipay',
    mode: 'sandbox',
    report: 'terms',
    data: {
      currency: 'USD',
      products: [
        { product: 'virtual-card', issueCents: 425, topUpPercent: 2.5 },
        { product: 'apple-google-pay', issueCents: 0, topUpPercent: 0 },
      ],
      requestsPerMinute: 60,
      cardsPerDay: 0,
      issuedToday: 3,
    },
  });
  delete pricing.visa_issue_usd;
  pricing.visa_topup_commission_pct = null;
  delete limits.max_cards_per_day;
  const next = (await terms()).data;
  assert.deepEqual(next.products[0], {
    product: 'virtual-card',
    issueCents: null,
    topUpPercent: null,
  });
  assert.equal(next.cardsPerDay, null);
  for (const [obj, key, value] of [
    [pricing, 'visa_issue_usd', 1.234],
    [pricing, 'visa_topup_commission_pct', 101],
    [limits, 'cards_used_today', -1],
  ]) {
    const saved = obj[key];
    obj[key] = value;
    await assert.rejects(terms(), { status: 502, code: 'issuer_unavailable' });
    obj[key] = saved;
  }
});
