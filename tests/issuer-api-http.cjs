// Only used by customer-checkout on its disposable in-process Strapi server.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

module.exports = async ({ app, base, original, post }) => {
  const root = base + '/surf-finance/v1/issuers';
  assert.equal((await original(root)).status, 401);
  const response = await original(base + '/admin/register-admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: 'issuer-api@example.test',
      password: randomBytes(24).toString('hex') + 'Aa1!',
      firstname: 'CI',
      lastname: 'Finance',
    }),
  });
  assert.equal(response.status, 200);
  const {
    data: { token },
  } = await response.json();
  const headers = { authorization: 'Bearer ' + token };
  const editorRole = await app.db.query('admin::role').findOne({
    where: { code: 'strapi-editor' },
  });
  const credentials = {
    email: 'editor@example.test',
    password: randomBytes(24).toString('hex') + 'Aa1!',
  };
  await app.admin.services.user.create({
    ...credentials,
    firstname: 'CI',
    lastname: 'Editor',
    isActive: true,
    roles: [editorRole.id],
  });
  const login = await post('/admin/login', credentials);
  assert.equal(login.status, 200);
  const editor = { authorization: 'Bearer ' + (await login.json()).data.token };
  const coverage = '/surf-finance/scorechain-coverage';
  assert.equal((await post(coverage, {})).status, 401);
  assert.equal((await post(coverage, {}, editor)).status, 403);
  const check = await post(coverage, {}, headers);
  assert.equal(check.status, 200);
  assert.match(check.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await check.json(), {policy:{state:'off',minimum:null},coverage:'missing_key'});
  await require('./issuer-webhooks.cjs')({ app, base, original, post, headers, editor });
  const plans = '/surf-finance/issuer-plans';
  assert.equal((await original(base + plans, { headers: editor })).status, 403);
  assert.equal((await post(plans, {}, editor)).status, 403);
  assert.equal((await original(base + '/api/issuer-plans')).status, 404);
  async function get(path, expected = 200) {
    const result = await original(root + path, { headers });
    assert.equal(result.status, expected, path);
    assert.match(result.headers.get('cache-control'), /no-store/);
    const packet = await result.json();
    assert.equal(packet.apiVersion, 'v1');
    assert.doesNotMatch(JSON.stringify(packet), /fake-private|do-not-expose/);
    return packet;
  }
  const previous = global.fetch;
  const config = {
    SURF_PROVIDER_MODE: 'live',
    SURF_PROVIDER: 'usdtcryptocard',
    SURF_REPORTING_ISSUERS: 'izipay',
    SURF_PROVIDER_TOKEN: 'fake-private',
    IZIPAY_LIVE_KEY: 'izpk_live_fake-private',
  };
  const before = Object.fromEntries(
    Object.keys(config).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, config);
  let calls = 0;
  try {
    global.fetch = async (url, init) => {
      calls++;
      assert.equal(init.method, 'GET');
      if (url === 'https://usdtcryptocard.com/api/v1/wallet/balance') {
        assert.equal(init.headers.Authorization, 'Bearer fake-private');
        return Response.json({
          currency: 'USD',
          balance: 123,
          pending_deposits: 1,
          cards_active: 2,
          cards_total_balance: 4,
          private: 'do-not-expose',
        });
      }
      assert.equal(init.headers.Authorization, 'Bearer izpk_live_fake-private');
      if (url === 'https://izipay.me/api/v1/balance') {
        return Response.json({
          success: true,
          data: {
            account_balance: { balance_usd: 456 },
            cards_stats: { issued: 3 },
            company_name: 'do-not-expose',
          },
        });
      }
      return new Response('do-not-expose', { status: 503 });
    };
    const plan = await original(base + plans, { headers });
    assert.equal(plan.status, 200);
    assert.deepEqual((await plan.json()).plan.profiles, []);
    const catalog = await get('');
    assert.equal(catalog.defaultIssuer, 'usdtcryptocard');
    assert.ok(catalog.issuers.every((i) => i.liveWrites === false));
    assert.equal(
      (await get('/izipay/transactions', 400)).error.code,
      'invalid_card_id',
    );
    assert.equal(
      (await get('/izipay/bins', 422)).error.code,
      'unsupported_report',
    );
    assert.equal(
      (await get('/izipay/cards?mode=sandbox', 400)).error.code,
      'unexpected_parameter',
    );
    assert.equal(
      (await get('/unknown/cards', 404)).error.code,
      'unknown_issuer',
    );
    assert.equal(
      (await get('/izipay/issue', 404)).error.code,
      'unknown_report',
    );
    assert.equal(
      (await post('/api/issuer-webhooks/other/sandbox', {})).status,
      404,
    );
    assert.equal(calls, 0);
    assert.equal((await get('/usdtcryptocard/balance')).data.balance, 123);
    assert.equal((await get('/izipay/balance')).data.balance, 456);
    assert.equal(
      (await get('/izipay/cards', 502)).error.code,
      'issuer_unavailable',
    );
    delete process.env.SURF_REPORTING_ISSUERS;
    assert.equal((await get('/izipay/balance', 403)).error.code, 'disabled');
    assert.equal(calls, 3);
    console.log(
      'PASS: isolated issuer reports over Strapi HTTP, denied overrides and redacted upstream failures',
    );
  } finally {
    global.fetch = previous;
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};
