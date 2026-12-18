const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fixtures, sample } = require('./fixtures.cjs');
const { candidate } = require('../../dist/tests/issuer-kit/candidate');
const {
  adapterFor,
  providerForProduct,
} = require('../../dist/src/finance/issuers/registry');

function offline(t, routes = {}) {
  // Keep credentials and stubs local to this test, even on a configured host.
  const env = process.env;
  process.env = {
    SURF_PROVIDER_TOKEN: 'fake',
    IZIPAY_LIVE_KEY: 'izpk_live_fake',
  };
  t.after(() => {
    process.env = env;
  });
  const seen = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    seen.push(url);
    assert.equal(options.method, 'GET');
    assert.equal(options.body, undefined);
    assert.equal(options.redirect, 'error');
    assert.ok(Object.hasOwn(routes, url));
    return Response.json(routes[url]);
  });
  t.after(() => assert.deepEqual(seen, Object.keys(routes)));
}

for (const fixture of fixtures) {
  test(
    fixture.id + ' projects the shared read-only reporting scenario',
    async (t) => {
      offline(t, fixture.routes);
      const adapter = fixture.create();
      assert.equal(adapter.id, fixture.id);
      assert.equal(adapter.mode, fixture.mode);
      assert.equal(adapter.submitTest, undefined);
      assert.equal(adapter.transactionsScope, fixture.scope);
      assert.deepEqual(await adapter.balance(), {
        balance: 123.45,
        currency: 'USD',
        ...fixture.totals,
      });
      assert.deepEqual(await adapter.cards(), [
        {
          id: 'card_A',
          network: 'mastercard',
          last4: '0042',
          status: 'frozen',
          balance: 7.01,
        },
      ]);
      const scoped = fixture.scope === 'card';
      if (scoped) {
        await assert.rejects(() => adapter.transactions());
        await assert.rejects(() => adapter.transactions('../card_A'));
      }
      assert.deepEqual(
        await adapter.transactions(scoped ? 'card_A' : undefined),
        [
          {
            id: 'tx_1',
            merchant: 'Cafe',
            type: 'purchase',
            currency: 'USD',
            date: '2026-03-04T05:06:07Z',
            amount: -1.09,
            ...fixture.transaction,
          },
        ],
      );
    },
  );
}

test('candidate stays out of routing and cannot reveal credentials', async (t) => {
  offline(t);
  process.env.SURF_FLEX_ISSUER = process.env.SURF_BUSINESS_ISSUER = 'candidate';
  for (const product of ['virtual-card', 'apple-google-pay'])
    assert.throws(() => providerForProduct(product), /Unknown card provider/);
  for (const mode of ['sandbox', 'live'])
    assert.throws(() => adapterFor('candidate', mode), /Unknown card provider/);
  const adapter = candidate(sample());
  assert.equal(adapter.bins, undefined);
  await assert.rejects(() => adapter.inspect({ id: 'card_A' }), /unavailable/);
});

test('candidate rejects mismatched cards, malformed amounts and incomplete responses', async (t) => {
  offline(t);
  const data = sample();
  const adapter = candidate(data);
  const invalid = /^(?:Error: )?Invalid issuer response$/;
  await assert.rejects(() => adapter.transactions('card_B'), invalid);
  for (const signed_minor of [0.1, '109', null, Number.MAX_SAFE_INTEGER + 1]) {
    data.activity.entries[0].signed_minor = signed_minor;
    await assert.rejects(() => adapter.transactions('card_A'), invalid);
  }
  data.activity.entries[0].signed_minor = 109;
  assert.equal((await adapter.transactions('card_A'))[0].amount, 1.09);
  data.activity.entries[0].at = '2026-02-31T00:00:00Z';
  await assert.rejects(() => adapter.transactions('card_A'), invalid);
  data.account.currency = 'EUR';
  await assert.rejects(() => adapter.balance(), invalid);
  data.account = { error: 'private-provider-message' };
  await assert.rejects(() => adapter.balance(), invalid);
  for (const bad of [
    { suffix: '12345' },
    { state: 'unknown' },
    { scheme: '' },
  ]) {
    data.cards = [{ ...sample().cards[0], ...bad }];
    await assert.rejects(() => adapter.cards(), invalid);
  }
});
