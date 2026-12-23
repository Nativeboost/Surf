import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Miniflare, Response, convertV4MiniflareOptions } from 'miniflare';

test('Flex+ pilot reads live terms and records only verified pilot card events', async (t) => {
  const operatorKey = 'p'.repeat(43);
  const webhookSecret = 'test-webhook';
  const requestSecret = 'izps_fixture';
  const liveKey = 'izpk_live_fixture';
  const origin = 'http://flex-pilot.test';
  const operator = { Authorization: 'Bearer ' + operatorKey };
  let outbound = 0;
  const worker = new Miniflare(convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: fileURLToPath(new URL('../.tmp/izipay-flex-pilot/izipay-flex-pilot.js', import.meta.url)),
    compatibilityDate: '2026-12-05',
    compatibilityFlags: ['nodejs_compat', 'fetch_redirect_error'],
    durableObjects: { FLEX_INBOX: { className: 'FlexPilotInbox', useSQLite: true } },
    bindings: {
      FLEX_PILOT_OPERATOR_KEY: operatorKey,
      IZIPAY_LIVE_KEY: liveKey,
      IZIPAY_LIVE_SIGNING_SECRET: requestSecret,
      IZIPAY_LIVE_CARD_WEBHOOK_SECRET: webhookSecret,
    },
    outboundService: async (request) => {
      ++outbound;
      assert.equal(request.url, 'https://izipay.me/api/v1/balance');
      assert.equal(request.method, 'GET');
      assert.equal(request.headers.get('Authorization'), 'Bearer ' + liveKey);
      const signed = [request.headers.get('X-Timestamp'), 'GET', '/api/v1/balance', ''].join('\n');
      assert.equal(request.headers.get('X-Signature'), createHmac('sha256', requestSecret).update(signed).digest('hex'));
      return Response.json({ success: true, data: {
        account_balance: { balance_usd: 0 },
        pricing: { visa_issue_usd: 3, visa_topup_commission_pct: 2, mastercard_issue_usd: 8,
          topup_network_fee_by_network: { trc20: 1.5 } },
        limits: { max_cards_per_day: 50, rate_limit_per_min: 100 },
      } });
    },
  }));
  t.after(() => worker.dispose());
  const get = (path, headers) => worker.dispatchFetch(origin + path, { headers });
  const post = (path, options) => worker.dispatchFetch(origin + path, { method: 'POST', ...options });
  const hook = '/api/issuer-webhooks/izipay/live';
  const created = Math.floor(Date.now() / 1000);
  const cardId = 'card_flex_pilot';
  const issued = { id: 'evt_flex', created, type: 'card.issued', data: {
    card_id: cardId,
    client_card_ref: 'surf-flex-pilot-' + 'a'.repeat(32),
    card_number_masked: '537800******4242',
    cardholder_email: 'private@example.test',
  } };
  const deliver = (event, key = webhookSecret) => {
    const body = JSON.stringify(event);
    return post(hook, { body, headers: {
      'Content-Type': 'application/json',
      'X-Izipay-Timestamp': String(event.created),
      'X-Izipay-Event': event.type,
      'X-Izipay-Signature': createHmac('sha256', key).update(body).digest('hex'),
    } });
  };
  assert.equal((await get('/healthz')).status, 204);
  assert.equal((await get('/operator/terms')).status, 404);
  assert.equal((await post('/operator/terms', { headers: operator })).status, 405);
  assert.equal((await post('/cards/issue', { headers: operator })).status, 404);
  assert.equal((await post('/cards/card_flex_pilot/topup', { headers: operator })).status, 404);
  assert.equal(outbound, 0);
  const terms = await get('/operator/terms', operator);
  assert.equal(terms.status, 200, 'terms response (outbound calls: ' + outbound + ')');
  const report = await terms.json();
  assert.equal(report.product, 'Flex+');
  assert.equal(report.cardType, 'mastercard_online');
  assert.equal(report.liveWrites, false);
  assert.equal(report.issueCents, 300);
  assert.equal(report.networkFeesCents.trc20, 150);
  assert.equal(outbound, 1);
  assert.equal((await deliver(issued, 'wrong-key')).status, 401);
  assert.equal((await deliver({ ...issued, data: { ...issued.data, sandbox: true } })).status, 401);
  assert.equal((await deliver({ ...issued, data: { ...issued.data, card_number_masked: '524000******1234' } })).status, 204);
  assert.equal((await deliver({ ...issued, data: { ...issued.data, client_card_ref: 'other-card' } })).status, 204);
  const events = async () => {
    const response = await get('/operator/events', operator);
    assert.equal(response.status, 200, 'journal response');
    return (await response.json()).events;
  };
  assert.deepEqual(await events(), []);
  assert.deepEqual((await Promise.all([deliver(issued), deliver(issued)])).map(r => r.status), [204, 204]);
  assert.equal((await deliver({ ...issued, data: { ...issued.data, cardholder_email: 'changed@example.test' } })).status, 409);
  const topup = { ...issued, id: 'evt_topup', type: 'topup.completed', data: { card_id: cardId, topup_id: 'BAL_fixture' } };
  assert.equal((await deliver({ ...topup, data: { ...topup.data, card_id: 'card_unbound' } })).status, 204);
  assert.equal((await deliver(topup)).status, 204);
  const saved = await events();
  assert.deepEqual(saved.map(item => item.event_id), ['evt_topup', 'evt_flex']);
  assert.doesNotMatch(JSON.stringify(saved), /private|4242|523|signature|secret/);
  assert.equal(outbound, 1);
});
