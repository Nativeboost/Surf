const assert = require('node:assert/strict');
const { test } = require('node:test');
const { networkStatus } = require('../dist/src/finance/network.js');
const { readProvider } = require('../dist/src/finance/provider.js');
require('./issuer-api.cjs');
require('./izipay-pilot-check.cjs');
require('./business-key.cjs');
require('./issuer-decline.cjs');
require('./business-receipts.cjs');
require('./pilot-mail.cjs');
require('./business-review-setup.cjs');
require('./reviewer-device.cjs');
require('./review-reports.cjs');

test('Business funding accepts every cent in the test range and charges only the retail fee', () => {
  const { liveTopUpAmounts } = require('../dist/src/finance/live-card-topup');
  // Test multiple fee rounding cycles and the transition from positive to zero subsidy.
  for (let gross=500; gross<=100000; gross++) {
    const quote = liveTopUpAmounts(gross,350,200,150,300);
    assert.ok(quote, 'No quote for ' + gross);
    assert.equal(quote.customerCents,gross);
    assert.equal(quote.feeCents,Math.floor((gross*35+500)/1000));
    assert.equal(quote.creditCents,gross-quote.feeCents);
    assert.equal(quote.creditCents,quote.issuerCents-Math.floor((quote.issuerCents*2+50)/100)-150);
    assert.ok(quote.issuerCents <= gross+300);
  }
  assert.equal(liveTopUpAmounts(1234,350,200,150),null);
  assert.equal(liveTopUpAmounts(1234,350,200,150,133),null);
  assert.equal(liveTopUpAmounts(1234,350,200,150,134).creditCents,1191);
});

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
  for (const [key, value] of Object.entries({
    sale:'108.00', topUp:'2000.00', funded:'1935.00', fees:'65.00', cost:'35.00', margin:'30.00',
  })) assert.equal(packet.metrics[key], value);
  const [d] = fixture().deposits;
  assert.equal(inspect(d).state,'matched');
  d.valueUsdCents = null;
  assert.equal(inspect(d).state,'matched');
  d.conversions[0].fundings[0].amountUsdCents='100001';
  assert.equal(inspect(d).state,'review');
  assert.throws(()=>parseQuery({section:'constructor'}));
  assert.match(csv([['=SUM(1,2)','a"b']]), /"'=SUM\(1,2\)","a""b"/);
});

test('Trust Wallet receives only configured tokens and rejects token contracts as recipients', async t => {
  const {validateReceivingPool,mainnets,custodyStatus}=require('../dist/src/finance/custody');
  assert.equal(Object.keys(mainnets).length,9);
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
  assert.equal(rows.length,14);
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
  for(const key of ['sale','topUp','funded','margin']){
    assert.equal(r.daily.reduce((sum,d)=>sum+cents(d[key]),0n),cents(r.metrics[key]));
  }
  assert.equal(r.networks.reduce((sum,n)=>sum+n.count,0),r.metrics.total);
  assert.equal(r.daily.filter(d=>cents(d.topUp)>0n).length,2);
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

test('Top up keeps network fees, purchase receipts, and unclassified history outside its fee split', async () => {
  const { quoteTopUp, usdtCents } = require('../dist/src/finance/top-up');
  assert.equal(usdtCents('1000.005001'),100001n);
  assert.equal(usdtCents('1e6'),null);
  for (const cost of [150,200]) {
    const q = quoteTopUp(10000n,350,cost);
    assert.equal(q.fee,350n);
    assert.equal(q.card,9650n);
    assert.equal(q.cost,BigInt(cost));
  }
  for (const gross of [1n,17n,33n,50n,100001n,900719925474099300n])
    for (const cost of [150,200]) {
      const q = quoteTopUp(gross, 375, cost);
      assert.equal(q.card + q.cost + q.margin, gross);
      assert.equal(q.margin + q.cost, q.fee);
    }
  assert.deepEqual(quoteTopUp(100000n,400,200), {
    gross:100000n, fee:4000n, card:96000n, cost:2000n, margin:2000n, issuer:98000n,
  });
  const [v,a,sale,,pending]=fixture().deposits;
  v.networkFeeUsdCents='100';
  assert.equal(inspect(v).state,'matched');
  assert.equal(a.topUpFeeBps,350);
  a.topUpFeeBps=400;
  assert.equal(inspect(a).state,'review');
  const history={...v, paymentPurpose:null, topUpFeeBps:null};
  const db={db:{query:uid=>({findMany:async()=>uid.includes('crypto-payment')?[v,history,sale,pending]:[]})}};
  const r=await report(db,parseQuery({section:'conversions'}));
  assert.equal(r.metrics.margin,'15.00');
  assert.equal(r.metrics.sale,'49.00');
  assert.equal(r.metrics.topUp,'1000.00');
  assert.equal(r.metrics.networkFee,'2.00');
  assert.equal(r.metrics.unclassified,1);
  assert.equal(r.matches,2);
  assert.deepEqual(r.rows[0].slice(3),['3','30.00','970.00','15.00','985.00','15.00','970.00','matched']);
});

require('./nile-check.cjs');

test('issuer sandbox keeps card lifecycle, fees and preview requests consistent without a provider call', t=>{
  const {runIssuerSandbox,issuerOperations}=require('../dist/src/finance/issuer-sandbox.js');
  const fetch=t.mock.method(global,'fetch',()=>{throw Error('unexpected issuer connection');});
  const run=(history,action,rates)=>runIssuerSandbox({history,action},rates);
  const cardId='demo-6048',freeze={op:'freeze',cardId},fund={op:'fund',cardId,amount:'1000'};
  assert.equal(new Set(issuerOperations.map(([, ,method,path])=>method+' '+path)).size,15);
  assert.throws(()=>run([freeze],fund),/active/);
  assert.deepEqual(run([],fund).quote,{gross:1000,fee:35,cost:20,margin:15,card:965});
  assert.deepEqual(run([],{...fund,cardId:'demo-3721'}).quote,{gross:1000,fee:30,cost:15,margin:15,card:970});
  assert.equal(run([],fund,{virtual:300,apple:400}).request.body.amount,960);
  assert.equal(run([freeze],{op:'unfreeze',cardId}).response.status,'active');
  assert.equal(run([fund],{op:'card',cardId}).response.balance,2205);
  assert.equal(run([fund],{op:'withdraw',cardId}).response.card_balance,0);
  assert.equal(run([{op:'close',cardId}],{op:'cards'}).response.data.find(x=>x.id===cardId).status,'terminated');
  assert.throws(()=>run([],{op:'issue',amount:'49'}),/at least/);
  assert.equal(run([],{op:'issue',amount:'50'}).request.body.amount,50);
  assert.throws(()=>run([],{op:'card',cardId:'other-customer'}),/Invalid demo/);
  assert.throws(()=>run(new Array(49).fill(fund),fund),/Reset/);
  assert.equal(fetch.mock.callCount(),0);
});

require('./live-deposit-unit.cjs');

require('./amlbot.cjs');
require('./scorechain.cjs');
require('./risk-sandbox.cjs');

const {fundingPreview, simulatedProvider, simulateDays} = require('../dist/src/finance/funding-simulation');
const plan = {flex:'60000',business:'40000',cap:'10000',spend:'10000',scenario:'normal'};
test('pooled reserves retain each customer entitlement and cap both provider routes together',()=>{
  const days=fundingPreview(plan);
  assert.equal(days[0].treasury,9000000);
  assert.deepEqual(days[0].balances.map(b=>b.today),[600000,400000]);
  assert.equal(days[9].treasury,0);
  assert.deepEqual(days[9].balances.map(b=>b.total),[0,0]);
  const quiet=fundingPreview({...plan,spend:'0'});
  assert.equal(quiet[9].treasury,9000000);
  assert.deepEqual(quiet[9].balances.map(b=>b.total),[6000000,4000000]);
  assert.deepEqual(quiet[9].balances.map(b=>b.available),[600000,400000]);
  for(const day of fundingPreview({...plan,spend:'456.17',cap:'9999.99'})){
    assert.ok(day.balances.reduce((n,b)=>n+b.available+b.today+b.inTransit,0)<=999999);
    for(const b of day.balances) assert.equal(b.amount,b.spent+b.total+b.held);
  }
});
test('AML holds precede treasury credit, unknown results stay reserved and declines return to reserve',()=>{
  for(const scenario of ['sanctions','risk','pending']){
    const first=fundingPreview({...plan,scenario})[0];
    assert.equal(first.treasury,5000000);
    assert.equal(first.balances[1].held,4000000);
    assert.equal(first.balances[1].total,0);
    assert.equal(first.balances[1].operation.cents,0);
  }
  const timeout=fundingPreview({...plan,scenario:'timeout'});
  assert.equal(timeout[1].balances[1].inTransit,400000);
  assert.equal(timeout[1].balances[1].operation.cents,0);
  assert.equal(timeout[1].balances[0].today,600000);
  const declined=fundingPreview({...plan,scenario:'declined'})[0].balances[1];
  assert.equal(declined.reserve,4000000);
  assert.equal(declined.available,0);
  assert.throws(()=>fundingPreview({...plan,cap:'1.123'}));
});
test('an incomplete screening or unconfirmed receipt cannot enter the pool',()=>{
  const provider=simulatedProvider('a',false);
  provider.fund=()=>assert.fail('must not call issuer');
  const receipt={id:'evt',risk:0,sanctions:false,confirmed:true,cents:1000};
  for(const patch of [{risk:null},{risk:undefined},{risk:NaN},{sanctions:null},{confirmed:false}]){
    const card={customer:'one',card:'1',product:'virtual-card',receipt:{...receipt,...patch}};
    const days=simulateDays([card],{'virtual-card':provider,'apple-google-pay':simulatedProvider('b',true)},1000,1000,10);
    for(const day of days){
      assert.equal(day.treasury,0);
      assert.equal(day.balances[0].held,1000);
      assert.equal(day.balances[0].total,0);
    }
  }
});
test('reject duplicate receipts, mismatched orders, shared issuer and missing wallet support',()=>{
  const a=simulatedProvider('a',false), b=simulatedProvider('b',true);
  const card={customer:'one',card:'1',product:'apple-google-pay',receipt:{id:'test',risk:0,sanctions:false,confirmed:true,cents:1000}};
  const run=(cards,x,y)=>simulateDays(cards,{'virtual-card':x,'apple-google-pay':y},1000,0,1);
  assert.throws(()=>run([card,{...card,card:'2'}],a,b));
  assert.throws(()=>run([card],b,b));
  assert.throws(()=>run([card],b,a));
  const order={id:'key',card:'1',cents:14};
  assert.equal(a.fund(order),a.fund(order));
  assert.throws(()=>a.fund({...order,cents:13}));
});

require('./issuer-adapters.cjs');
require('./issuer-kit/contract.cjs');
