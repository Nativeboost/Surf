// Executed only on the disposable checkout server. All issuer HTTP is stubbed.
const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
module.exports = async ({ app, base, original, post, headers, editor }) => {
  const admin = '/surf-finance/issuer-webhooks';
  const endpoint = '/api/issuer-webhooks/izipay/gateway';
  const liveEndpoint = '/api/issuer-webhooks/izipay/live';
  const report = '/surf-finance/v1/issuers/izipay/gatewayBalance';
  const read = (path) => original(base + path, { headers });
  const uid = 'api::webhook-event.webhook-event';
  const events = app.db.query(uid);
  const secret = randomBytes(24).toString('hex');
  const liveSecret = randomBytes(24).toString('hex');
  const setting = {
    SURF_PROVIDER_MODE: 'live',
    SURF_PROVIDER: 'izipay',
    SURF_IZIPAY_GATEWAY_REPORT: 'false',
    IZIPAY_LIVE_KEY: 'izpk_live_fixture',
    SURF_IZIPAY_GATEWAY_INBOX: 'false',
    IZIPAY_GATEWAY_WEBHOOK_SECRET: secret,
    IZIPAY_SANDBOX_WEBHOOK_SECRET: 'sandbox-only',
    SURF_IZIPAY_LIVE_CARD_INBOX: 'false',
    IZIPAY_LIVE_CARD_WEBHOOK_SECRET: liveSecret,
  };
  const saved = Object.fromEntries(
    Object.keys(setting).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, setting);
  const prior = global.fetch;
  let calls = 0;
  global.fetch = async (url, init) => {
    calls++;
    assert.equal(url, 'https://izipay.me/api/v1/gateway/balance');
    assert.equal(init.method, 'GET');
    assert.equal(init.headers.Authorization, 'Bearer izpk_live_fixture');
    assert.equal(init.redirect, 'error');
    return Response.json({
      success: true,
      data: {
        balance_usd: calls === 1 ? 1240.55 : 1.123,
        gateway_fee_pct: 1,
        lifetime: {
          total_received_usd: 8600,
          total_fees_usd: 86,
          total_paid_out_usd: 7273.45,
        },
        extra: 'sensitive',
      },
    });
  };
  const payment = {
    type: 'payment.confirmed',
    id: 'evt_paid',
    created: Math.floor(Date.now() / 1000),
    data: {
      payment_id: 'pay_123',
      order_id: 'sensitive',
      otp: 'sensitive',
      amount_paid: 100,
      customer_id: 'sensitive@example.test',
      last4: '4111111111111111',
    },
  };
  const deliver = (
    event,
    {
      key = secret,
      extra = {},
      raw = JSON.stringify(event, null, 2),
      signed = raw,
      path = endpoint,
    } = {},
  ) =>
    original(base + path, {
      method: 'POST',
      body: raw,
      headers: {
        'content-type': 'application/json',
        'X-Izipay-Event': event.type,
        'X-Izipay-Timestamp': String(event.created),
        'X-Izipay-Signature': createHmac('sha256', key)
          .update(signed)
          .digest('hex'),
        ...extra,
      },
    });
  try {
    assert.equal((await original(base + admin)).status, 401);
    assert.equal(
      (await original(base + admin, { headers: editor })).status,
      403,
    );
    assert.equal((await post(admin + '/simulate', {}, editor)).status, 403);
    assert.equal(
      (await post(admin + '/simulate', { type: 'card.otp' }, headers)).status,
      400,
    );
    assert.equal(
      (
        await post(
          admin + '/simulate',
          { type: 'payment.confirmed', url: 'forbidden' },
          headers,
        )
      ).status,
      400,
    );
    assert.equal((await deliver(payment)).status, 404);
    const issued = {
      id: 'evt_card_test_receipt',
      type: 'card.issued',
      created: payment.created,
      data: {
        card_id: 'card_fixture',
        cardholder_email: 'private@example.test',
        cvv: 'private',
        last4: '1234',
      },
    };
    const deliverLive = (event, key = liveSecret) =>
      deliver(event, { key, path: liveEndpoint });
    assert.equal((await deliverLive(issued)).status, 404);
    process.env.SURF_IZIPAY_LIVE_CARD_INBOX = 'true';
    process.env.SURF_PROVIDER_MODE = 'sandbox';
    assert.equal((await deliverLive(issued)).status, 404);
    process.env.SURF_PROVIDER_MODE = 'live';
    process.env.IZIPAY_LIVE_CARD_WEBHOOK_SECRET = 'sandbox-only';
    assert.equal((await deliverLive(issued, 'sandbox-only')).status, 404);
    process.env.IZIPAY_LIVE_CARD_WEBHOOK_SECRET = liveSecret;
    assert.equal((await deliverLive(issued, secret)).status, 401);
    assert.equal(
      (await deliverLive({ ...issued, data: { ...issued.data, sandbox: true } })).status,
      401,
    );
    assert.equal(
      (await deliverLive({ ...issued, data: { card_id: 'card_test_fixture' } })).status,
      401,
    );
    assert.equal((await deliverLive({ ...issued, type: 'card.otp' })).status, 204);
    assert.equal((await deliverLive(issued)).status, 204);
    assert.equal((await deliverLive(issued)).status, 204);
    assert.equal(
      (await deliverLive({ ...issued, data: { ...issued.data, last4: '2345' } })).status,
      409,
    );
    for (const [id, type, data] of [
      ['evt_topup_live', 'topup.completed', { topup_id: 'BAL_fixture', amount_usd: 10 }],
      ['evt_tx_live', 'card.transaction', { transaction_id: 'tx_fixture', currency: 'USD', amount: 1 }],
    ]) {
      assert.equal(
        (await deliverLive({
          ...issued,
          id,
          type,
          data: { ...data, card_id: issued.data.card_id },
        })).status,
        204,
      );
    }
    const liveOverview = (await (await read(admin)).json()).live;
    assert.equal(liveOverview.enabled, true);
    assert.deepEqual(
      liveOverview.rows.map(row => row.type).sort(),
      ['card.issued', 'card.transaction', 'topup.completed'],
    );
    const liveRows = await events.findMany({ where: { provider: 'izipay-live-card' } });
    assert(!JSON.stringify(liveRows.map(row => row.issuerNotice)).includes('private'));
    assert.equal((await read(report)).status, 422);
    const simulation = await post(
      admin + '/simulate',
      { type: 'payment.confirmed' },
      headers,
    );
    assert.equal(simulation.status, 200);
    const example = await simulation.json();
    assert.equal(example.example.balanceCents, 124055);
    assert.equal(example.overview.local.rows.length, 1);
    const sample = example.overview.local.rows[0];
    assert.deepEqual(
      [sample.customer, sample.last4, sample.issuer, sample.amount,
        sample.currency, sample.fee, sample.feeCurrency],
      ['cus_1048', '0482', 'Izipay', '250.00', 'USDT', '2.50', 'USD'],
    );
    assert.equal(example.overview.gateway.enabled, false);
    assert.equal(example.overview.gateway.rows.length, 0);
    assert.equal(example.overview.canReadBalance, false);
    process.env.SURF_IZIPAY_GATEWAY_INBOX = 'true';
    delete process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET;
    assert.equal((await deliver(payment)).status, 404);
    process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET = 'sandbox-only';
    assert.equal((await deliver(payment)).status, 404);
    process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET = secret;
    assert.equal((await original(base + endpoint)).status, 405);
    assert.equal(
      (await post('/api/issuer-webhooks/other/gateway', {})).status,
      404,
    );
    assert.equal(
      (await deliver(payment, { raw: 'x'.repeat(65537) })).status,
      413,
    );
    for (const opts of [
      { key: 'sandbox-only' },
      { extra: { 'X-Izipay-Timestamp': '42' } },
      { extra: { 'X-Izipay-Event': 'payout.completed' } },
      { signed: JSON.stringify(payment) },
    ])
      assert.equal((await deliver(payment, opts)).status, 401);
    for (const e of [
      { created: payment.created - 20000 },
      { created: payment.created + 400 },
      { data: { sandbox: true, payment_id: 'pay_123' } },
      { data: {} },
    ])
      assert.equal((await deliver({ ...payment, ...e })).status, 401);
    assert.equal((await deliver({ ...payment, type: 'card.otp' })).status, 204);
    const results = await Promise.all([deliver(payment), deliver(payment)]);
    assert.deepEqual(
      results.map((r) => r.status),
      [204, 204],
    );
    assert.equal(
      (await deliver({ ...payment, data: { payment_id: 'pay_other' } })).status,
      409,
    );
    for (const status of ['pending', 'completed', 'failed']) {
      assert.equal(
        (
          await deliver({
            ...payment,
            id: 'evt_' + status,
            type: 'payout.' + status,
            data: {
              payout_id: 'payout_123',
              amount_usd: 93.25,
              fee_usd: 0,
              to_address: 'sensitive',
              tx_hash: 'sensitive',
            },
          })
        ).status,
        204,
      );
    }
    const rows = await events.findMany({
      where: { provider: 'izipay-gateway' },
    });
    assert.equal(rows.length, 4);
    // Strapi generates random document IDs that can contain the substring "otp".
    const evidence = rows.map(({ documentId, ...fields }) => fields);
    assert.doesNotMatch(JSON.stringify(evidence), /sensitive|otp/);
    const first = rows.find((r) => r.providerEventId === 'evt_paid');
    assert.deepEqual(first.issuerNotice, {
      kind: 'payment',
      reference: 'pay_123',
      created: payment.created,
    });
    await assert.rejects(
      app.documents(uid).delete({ documentId: first.documentId }),
      /read-only/,
    );
    await assert.rejects(
      app
        .documents(uid)
        .create({
          data: {
            provider: 'izipay-gateway',
            issuerEventKey: 'x',
            payloadHash: 'x',
          },
        }),
      /read-only/,
    );
    const overview = await (await read(admin)).json();
    assert.equal(overview.gateway.rows.length, 4);
    const paid = overview.gateway.rows.find(r => r.id === 'evt_paid');
    assert.equal(paid.customer, null);
    assert.equal(paid.last4, null);
    assert.equal(paid.amount, null); // no matching currency
    assert.equal(paid.fee, null);
    const payout = overview.gateway.rows.find(r => r.type === 'payout.failed');
    assert.equal(payout.amount, '93.25');
    assert.equal(payout.fee, '0');
    assert.equal(payout.currency, 'USD');
    assert.equal(overview.gateway.enabled, true);
    assert.doesNotMatch(
      JSON.stringify(overview),
      /pay_123|payloadHash|sensitive|izpk_live_fixture/,
    );
    assert(!JSON.stringify(overview).includes(secret));
    assert.equal(calls, 0);
    process.env.SURF_IZIPAY_GATEWAY_REPORT = 'true';
    assert.equal((await (await read(admin)).json()).canReadBalance, true);
    assert.equal((await read(report + '?issuer=other')).status, 400);
    assert.equal(calls, 0);
    const snapshot = await (await read(report)).json();
    assert.deepEqual(snapshot.data, {
      currency: 'USD',
      balanceCents: 124055,
      feePercent: 1,
      receivedCents: 860000,
      feesCents: 8600,
      paidOutCents: 727345,
    });
    assert.equal((await read(report)).status, 502);
    assert.equal(calls, 2);
    console.log(
      'PASS: private issuer inbox, local replay, signed gateway events and isolated read-only gateway report',
    );
  } finally {
    global.fetch = prior;
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
};
