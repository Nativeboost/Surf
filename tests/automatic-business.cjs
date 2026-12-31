const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { automaticBusinessProvider, automaticBusinessReady, amlCleared, screenDeposit } = require('../dist/src/finance/amlbot');
const { izipayPaidCard } = require('../dist/src/finance/issuers/izipay');
const { mainnets } = require('../dist/src/finance/custody');
const { queueSignedBusinessCheck } = require('../dist/src/finance/manual-aml');
const evidence = require('../dist/src/finance/manual-aml-evidence');
const { addressHex } = require('../dist/src/finance/nile');

const email = 'buyer@example.invalid';
const subject = 'surf-account-6';
const reference = 'live-' + 'e'.repeat(32);
const txId = 'c'.repeat(64);
const address = 'T' + 'B'.repeat(33);
const signals = {sanctions:0,terrorism_financing:0,stolen_coins:0,ransom:0,mixer:0,scam:0};
const result = {
  uid:'abc123',status:'success',tx:txId,address,asset:'TRX',network:'TRX',flow:'advanced',
  amount:5000000,tokenDetails:{code:'USDT',precision:6,issuer:mainnets.TRON.tokens.USDT},
  direction:'deposit',riskscore:0.1,signals,hasBlackListFlag:false,
};

function configure(t) {
  const before = process.env;
  t.after(() => {process.env=before;});
  process.env = {
    SURF_BUSINESS_AUTOMATIC:'true',SURF_BUSINESS_PILOT_SUBJECT:subject,SURF_BUSINESS_PILOT_EMAIL:email,
    AMLBOT_ENABLED:'true',AMLBOT_ACCESS_ID:'123',AMLBOT_ACCESS_KEY:'fixture',AMLBOT_REVIEW_PERCENT:'80',
  };
}

// Only external I/O is replaced. Use the actual screening, payment event and issuer code.
function receipt(change = {}) {
  const row = {
    id:7,reference,customerRef:subject,customerEmail:email,checkoutKind:'paid_izipay',
    productSlug:'apple-google-pay',issuerProvider:'izipay',totalCents:500,paymentState:'received',
    address,txId,transferIndex:0,receivedUnits:'5000000',treasuryAddress:'T' + 'C'.repeat(33),
    openedAt:'2026-01-01T10:00:00Z',expiresAt:'2026-01-01T10:30:00Z',receivedAt:'2026-01-01T10:15:00Z',
    amlProvider:automaticBusinessProvider,amlStatus:'queued',amlDetails:{threshold:25,tatumSender:'not_listed'},
    ...change,
  };
  const events = [];
  const deposits = {
    findOne:async () => row,
    updateMany:async ({where,data}) => {
      if (where.amlStatus !== row.amlStatus || where.paymentState !== row.paymentState) return {count:0};
      Object.assign(row,data);
      return {count:1};
    },
  };
  const app = {db:{
    query:uid=>uid==='api::live-deposit.live-deposit' ? deposits : {create:async ({data})=>events.push(data)},
    transaction:async fn=>fn({}),
  }};
  return {app,row,events,run:()=>screenDeposit(app,structuredClone(row))};
}

test('Business automation is opt-in and never replaces an existing manual or disputed review', async t => {
  configure(t);
  const fetch = t.mock.method(global,'fetch',async()=>Response.json({result:true,data:result}));
  assert.equal(automaticBusinessReady(),true);
  for (const key of ['SURF_BUSINESS_AUTOMATIC','AMLBOT_ENABLED','AMLBOT_ACCESS_ID','AMLBOT_ACCESS_KEY','AMLBOT_REVIEW_PERCENT']) {
    const saved=process.env[key];
    delete process.env[key];
    assert.equal(automaticBusinessReady(),false);
    const pending=receipt();
    await pending.run();
    assert.equal(pending.row.amlStatus,'review');
    process.env[key]=saved;
  }
  const manual=receipt({amlProvider:'manual_business_v1',amlStatus:'pending'});
  await manual.run();
  assert.equal(manual.row.amlStatus,'pending');
  for (const change of [
    {amlDetails:{threshold:25}}, {amlDetails:{threshold:25,tatumSender:'flagged'}},
    {amlDetails:{threshold:25,tatumSender:'not_listed',manual:{}}}, {amlStatus:'checking'},
    {amlStatus:'pending'}, {customerEmail:'another@example.invalid'}, {additionalPaymentReview:true},
    {amlDetails:{threshold:0,tatumSender:'not_listed'}}, {receivedUnits:'4999999'}, {checkoutKind:'izipay_topup'},
  ]) {
    const held=receipt(change);
    await held.run();
    assert.equal(held.row.amlStatus,'review');
    assert.equal(amlCleared(held.row),false);
  }
  assert.equal(fetch.mock.callCount(),0);
});

test('Explicit pause keeps the receipt queued without a paid request or a release', async t => {
  configure(t);
  const check=receipt();
  const fetch=t.mock.method(global,'fetch',async()=>Response.json({result:true,data:result}));
  process.env.SURF_BUSINESS_AUTOMATIC='false';
  await check.run();
  assert.equal(check.row.amlStatus,'queued');
  assert.equal(amlCleared(check.row),false);
  assert.equal(fetch.mock.callCount(),0);
  process.env.SURF_BUSINESS_AUTOMATIC='true';
  await check.run();
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(amlCleared(check.row),true);
});

test('Business polls only the leased UID, preserving Tatum and the invoice threshold across outages', async t => {
  configure(t);
  const check=receipt();
  const fetch=t.mock.method(global,'fetch',async()=>Response.json({result:true,data:{...result,status:'pending'}}));
  await check.run();
  assert.equal(check.row.amlStatus,'pending');
  const [url,opts]=fetch.mock.calls[0].arguments;
  assert.equal(url,'https://extrnlapiendpoint.silencatech.com/');
  assert.equal(opts.body.get('hash'),txId);
  assert.equal(opts.body.get('address'),address);
  assert.equal(opts.body.get('direction'),'deposit');
  fetch.mock.mockImplementation(async()=>{throw Error('offline');});
  await check.run();
  assert.equal(check.row.amlStatus,'pending');
  fetch.mock.mockImplementation(async()=>Response.json({result:true,data:result}));
  await check.run();
  for (const call of fetch.mock.calls.slice(1)) {
    assert.equal(call.arguments[0],url+'recheck/');
    assert.equal(call.arguments[1].body.get('uid'),result.uid);
    assert.equal(call.arguments[1].body.has('hash'),false);
  }
  const {row,events}=check;
  assert.deepEqual(events.map(e=>e.eventKind),['aml_pending','aml_pending','aml_clear']);
  assert.equal(row.amlDetails.threshold,25);
  assert.equal(row.amlDetails.tatumSender,'not_listed');
  assert.equal(amlCleared(row),true);
  await check.run();
  assert.equal(fetch.mock.callCount(),3);
  for (const change of [{txId:'b'.repeat(64)},{transferIndex:1},{address:'T'+'D'.repeat(33)},
    {reference:'live-'+'f'.repeat(32)},{productSlug:'virtual-card'},{amlProvider:null},{customerRef:'surf-account-9'},
    {amlDetails:{...row.amlDetails,tatumSender:undefined}},{amlDetails:{...row.amlDetails,manual:{}}},
    {amlDetails:{...row.amlDetails,score:0.25}}])
    assert.equal(amlCleared({...row,...change}),false);
});

test('Business holds incomplete, flagged, mismatched and unavailable transaction checks', async t => {
  configure(t);
  const fetch=t.mock.method(global,'fetch',async()=>{throw Error('ambiguous submission');});
  const failed=receipt();
  await failed.run();
  await failed.run();
  assert.equal(fetch.mock.callCount(),1);
  assert.equal(failed.row.amlStatus,'review');
  for (const change of [
    {riskscore:0.25},{hasBlackListFlag:true},{hasBlackListFlag:undefined},{signals:{}},
    {signals:{...signals,sanctions:0.01}},{signals:{...signals,mixer:undefined}},
    {direction:'withdrawal'},{network:'ETH'},{amount:100},{status:'unknown'},
    {tokenDetails:{...result.tokenDetails,issuer:address}},{tx:'d'.repeat(64)},{address:'T'+'C'.repeat(33)},
  ]) {
    fetch.mock.mockImplementation(async()=>Response.json({result:true,data:{...result,...change}}));
    const check=receipt();
    await check.run();
    assert.equal(check.row.amlStatus,'review');
    assert.equal(check.row.paymentState,'review');
    assert.equal(check.row.nextCheckAt,null);
    assert.equal(amlCleared(check.row),false);
  }
});

const hash=s=>createHash('sha256').update(s).digest('hex');
function pinBusiness(t) {
  configure(t);
  const key='izpk_live_automatic_business_fixture';
  Object.assign(process.env,{
    SURF_BUSINESS_PILOT_ENABLED:'true',SURF_PAID_IZIPAY_ENABLED:'true',
    IZIPAY_FLEX_PILOT_KEY:key,IZIPAY_FLEX_PILOT_SIGNING_SECRET:'izps_fixture',
    SURF_IZIPAY_BUSINESS_KEY_PIN:'v1:'+hash(key.slice(0,18)+'...'+key.slice(-4))+':'+hash(subject+'\n'+email),
  });
}

test('Pinned Business issuer requires matching reference, customer, product and automatic clearance', async t => {
  pinBusiness(t);
  const fetch=t.mock.method(global,'fetch',async()=>Response.json({result:true,data:result}));
  const check=receipt();
  await check.run();
  assert.equal(amlCleared(check.row),true);
  fetch.mock.mockImplementation(async()=>Response.json({success:true,data:{
    client_card_ref:reference,funded_from:'balance',issue_status:'issued',card_id:'fixture1',price_paid_usd:8,
  }}));
  const card=izipayPaidCard('apple-google-pay',check.row);
  await assert.rejects(card.issue(email,'live-'+'d'.repeat(32)));
  await assert.rejects(card.issue('other@example.invalid',reference));
  await assert.rejects(izipayPaidCard('virtual-card',check.row).issue(email,reference));
  await assert.rejects(izipayPaidCard('apple-google-pay',{...check.row,amlStatus:'pending'}).issue(email,reference));
  process.env.SURF_BUSINESS_AUTOMATIC='false';
  await assert.rejects(card.issue(email,reference));
  process.env.SURF_BUSINESS_AUTOMATIC='true';
  assert.equal(fetch.mock.callCount(),1);
  assert.equal((await card.issue(email,reference)).id,'fixture1');
  const [url,opts]=fetch.mock.calls[1].arguments;
  assert.equal(url,'https://izipay.me/api/v1/cards/issue');
  assert.equal(JSON.parse(opts.body).pay_currency,'balance');
  assert.equal(opts.headers['X-Idempotency-Key'],reference);
});

test('Signed reservation can only queue a second check, never replace a hold or discard signatures', async t => {
  pinBusiness(t);
  const {app,row,events,run}=receipt({amlProvider:evidence.manualProvider,amlStatus:'clear',addressIndex:1,
    openOrderKey:subject,sweepState:'waiting_gas',issuerState:'not_requested',nextCheckAt:new Date(0)});
  const at=Date.parse(row.receivedAt), owner=hash(subject+'\n'+email);
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const spki=publicKey.export({format:'der',type:'spki'}).toString('base64');
  const signature=parts=>sign('sha256',Buffer.from(JSON.stringify(parts)),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  const grant={pilot:evidence.pilotScope,reviewer:1,owner,spki,proof:signature([evidence.pilotScope,owner,1,spki])};
  Object.assign(process.env,{SURF_BUSINESS_AML_MANDATE:JSON.stringify(grant),SCORECHAIN_MODE:'off',TATUM_API_KEY:'fixture'});
  const c=evidence.mandate();
  function report(facts,offset) {
    const data={scope:evidence.scopeOf(facts),at:at+offset,decision:'pass',sanctions:hash('in'),source:hash('out'),assessment:hash('case'+offset)};
    return {...data,signature:signature([evidence.manualProvider,...Object.values(data)])};
  }
  const admission=report(evidence.admissionFacts(c,row.treasuryAddress),1);
  const sender='41'+'c'.repeat(40);
  row.amlDetails={manual:{intake:evidence.reservedIntake,admission,sender}};
  row.amlDetails.manual.transfer=report(evidence.transferFacts(c,row,sender),2);
  const prior=structuredClone(row.amlDetails);
  assert.equal(evidence.manualCleared(row),true);
  const slots={
    'payer-v1-surf-account-6':structuredClone(admission),
    'business-invoice-tron-5-v1':{reference,owner,operator:1,slug:row.productSlug,amountCents:500,network:'TRON',
      asset:'USDT',addressIndex:1,destinationHash:hash(address),treasuryHash:hash(row.treasuryAddress),issuerFeeLimitCents:800,issuerTopUpBps:200},
    'wallet-v1':{verified:true,treasury:row.treasuryAddress,xpub:'xpub-fixture',signerBackup:'fixture',signerPassword:'fixture',feeLimit:1},
  };
  app.store=()=>({get:async({key})=>slots[key]});
  const queued={documentId:'a'.repeat(32),eventKind:'aml_queued',createdAt:row.receivedAt,details:{
    ...row,overflow:false,tatumSender:'not_listed',transfers:[{id:txId,index:0,units:row.receivedUnits,at}],
  }};
  const queries={
    'api::treasury-wallet.treasury-wallet':{count:async()=>1},
    'api::live-deposit.live-deposit':{...app.db.query('api::live-deposit.live-deposit'),findMany:async()=>[row]},
    'api::payment-event.payment-event':{...app.db.query('api::payment-event.payment-event'),findMany:async()=>[queued]},
    'api::live-transfer-claim.live-transfer-claim':{findOne:async()=>null,findMany:async()=>[
      {orderReference:reference,orderSlot:reference+':deposit',transferKey:'tron-mainnet:'+txId+':0'},
    ]},
  };
  app.db={dialect:{client:'postgres'},query:name=>queries[name],transaction:async fn=>fn({trx:{raw:async()=>{}}})};
  let liveSender=sender;
  t.mock.method(global,'fetch',async url=>{
    if(url.includes('/transaction/account/')) return Response.json({transactions:[{txId}]});
    if(url.endsWith('/gettransactioninfobyid')) return Response.json({id:txId,blockNumber:1,blockTimeStamp:at,
      receipt:{result:'SUCCESS'},log:[{address:addressHex(mainnets.TRON.tokens.USDT),data:(5000000).toString(16).padStart(64,'0'),
        topics:['ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
          liveSender.slice(2).padStart(64,'0'),addressHex(address).padStart(64,'0')]}]});
    assert.equal(url,'https://extrnlapiendpoint.silencatech.com/');
    return Response.json({result:true,data:result});
  });
  const queue=(patch={})=>queueSignedBusinessCheck(app,{...row,...patch});
  for(const patch of [{amlStatus:'pending'},{paymentState:'review'},{issuerAttempts:1},{sweepTxId:txId},
    {refundTxId:txId},{priorBusinessReview:prior},{nextCheckAt:new Date(Date.now()+60000)}])
    assert.equal(await queue(patch),false);
  slots['payer-v1-surf-account-6'].decision='hold';
  assert.equal(await queue(),false);
  slots['payer-v1-surf-account-6'].decision='pass';
  queued.details.tatumSender='flagged';
  assert.equal(await queue(),false);
  queued.details.tatumSender='not_listed';
  liveSender='41'+'d'.repeat(40);
  assert.equal(await queue(),false);
  liveSender=sender;
  assert.equal(events.length,0);
  assert.equal(await queue(),true);
  assert.equal(await queue(),false);
  assert.equal(row.amlStatus,'queued');
  assert.equal(row.amlProvider,automaticBusinessProvider);
  assert.equal(row.sweepState,'waiting');
  assert.deepEqual(row.priorBusinessReview,prior);
  assert.equal(events[0].eventKind,'business_rescreen_queued');
  assert.doesNotMatch(JSON.stringify(events),/signature|priorBusinessReview/);
  assert.equal(amlCleared(row),false);
  await run();
  assert.equal(amlCleared(row),true);
  row.priorBusinessReview.manual.transfer.signature='invalid';
  assert.equal(amlCleared(row),false);
});
