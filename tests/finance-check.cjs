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

test('Trust Wallet receives only configured tokens and rejects token contracts as recipients', async t => {
  const {validateReceivingPool,mainnets,custodyStatus}=require('../dist/src/finance/custody');
  assert.equal(Object.keys(mainnets).length,8);
  const tron={network:'TRON',asset:'USDT',publicAddress:mainnets.TRON.tokens.USDT};
  await assert.rejects(()=>validateReceivingPool({...tron,asset:'USDC'}),/Unsupported/);
  await assert.rejects(()=>validateReceivingPool(tron),/token identifier/);
  await assert.rejects(()=>validateReceivingPool({...tron,publicAddress:'not-an-address'}),/public receive/);
  const db={db:{query:()=>({findMany:async()=>[]})}};
  process.env.TATUM_API_KEY='test-only';
  t.mock.method(global,'fetch',async()=>Response.json({chains:[
    {chain:'tron-mainnet',testnet:false,types:['INCOMING_FUNGIBLE_TX']},
    {chain:'aptos-mainnet',testnet:true,types:['INCOMING_FUNGIBLE_TX']},
  ]}));
  const rows=await custodyStatus(db);
  assert.equal(rows.length,13);
  assert.equal(rows.find(r=>r.chain==='TRON').alerts,'supported');
  assert.equal(rows.find(r=>r.chain==='APTOS').alerts,'unsupported');
  assert.ok(rows.every(r=>r.addresses.length===0));
});

test('EVM checksums and chain-specific receiving rules', async () => {
  const {validateReceivingPool, mainnets} = require('../dist/src/finance/custody');
  const sample = '0x8ba1f109551bD432803012645Ac136ddd64DBA72';
  for (const network of ['ETHEREUM','BNB','ARBITRUM']) {
    for (const publicAddress of [sample, sample.toLowerCase()])
      await validateReceivingPool({network,asset:'USDT',publicAddress});
    await assert.rejects(validateReceivingPool({network,asset:'USDT',publicAddress:sample.replace('D432','d432')}));
    await assert.rejects(validateReceivingPool({network,asset:'USDT',publicAddress:mainnets[network].tokens.USDT}));
  }
  for (const [network, publicAddress] of [['TRON',sample],['SOLANA',sample],
    ['SOLANA','11111111111111111111111111111111'],['TRON','T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb']])
    await assert.rejects(validateReceivingPool({network,asset:'USDT',publicAddress}));
});

test('daily chart sums match ledger KPIs and networks include every deposit once',async()=>{
  const r=await report(null,parseQuery({source:'demo',days:'7',search:'absent'}));
  assert.equal(r.matches,0);
  const cents=s=>BigInt(s.replace('.',''));
  for(const key of ['inflow','converted','funded']){
    assert.equal(r.daily.reduce((sum,d)=>sum+cents(d[key]),0n),cents(r.metrics[key]));
  }
  assert.equal(r.networks.reduce((sum,n)=>sum+n.count,0),r.metrics.total);
  assert.equal(r.daily.filter(d=>cents(d.inflow)>0n).length,2);
});

test('issuer preview remains offline in live mode; BIN responses expose catalog fields only',async t=>{
  process.env.SURF_PROVIDER_MODE='live';process.env.SURF_PROVIDER_TOKEN='ci-fixture';
  const request=t.mock.method(global,'fetch',async url=>{
    assert.equal(url,'https://usdtcryptocard.com/api/v1/bins');
    return Response.json({data:[{id:'900001',network:'visa',category:'demo',apple_pay:true,google_pay:false,'3ds':true,extra:'unused'}]});
  });
  assert.equal((await readProvider('bins',true)).source,'demo');
  assert.equal(request.mock.callCount(),0);
  const packet=await readProvider('bins');
  assert.deepEqual(packet.data,[{id:'900001',network:'visa',category:'demo',applePay:true,googlePay:false,threeDS:true}]);
});
