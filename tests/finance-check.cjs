const assert = require('node:assert/strict');
const { test } = require('node:test');
const { networkStatus } = require('../dist/src/finance/network.js');
const { readProvider } = require('../dist/src/finance/provider.js');

test('network widget coalesces reads and recovers from an invalid RPC reply', async t => {
  delete process.env.TATUM_API_KEY;
  assert.equal((await networkStatus()).source, 'unconfigured');
  process.env.TATUM_API_KEY = 'ci-fixture';
  const request = t.mock.method(global, 'fetch', async () => Response.json({ error: {} }));
  await assert.rejects(networkStatus, /Invalid block response/);
  request.mock.mockImplementation(async (_url, options) => {
    assert.equal(JSON.parse(options.body).method, 'eth_blockNumber');
    return Response.json({ jsonrpc: '2.0', id: 1, result: '0x2a' });
  });
  const results = await Promise.all([networkStatus(), networkStatus(), networkStatus()]);
  assert.ok(results.every(packet => packet.data.height === '42'));
  await networkStatus();
  assert.equal(request.mock.callCount(), 2);
});

test('issuer demo data is offline and a provider error stays visible in live mode', async t => {
  const request = t.mock.method(global, 'fetch', async () => new Response(null, { status: 503 }));
  process.env.SURF_PROVIDER_MODE = 'demo';
  for (const resource of ['balance', 'cards', 'transactions']) {
    assert.equal((await readProvider(resource)).source, 'demo');
  }
  assert.equal(request.mock.callCount(), 0);
  process.env.SURF_PROVIDER_MODE = 'live';
  process.env.SURF_PROVIDER_TOKEN = 'ci-fixture';
  await assert.rejects(() => readProvider('balance'), /503/);
});

const { fixture } = require('../dist/src/finance/fixture');
const { report, parseQuery, csv } = require('../dist/src/finance/report');
const { inspect } = require('../dist/src/finance/ledger');
test('deposit cohort, linked stages, search, missing valuation and reconciliation', async () => {
  const packet = await report(null,parseQuery({source:'demo',section:'deposits',search:'demo-address-2'}));
  assert.equal(packet.matches,1);
  assert.equal(packet.metrics.inflow,'150.00');
  assert.equal(packet.metrics.converted,'149.00');
  assert.equal(packet.metrics.funded,'49.50');
  assert.equal(packet.metrics.fees,'1.00');
  const [d] = fixture().deposits;
  assert.equal(inspect(d).state,'matched');
  d.valueUsdCents = null;
  assert.equal(inspect(d).state,'unvalued');
  d.conversions[0].fundings[0].amountUsdCents='5001';
  assert.equal(inspect(d).state,'review');
  assert.throws(()=>parseQuery({section:'constructor'}));
  assert.match(csv([['=SUM(1,2)','a"b']]), /"'=SUM\(1,2\)","a""b"/);
});
