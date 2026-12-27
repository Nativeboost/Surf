const {test} = require('node:test');
const assert = require('node:assert/strict');
const {scorechainPolicy, scoreIncoming, scorechainPassed} = require('../dist/src/finance/scorechain');
const {screenDeposit, amlCleared} = require('../dist/src/finance/amlbot');
const {analysis, request} = require('./scorechain-fixture.cjs');
const receipt = {id:7,txId:'a'.repeat(64),address:'T'+'B'.repeat(33),transferIndex:1,receivedUnits:'5000000',
  paymentState:'received',amlStatus:'queued',scorechainMinimum:85,checkoutKind:'paid_izipay'};
const endpoint = 'https://api.scorechain.com/v1/scoringAnalysis';
const settings = {SCORECHAIN_MODE:'required',SCORECHAIN_API_KEY:'commercial-fixture',SCORECHAIN_MIN_SCORE:'85',
  AMLBOT_ENABLED:'true',AMLBOT_ACCESS_ID:'34',AMLBOT_ACCESS_KEY:'other-fixture',AMLBOT_REVIEW_PERCENT:'60'};
function env(t) {
  const prior={...process.env};
  Object.assign(process.env,settings);
  t.after(()=>{ for(const k of Object.keys(settings)) {
    if(k in prior) process.env[k]=prior[k]; else delete process.env[k];
  }});
}

test('Scorechain needs an explicit policy and commercial key, with no default threshold', t=>{
  env(t);
  assert.deepEqual(scorechainPolicy(),{state:'required',minimum:85});
  for (const bad of ['','0','101','1.5','NaN','85%',' 85','85 ']) {
    process.env.SCORECHAIN_MIN_SCORE=bad;
    assert.equal(scorechainPolicy().state,'incomplete');
  }
  process.env.SCORECHAIN_MIN_SCORE='90';
  process.env.SCORECHAIN_MODE='typo';
  assert.equal(scorechainPolicy().state,'incomplete');
  process.env.SCORECHAIN_MODE='off';
  assert.equal(scorechainPolicy().state,'off');
  delete process.env.SCORECHAIN_MODE;
  assert.equal(scorechainPolicy().state,'incomplete');
  delete process.env.SCORECHAIN_API_KEY;
  delete process.env.SCORECHAIN_MIN_SCORE;
  assert.equal(scorechainPolicy().state,'off');
});

test('Scorechain sends only the transaction request and ties clearance to the exact receipt', async t=>{
  env(t);
  const fetch=t.mock.method(global,'fetch', async (url,init)=>{
    assert.equal(url,endpoint);
    assert.equal(init.method,'POST');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers['X-API-KEY'],settings.SCORECHAIN_API_KEY);
    assert.deepEqual(JSON.parse(init.body),request(receipt.txId));
    return Response.json(analysis(receipt.txId));
  });
  const proof=await scoreIncoming(receipt,85);
  assert.equal(scorechainPassed(receipt,85,proof),true);
  assert.equal(scorechainPassed(receipt,90,proof),false);
  const amlDetails={uid:'other',score:0.05,threshold:60,txId:receipt.txId,address:receipt.address,
    units:receipt.receivedUnits,transferIndex:receipt.transferIndex,scorechain:proof};
  const cleared={...receipt,amlDetails,amlStatus:'clear'};
  assert.equal(amlCleared(cleared),true);
  for(const change of [{txId:'f'.repeat(64)},{address:'T'+'C'.repeat(33)},{receivedUnits:'6000000'},{transferIndex:0}])
    assert.equal(scorechainPassed({...receipt,...change},85,proof),false);
  for(const change of [{scorechain:undefined},{scorechain:{...proof,reason:'risk_signal'}},{uid:null},{score:.7}])
    assert.equal(amlCleared({...cleared,amlDetails:{...amlDetails,...change}}),false);
  assert.equal(amlCleared({...cleared,scorechainMinimum:null}),false);
  assert.equal((await scoreIncoming({...receipt,txId:'bad'},85)).reason,'invalid_response');
  assert.equal(fetch.mock.callCount(),1);
});

function screeningStore(row) {
  const events=[];
  const app={db:{transaction:fn=>fn({}),query:()=>({
    updateMany:async({where,data})=>{
      if(where.amlStatus!==row.amlStatus) return {count:0};
      Object.assign(row,data);return {count:1};
    },
    findOne:async()=>row,create:async({data})=>events.push(data),
  })}};
  return {app,events};
}

test('new receipts clear with one pinned Scorechain proof and never call AMLBot',async t=>{
  env(t);
  process.env.SCORECHAIN_MODE='off'; // Existing orders retain the original requirement.
  const row={...receipt,amlProvider:'scorechain'};
  const {app,events}=screeningStore(row);
  const send=t.mock.method(global,'fetch',async()=>Response.json(analysis(row.txId)));
  const snapshot={...row};
  await Promise.all([screenDeposit(app,snapshot),screenDeposit(app,snapshot)]);
  await screenDeposit(app,{...row});
  assert.deepEqual(send.mock.calls.map(c=>c.arguments[0]),[endpoint]);
  assert.equal(events.length,1);
  assert.equal(amlCleared(row),true);
  assert.equal(row.amlDetails.uid,undefined);
  for(const change of [{amlProvider:null},{amlProvider:'unknown'},{amlStatus:'review'},
    {scorechainMinimum:null},{scorechainMinimum:84},{transferIndex:2},{receivedUnits:'6000000'},
    {amlDetails:{...row.amlDetails,reason:'review'}},{amlDetails:{...row.amlDetails,scorechain:undefined}}])
    assert.equal(amlCleared({...row,...change}),false);
});

test('legacy dual checks retain both decisions and reuse the original Scorechain result on recheck',async t=>{
  env(t);
  const row={...receipt};
  const {app}=screeningStore(row);
  const send=t.mock.method(global,'fetch',async url=>{
    if(url===endpoint) return Response.json(analysis(row.txId));
    return Response.json({result:true,data:{uid:'12345',tx:row.txId,address:row.address,
      asset:'TRX',flow:'advanced',direction:'deposit',amount:5000000,riskscore:0.15,signals:{sanctions:0},
      tokenDetails:{code:'USDT',precision:6,issuer:request(row.txId).coin},
      status:url.endsWith('/recheck/')?'success':'pending'}});
  });
  await screenDeposit(app,{...row});
  assert.equal(row.amlStatus,'pending');
  assert.equal(amlCleared(row),false);
  await screenDeposit(app,{...row});
  assert.equal(amlCleared(row),true);
  assert.deepEqual(send.mock.calls.map(c=>c.arguments[0]),[endpoint,
    'https://extrnlapiendpoint.silencatech.com/','https://extrnlapiendpoint.silencatech.com/recheck/']);
  assert.equal(amlCleared({...row,amlDetails:{...row.amlDetails,uid:undefined}}),false);
});

for (const [name,change] of [
  ['risk indicator',(_d,r)=>{r.risks=[{setting:{}}]}],
  ['sanction even with high score',(_d,r)=>{r.details[0].type='Sanction list'}],
  ['block list',(_d,r)=>{r.details[0].listType='BLOCKLIST'}],
  ['high risk',(_d,r)=>{r.details[0].severity='HIGH_RISK'}],
  ['unknown risk',(_d,r)=>{r.severity='UNDEFINED_RISK'}],
  ['low scoring counterparty',(_d,r)=>{r.details[0].score=1}],
  ['missing counterparties',(_d,r)=>{r.details=[]}],
  ['missing indicator set',(_d,r)=>{delete r.risks}],
  ['transaction mismatch',d=>{d.request.objectId='b'.repeat(64)}],
  ['wrong chain',d=>{d.request.blockchain='ETHEREUM'}],
  ['wrong token',d=>{d.request.coin='ALL'}],
  ['wrong direction',d=>{d.request.analysisType='OUTGOING'}],
  ['address lookup',d=>{d.request.objectType='ADDRESS'}],
  ['assigned veto',d=>{d.analysis.assigned={hasResult:true,result:{score:1,severity:'CRITICAL_RISK',risks:[]}};d.lowestScore=1}],
  ['missing incoming',d=>{d.analysis.incoming.hasResult=false}],
  ['invalid ID',d=>{d.id='bad'}],
  ['invalid score',(d,r)=>{d.lowestScore=r.score=101}],
  ['below minimum',(d,r)=>{d.lowestScore=r.score=84}],
  ['inconsistent scores',d=>{d.lowestScore=100}],
  ['rate limited',()=>new Response(null,{status:429})],
  ['malformed reply',()=>new Response('{')],
  ['ambiguous network failure',()=>{throw Error('commercial-fixture')}],
  ['interrupted'],['key lost'],['lost proof on recheck'],
]) test('Scorechain holds paid receipt on '+name,async t=>{
  env(t);
  const row={...receipt,amlProvider:name==='lost proof on recheck' ? null : 'scorechain'};
  const {app,events}=screeningStore(row);
  if (name==='interrupted') row.amlStatus='checking';
  if (name==='key lost') delete process.env.SCORECHAIN_API_KEY;
  if (name==='lost proof on recheck') {row.amlStatus='pending';row.amlDetails={uid:'accepted'};}
  const fetch=t.mock.method(global,'fetch', async ()=>{
    const data=analysis(row.txId);
    const response=change(data,data.analysis.incoming.result);
    return response ?? Response.json(data);
  });
  const snapshot={...row};
  await Promise.all([screenDeposit(app,snapshot),screenDeposit(app,snapshot)]);
  assert.equal(row.paymentState,'review');
  assert.equal(row.sweepState,'review');
  assert.equal(row.amlStatus,'review');
  assert.equal(row.nextCheckAt,null);
  assert.equal(amlCleared(row),false);
  assert.equal(events.length,1);
  assert.doesNotMatch(JSON.stringify([row,events]),/commercial-fixture|X-API-KEY|other-fixture/);
  assert.deepEqual(fetch.mock.calls.map(c=>c.arguments[0]),change ? [endpoint] : []);
});

test('operator coverage check is a single GET with no customer or transaction payload',async t=>{
  env(t);
  const tron={id:'TRON',isTestnet:false,coverageType:'FULL'};
  const {scorechainCoverage}=require('../dist/src/finance/scorechain');
  const fetch=t.mock.method(global,'fetch');
  for (const [input,expected] of [
    [[tron],'full'], [[{...tron,coverageType:'MINIMAL'}],'minimal'],
    [[{...tron,isTestnet:true}],'unavailable'],[[],'unavailable'],
    [[tron,tron],'unavailable'], [401,'denied'], [429,'unavailable'],
  ]) {
    fetch.mock.mockImplementation(async()=>typeof input==='number' ? new Response(null,{status:input}) : Response.json(input));
    assert.equal(await scorechainCoverage(),expected);
  }
  delete process.env.SCORECHAIN_API_KEY;
  assert.equal(await scorechainCoverage(),'missing_key');
  assert.equal(fetch.mock.callCount(),7);
  for (const {arguments:[url,options]} of fetch.mock.calls) {
    assert.equal(url,'https://api.scorechain.com/v1/blockchains');
    assert.equal(options.method,'GET');
    assert.equal(options.body,undefined);
    assert.equal(options.redirect,'error');
  }
});
