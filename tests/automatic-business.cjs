const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { amlCleared, amlConfig, screenDeposit, retiredBusinessProvider } = require('../dist/src/finance/amlbot');
const { izipayPaidCard } = require('../dist/src/finance/issuers/izipay');
const { paidKeySource } = require('../dist/src/finance/issuers/paid-key');

const email='buyer@example.invalid', subject='surf-account-6', reference='live-'+'e'.repeat(32);
const txId='c'.repeat(64), address='T'+'B'.repeat(33);
const hash=value=>createHash('sha256').update(value).digest('hex');

function configure(t) {
  const before=process.env;
  t.after(()=>{process.env=before;});
  const key='izpk_live_retired_business_fixture';
  process.env={
    SURF_BUSINESS_AUTOMATIC:'true',SURF_BUSINESS_PILOT_SUBJECT:subject,SURF_BUSINESS_PILOT_EMAIL:email,
    AMLBOT_ENABLED:'true',AMLBOT_ACCESS_ID:'123',AMLBOT_ACCESS_KEY:'fixture',AMLBOT_REVIEW_PERCENT:'80',
    SURF_BUSINESS_PILOT_ENABLED:'true',SURF_PAID_IZIPAY_ENABLED:'true',
    IZIPAY_FLEX_PILOT_KEY:key,IZIPAY_FLEX_PILOT_SIGNING_SECRET:'izps_fixture',
    SURF_IZIPAY_BUSINESS_KEY_PIN:'v1:'+hash(key.slice(0,18)+'...'+key.slice(-4))+':'+hash(subject+'\n'+email),
  };
  assert.ok(amlConfig());
  assert.equal(paidKeySource(),'IZIPAY_FLEX_PILOT');
  return t.mock.method(global,'fetch',async()=>assert.fail('Unexpected provider request'));
}

function receipt(change={}) {
  const row={
    id:7,reference,customerRef:subject,customerEmail:email,checkoutKind:'paid_izipay',
    productSlug:'apple-google-pay',issuerProvider:'izipay',totalCents:500,paymentState:'received',
    address,txId,transferIndex:0,receivedUnits:'5000000',treasuryAddress:'T'+'C'.repeat(33),
    openedAt:'2026-01-01T10:00:00Z',expiresAt:'2026-01-01T10:30:00Z',receivedAt:'2026-01-01T10:15:00Z',
    amlProvider:'amlbot_business_v1',amlStatus:'queued',amlDetails:{threshold:25,tatumSender:'not_listed'},
    issuerState:'not_requested',sweepState:'waiting',nextCheckAt:new Date(0),...change,
  };
  const events=[];
  const deposits={
    findOne:async()=>row,
    updateMany:async({where,data})=>{
      if (Object.entries(where).some(([field,value])=>row[field]!==value)) return {count:0};
      Object.assign(row,data);
      return {count:1};
    },
  };
  const app={db:{
    query:uid=>uid==='api::live-deposit.live-deposit' ? deposits : {create:async({data})=>events.push(data)},
    transaction:async fn=>fn({}),
  }};
  return {row,events,run:()=>screenDeposit(app,structuredClone(row))};
}

test('retired Business receipts stop before any paid submission or poll, regardless of old flags',async t=>{
  const fetch=configure(t);
  assert.equal(retiredBusinessProvider,'amlbot_business_v1');
  for (const flag of ['true','false']) {
    process.env.SURF_BUSINESS_AUTOMATIC=flag;
    for (const status of ['queued','checking','pending','clear']) {
      const current=receipt({amlStatus:status});
      if (status!=='queued') current.row.amlDetails.uid='old-uid';
      const original=structuredClone(current.row.amlDetails);
      await current.run();
      await current.run();
      assert.equal(current.row.amlProvider,retiredBusinessProvider);
      assert.equal(current.row.amlStatus,'review');
      assert.equal(current.row.paymentState,'review');
      assert.equal(current.row.sweepState,'review');
      assert.equal(current.row.paymentReviewReason,'retired_business_provider');
      assert.equal(current.row.nextCheckAt,null);
      assert.deepEqual(current.row.amlDetails,original);
      assert.deepEqual(current.events.map(e=>e.eventKind),['aml_review']);
      assert.equal(amlCleared(current.row),false);
    }
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('missing provider cannot downgrade retired evidence to a legacy paid request',async t=>{
  const fetch=configure(t);
  for (const change of [{},{amlDetails:null,priorBusinessReview:{manual:{intake:'reserved_tron_5_v1'}}}]) {
    const current=receipt({amlProvider:null,...change});
    await current.run();
    assert.equal(amlCleared(current.row),false);
    assert.deepEqual(current.events,[]);
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('Business refuses retired evidence, missing signatures and address-only flags on both credential paths',async t=>{
  const fetch=configure(t);
  const old={uid:'old-uid',threshold:25,score:0,attempts:1,reference,txId,address,
    transferIndex:0,units:'5000000',tatumSender:'not_listed'};
  const row=receipt({amlStatus:'clear',amlDetails:old}).row;
  const manual=receipt({amlProvider:'manual_business_v1',amlStatus:'pending',amlDetails:{manual:{}}});
  await manual.run();
  assert.equal(manual.row.amlStatus,'pending');
  assert.deepEqual(manual.events,[]);
  for (const source of ['IZIPAY_FLEX_PILOT','IZIPAY_FLEX_ISSUE']) {
    if (source==='IZIPAY_FLEX_ISSUE') {
      delete process.env.SURF_IZIPAY_BUSINESS_KEY_PIN;
      process.env.IZIPAY_FLEX_ISSUE_KEY='izpk_live_fixture';
      process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET='izps_fixture';
    }
    assert.equal(paidKeySource(),source);
    for (const evidence of [row,manual.row,{...manual.row,amlStatus:'clear'},
      {...row,amlProvider:null},{...row,amlProvider:null,amlDetails:{tatumSender:'not_listed'}}]) {
      assert.equal(amlCleared(evidence),false);
      await assert.rejects(izipayPaidCard('apple-google-pay',evidence).issue(email,reference));
    }
    await assert.rejects(izipayPaidCard('apple-google-pay').issue(email,reference));
    await assert.rejects(izipayPaidCard('virtual-card',row).issue(email,reference));
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('TRON diagnostics omit credentials, addresses and response text, retry only short read throttles',async t=>{
  const original=process.env.TATUM_API_KEY;
  t.after(()=>{if(original===undefined)delete process.env.TATUM_API_KEY;else process.env.TATUM_API_KEY=original;});
  process.env.TATUM_API_KEY='fixture-only';
  const {request,transferHistory,tronFailure}=require('../dist/src/finance/tron-mainnet');
  let status=402, attempts=0, delay='1';
  t.mock.method(global,'fetch',async()=>{
    attempts++;
    if(status===429 && attempts===2)return Response.json({transactions:[]});
    if(!status)throw Error('private-test-source');
    return new Response('private-test-source',{status,headers:{'retry-after':delay}});
  });
  for (const code of [401,402,403,503,0]) {
    status=code;
    attempts=0;
    await assert.rejects(transferHistory(address,0,true),error=>
      tronFailure(error)==='Tatum history-out '+(code?'HTTP '+code:'transport'));
    assert.equal(attempts,1);
  }
  assert.equal(tronFailure(new Error('private-test-source')),'local verification');
  status=429;attempts=0;
  assert.equal((await transferHistory(address,0)).ids.size,0);
  assert.equal(attempts,2);
  attempts=0;
  await assert.rejects(request('wallet/broadcasttransaction',{}),error=>tronFailure(error)==='Tatum broadcast HTTP 429');
  assert.equal(attempts,1);
  attempts=0;delay='60';
  await assert.rejects(transferHistory(address,0),error=>tronFailure(error)==='Tatum history-in HTTP 429');
  assert.equal(attempts,1);
});

test('signed receipt uses a credential-free mainnet read only after incoming history quota exhaustion',async t=>{
  const original=process.env.TATUM_API_KEY;
  t.after(()=>{if(original===undefined)delete process.env.TATUM_API_KEY;else process.env.TATUM_API_KEY=original;});
  process.env.TATUM_API_KEY='fixture-only';
  const {signedReceiptHistory,tronFailure}=require('../dist/src/finance/tron-mainnet');
  const {addressHex}=require('../dist/src/finance/nile');
  const {USDT}=require('../dist/src/finance/custody').mainnets.TRON.tokens;
  const to='T'+'B'.repeat(33),from='T'+'C'.repeat(33),at=Date.now()-60000;
  const run=()=>signedReceiptHistory(to,new Date(at-60000).toISOString(),txId);
  const event={transaction_id:txId,type:'Transfer',to,from,block_timestamp:at,value:'5000000',token_info:{address:USDT,decimals:6}};
  const topic='ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
  const word=a=>addressHex(a).padStart(64,'0');
  const log={address:addressHex(USDT),topics:[topic,word(from),word(to)],data:(5000000).toString(16).padStart(64,'0')};
  let code=403,calls=0,rows=[event],meta={},logs=[log],gridCode=200;
  t.mock.method(global,'fetch',async(url,init)=>{
    const u=new URL(url);
    if(u.origin==='https://api.tatum.io') return new Response(null,{status:code});
    calls++;
    assert.equal(u.origin,'https://api.trongrid.io');
    assert.equal(init.redirect,'error');
    assert.doesNotMatch(JSON.stringify([url,init]),/x-api-key|fixture-only|surf-account|email|reference/i);
    if(init.method==='GET'){
      assert.equal(u.pathname,'/v1/accounts/'+to+'/transactions/trc20');
      assert.deepEqual(Object.fromEntries(u.searchParams),{only_confirmed:'true',contract_address:USDT,limit:'20'});
      return Response.json({success:true,meta:{page_size:rows.length,at:Date.now(),...meta},data:rows},{status:gridCode});
    }
    assert.equal(u.pathname,'/walletsolidity/gettransactioninfobyid');
    assert.deepEqual(JSON.parse(init.body),{value:txId});
    return Response.json({id:txId,receipt:{result:'SUCCESS'},blockNumber:1,blockTimeStamp:at,log:logs});
  });
  await assert.rejects(run(),/HTTP 403/);
  assert.equal(calls,0);
  code=402;
  for(const partial of [{at:1},{links:{next:'more'}},{fingerprint:'more'},{page_size:3}]){
    meta=partial;
    await assert.rejects(run(),/incomplete history/);
  }
  meta={};gridCode=429;
  await assert.rejects(run(),error=>tronFailure(error)==='TronGrid history HTTP 429');
  gridCode=200;
  for(const conflict of [[event,event],[{...event,to:from,from:to}],[{...event,transaction_id:'f'.repeat(64)}],
      [{...event,value:'4999999'}],[{...event,token_info:{address:from,decimals:6}}]]) {
    rows=conflict;
    assert.equal((await run()).tx,null);
  }
  rows=[event];
  logs=[log,{...log,topics:[topic,word(to),word(from)]}];
  assert.equal((await run()).tx,null);
  logs=[log];
  assert.deepEqual(await run(),{source:'trongrid',tx:{id:txId,index:0,units:5000000n,from:addressHex(from),at}});
});
