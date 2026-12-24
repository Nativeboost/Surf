const assert = require('node:assert/strict');
const {
  flexPilotPortfolio,
  issueFlexPilot,
  refreshFlexPilot,
  flexPilotDetails,
} = require('../dist/src/finance/flex-live-pilot');

module.exports = async function checkFlexLivePilot(app) {
  const buyer = { subject: 'surf-account-41', email: 'pilot@example.test' };
  const other = { subject: 'surf-account-42', email: 'other@example.test' };
  const catalog = app.db.query('api::card-product.card-product');
  const where = { slug: 'virtual-card' };
  const previous = await catalog.findOne({ where });
  const fetchBefore = global.fetch;
  const names = ['SURF_FLEX_PILOT_OPEN', 'SURF_FLEX_PILOT_EMAIL', 'IZIPAY_FLEX_PILOT_KEY'];
  const priorEnv = Object.fromEntries(names.map(name => [name, process.env[name]]));
  const request = { confirm: true, product: 'virtual-card', quantity: 1, customerCents: 0 };
  const calls = [];
  let reference;
  let fee = 4;
  try {
    Object.assign(process.env, {
      SURF_FLEX_PILOT_OPEN: 'true',
      SURF_FLEX_PILOT_EMAIL: buyer.email,
      IZIPAY_FLEX_PILOT_KEY: 'izpk_live_fixture',
    });
    await catalog.update({ where, data: { pilotCustomerEmail: buyer.email, pilotPriceUsd: 1 } });
    global.fetch = async (url, options) => {
      calls.push([options.method, url]);
      assert.equal(options.headers.Authorization, 'Bearer izpk_live_fixture');
      assert.equal(options.redirect, 'error');
      if (url === 'https://izipay.me/api/v1/balance') {
        return Response.json({ success: true, data: {
          account_balance: { balance_usd: 59 },
          pricing: { visa_issue_usd: fee },
          limits: { max_cards_per_day: 50, cards_used_today: 0 },
        } });
      }
      if (url === 'https://izipay.me/api/v1/cards/issue') {
        const body = JSON.parse(options.body);
        reference = body.client_card_ref;
        const reservation = await app.db.query('api::flex-pilot-card.flex-pilot-card').findOne({ where: { reference } });
        assert.equal(reservation.ownerSubject, buyer.subject);
        assert.match(reference, /^surf-flex-pilot-[a-f0-9]{32}$/);
        assert.equal(options.headers['X-Idempotency-Key'], reference);
        assert.deepEqual(body, {
          cardholder_email: buyer.email, client_card_ref: reference,
          card_type: 'mastercard_online', pay_currency: 'balance',
        });
        // A lost response must never produce a second POST.
        throw new Error('Simulated timeout after the issuer accepted the order');
      }
      if (url === 'https://izipay.me/api/v1/cards?limit=100') {
        return Response.json({ success: true, data: { cards: [{
          card_id: 'card_fixture', client_card_ref: reference, cardholder_email: buyer.email,
        }] } });
      }
      assert.equal(url, 'https://izipay.me/api/v1/cards/card_fixture');
      return Response.json({ success: true, data: {
        card_id: 'card_fixture', client_card_ref: reference, cardholder_email: buyer.email,
        issue_status: 'issued', payment_status: 'paid', price_paid_usd: 3,
        card: { last4: '1234', brand: 'mastercard', is_frozen: false, number: '5378000000001234', cvv: '456' },
      } });
    };

    assert.equal(await flexPilotPortfolio(app, other), null);
    assert.equal(await issueFlexPilot(app, other, request), null);
    assert.equal(await issueFlexPilot(app, buyer, { ...request, product: 'apple-google-pay' }), null);
    assert.equal(await issueFlexPilot(app, buyer, { ...request, quantity: 2 }), null);
    assert.equal(calls.length, 0);
    assert.equal((await flexPilotPortfolio(app, buyer)).state, 'available');
    await assert.rejects(() => issueFlexPilot(app, buyer, request), /price, limit or balance changed/);
    assert.equal((await flexPilotPortfolio(app, buyer)).state, 'available');
    fee = 3;
    assert.equal((await issueFlexPilot(app, buyer, request)).state, 'pending');
    assert.equal((await issueFlexPilot(app, buyer, request)).state, 'pending');
    const issued = await refreshFlexPilot(app, buyer);
    assert.deepEqual(issued, { state: 'issued', card: {
      reference, slug: 'virtual-card', productName: 'Flex+', network: 'mastercard', status: 'active', last4: '1234',
    } });
    process.env.SURF_FLEX_PILOT_OPEN = 'false';
    assert.deepEqual(await flexPilotPortfolio(app, buyer), issued);
    assert.equal(await flexPilotDetails(app, other, 'card-details', { reference }), null);
    await assert.rejects(() => flexPilotDetails(app, buyer, 'card-details', { reference }), /Invalid or expired code/);
    assert.deepEqual(calls.map(([method]) => method), ['GET', 'GET', 'POST', 'GET', 'GET']);
    assert.equal(await app.db.query('api::live-deposit.live-deposit').count({ where: { customerRef: buyer.subject } }), 0);
  } finally {
    global.fetch = fetchBefore;
    for (const name of names) {
      if (priorEnv[name] === undefined) delete process.env[name];
      else process.env[name] = priorEnv[name];
    }
    await app.db.query('api::flex-pilot-card.flex-pilot-card').deleteMany({});
    await catalog.update({ where, data: {
      pilotCustomerEmail: previous.pilotCustomerEmail, pilotPriceUsd: previous.pilotPriceUsd,
    } });
  }
};
