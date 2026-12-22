const assert = require('node:assert/strict');
const { submitSandbox } = require('../dist/src/finance/issuers/sandbox');
const { randomBytes, createHmac } = require('node:crypto');
const id = () => randomBytes(16).toString('hex');

module.exports = async (app, post) => {
  const previous = global.fetch;
  const config = {
    IZIPAY_SANDBOX_WEBHOOK_SECRET: 'fake-test-hook',
    SURF_PROVIDER_MODE: 'sandbox',
    SURF_PROVIDER: 'izipay',
    SURF_ISSUER_SANDBOX_COMMANDS: 'true',
    IZIPAY_SANDBOX_KEY: 'izpk_test_fixture',
  };
  const before = Object.fromEntries(
    Object.keys(config).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, config);
  const url = 'https://izipay.me/api/v1/';
  const fund = {
    op: 'fund',
    operationId: id(),
    cardId: 'card_test_1',
    grossCents: 10000,
  };
  const ok = (data) =>
    Response.json({ success: true, data: { ...data, sandbox: true } });
  const topup = {
    topup_id: 'BAL_one',
    card_id: fund.cardId,
    amount_usd: 100,
    amount_on_card: 96.75,
  };
  let requests = 0;
  try {
    global.fetch = async (path, options) => {
      requests++;
      assert.equal(path, url + 'cards/card_test_1/topup');
      assert.deepEqual(JSON.parse(options.body), {
        amount: 100,
        pay_currency: 'balance',
        network: 'trc20',
      });
      assert.match(options.headers['X-Idempotency-Key'], /^[0-9a-f]{64}$/);
      return ok({ ...topup, status: 'pending' });
    };
    assert.equal(
      (await post('/surf-finance/issuer/sandbox', fund)).status,
      401,
    );
    assert.equal(requests, 0);
    await assert.rejects(submitSandbox(app, { ...fund, grossCents: 499 }), {
      status: 400,
    });
    const pending = await submitSandbox(app, fund);
    assert.equal(pending.state, 'pending');
    assert.equal(pending.netCents, 9675);
    await assert.rejects(submitSandbox(app, { ...fund, grossCents: 9999 }), {
      status: 409,
    });
    await assert.rejects(submitSandbox(app, { ...fund, operationId: id() }), {
      status: 409,
    });
    assert.equal(requests, 1);
    global.fetch = async (path, opts) => {
      requests++;
      assert.equal(path, url + 'topups/BAL_one');
      assert.equal(opts.method, 'GET');
      return ok({ ...topup, status: 'credited' });
    };
    const completed = await submitSandbox(app, fund);
    assert.equal(completed.state, 'credited');
    assert.deepEqual(await submitSandbox(app, { ...fund }), completed);
    assert.equal(requests, 2);
    const other = { ...fund, operationId: id() };
    global.fetch = async () => {
      requests++;
      throw Error('timeout');
    };
    await assert.rejects(submitSandbox(app, other), { status: 409 });
    await assert.rejects(submitSandbox(app, other), { status: 409 });
    await assert.rejects(submitSandbox(app, { ...fund, operationId: id() }), {
      status: 409,
    });
    assert.equal(requests, 3);
    const issue = {
      operationId: id(),
      op: 'issue',
      product: 'apple-google-pay',
      email: 'ignored@example.com',
    };
    global.fetch = async (path, options) => {
      requests++;
      assert.equal(path, url + 'cards/issue');
      const body = JSON.parse(options.body);
      assert.equal(body.card_type, 'mastercard_applepay');
      assert.match(body.cardholder_email, /@example\.test$/);
      assert.equal(body.pay_currency, 'balance');
      return ok({
        card_id: 'card_test_2',
        issue_status: 'issued',
        card: { cvv: 'private', number: 'private' },
      });
    };
    const results = await Promise.allSettled([
      submitSandbox(app, issue),
      submitSandbox(app, issue),
    ]);
    assert.ok(results.some((x) => x.status === 'fulfilled'));
    assert.deepEqual(await submitSandbox(app, issue), {
      op: 'issue',
      state: 'issued',
      cardId: 'card_test_2',
    });
    assert.equal(requests, 4);
    const stored = await app.db
      .query('api::issuer-operation.issuer-operation')
      .findMany({});
    assert.equal(stored.length, 3);
    assert.doesNotMatch(JSON.stringify(stored), /private|@example|izpk_|cvv/);
    const event = {
      id: 'evt_' + id(),
      created: Math.floor(Date.now() / 1000),
      type: 'card.transaction',
      data: {
        sandbox: true,
        card_id: 'card_test_1',
        transaction_id: 'tx_1',
        status: 'failed',
        amount: '12.3456',
        currency: 'eur',
        merchant: { name: 'private' },
        otp: 'private',
      },
    };
    const webhook = (body, signed = body) =>
      post('/api/issuer-webhooks/izipay/sandbox', body, {
        'X-Izipay-Timestamp': String(body.created),
        'X-Izipay-Event': body.type,
        'X-Izipay-Signature': createHmac(
          'sha256',
          config.IZIPAY_SANDBOX_WEBHOOK_SECRET,
        )
          .update(JSON.stringify(signed))
          .digest('hex'),
      });
    assert.equal((await webhook(event, {})).status, 401);
    assert.equal(
      (await webhook({ ...event, created: event.created - 20000 })).status,
      401,
    );
    assert.equal(
      (await webhook({ ...event, data: { ...event.data, sandbox: false } }))
        .status,
      401,
    );
    assert.equal((await webhook(event)).status, 204);
    assert.equal((await webhook(event)).status, 204);
    assert.equal(
      (
        await webhook({
          ...event,
          data: { ...event.data, transaction_id: 'tx_2' },
        })
      ).status,
      409,
    );
    assert.equal(
      (await webhook({ ...event, id: 'evt_' + id(), type: 'card.otp' })).status,
      204,
    );
    const notices = await app.db
      .query('api::webhook-event.webhook-event')
      .findMany({ where: { provider: 'izipay-sandbox' } });
    assert.equal(notices.length, 1);
    assert.equal(notices[0].issuerNotice.transactionId, 'tx_1');
    const { journal } = notices[0].issuerNotice;
    assert.equal(journal.status, 'failed');
    assert.equal(journal.amount, '12.3456');
    assert.equal(journal.currency, 'EUR');
    // Strapi generates random document IDs that can contain the substring "otp".
    const evidence = notices.map(({ documentId, ...fields }) => fields);
    assert.doesNotMatch(JSON.stringify(evidence), /private|otp/);
    console.log(
      'PASS: signed IZIPAY sandbox notices, replay protection and redaction',
    );
    for (const type of ['balance.credited', 'card.returned']) {
      const data =
        type === 'card.returned'
          ? { sandbox: true, card_id: 'card_returned' }
          : { sandbox: true };
      assert.equal((await webhook({ ...event, id: 'evt_' + id(), type, data })).status, 204);
    }
    assert.equal(
      await app.db.query('api::webhook-event.webhook-event').count({
        where: { provider: 'izipay-sandbox' },
      }),
      3,
    );
    const completion = {
      ...event,
      id: 'evt_' + id(),
      type: 'topup.completed',
      data: { sandbox: true, card_id: 'card_test_1', amount_usd: 10 },
    };
    assert.equal((await webhook(completion)).status, 204);
    assert.equal((await webhook(completion)).status, 204);
    const topupNotices = await app.db
      .query('api::webhook-event.webhook-event')
      .findMany({ where: { providerEventId: completion.id } });
    assert.equal(topupNotices.length, 1);
    assert.equal(topupNotices[0].issuerNotice.cardId, 'card_test_1');
    assert.equal(topupNotices[0].issuerNotice.transferId, undefined);
    assert.equal(topupNotices[0].signatureVerified, true);
    assert.equal(topupNotices[0].processingStatus, 'received');
    assert.equal(
      (await webhook({ ...completion, type: 'topup.paid' })).status,
      401,
    );
    process.env.SURF_PROVIDER_MODE = 'live';
    assert.equal((await webhook(event)).status, 404);
    await assert.rejects(submitSandbox(app, issue), { status: 403 });
    process.env.SURF_PROVIDER_MODE = 'sandbox';
    delete process.env.SURF_ISSUER_SANDBOX_COMMANDS;
    await assert.rejects(submitSandbox(app, issue), { status: 403 });
    assert.equal(requests, 4);
    console.log(
      'PASS: issuer sandbox access, concurrency, durable reservations, reconciliation and timeout protection',
    );
  } finally {
    global.fetch = previous;
    for (const [name, value] of Object.entries(before))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  }
};
