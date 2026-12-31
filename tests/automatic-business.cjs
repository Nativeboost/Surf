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
