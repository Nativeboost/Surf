const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {pilotCheck} = require('../dist/src/finance/izipay-pilot-check');
const middleware = require('../dist/src/middlewares/sandbox-invoice').default;

test('issuer preflight only reads signed summary endpoints, matches the complete binding, and never releases an order', async t => {
  const env = { ...process.env };
  t.after(()=>{ process.env = env; });
  const now = Date.now();
  const setting = Math.floor(now / 1000 + 300) + ':1234:800:200:150';
  Object.assign(process.env, {
    ADMIN_JWT_SECRET:'fixture-only', IZIPAY_FLEX_PILOT_KEY:'izpk_live_fixture',
    IZIPAY_FLEX_PILOT_SIGNING_SECRET:'fixture-signature', SURF_FLEX_PILOT_EMAIL:'prior@example.invalid',
    SURF_BUSINESS_PILOT_EMAIL:'business@example.invalid', SURF_BUSINESS_PILOT_SUBJECT:'surf-account-101',
    SURF_PAID_PILOT_EMAIL:'other@example.invalid', SURF_BUSINESS_PILOT_ENABLED:'false',
  });
  for (const key of ['MODE','MIN_SCORE','API_KEY']) delete process.env['SCORECHAIN_'+key];
  delete process.env.SURF_CUSTOMER_LEDGER_ENABLED;
  const old = { reference:'surf-flex-pilot-'+'a'.repeat(32), cardId:'card_fixture', frozen:false, ownerSubject:'surf-account-100' };
  const query = { findMany:async ()=>[old], count:async ()=>0 };
  const products = [{slug:'virtual-card',issuanceType:'virtual',priceUsd:'49.90'},
    {slug:'apple-google-pay',issuanceType:'apple_google_pay',priceUsd:59}];
  const app = { db:{ dialect:{client:'postgres'},query:uid=>uid==='api::card-product.card-product'
    ? {findMany:async()=>products} : query,
    connection:{raw:async sql=>{ assert.match(sql,/^SELECT/); return {rows:[{present:true}]}; }}},
    store:()=>({get:async()=>null}) };
  const calls = [];
  let denied=false;
  const row = {card_id:old.cardId, client_card_ref:old.reference, last4:'1234', cardholder_email:process.env.SURF_FLEX_PILOT_EMAIL,
    issue_status:'issued', payment_status:'paid', brand:'mastercard', is_frozen:false};
  const cards=[row];
  t.mock.method(global,'fetch',async(url,init)=>{
    calls.push({url,init});
    if (denied) return new Response('secret details',{status:403});
    if (url === 'https://api.scorechain.com/v1/blockchains')
      return Response.json([{id:'TRON',isTestnet:false,coverageType:'FULL'}]);
    const data = url.endsWith('/balance') ? {pricing:{visa_issue_usd:3, mastercard_issue_usd:8,
      mastercard_topup_commission_pct:2,topup_network_fee_by_network:{trc20:1.5}},
      limits:{max_cards_per_day:10,cards_used_today:1,rate_limit_per_min:60},account_balance:{balance_usd:12}}
      : {cards,total_pages:1,page:1,total:cards.length};
    return Response.json({success:true,data});
  });
  assert.equal(await pilotCheck(app,'',now),null);
  assert.equal(await pilotCheck(app,setting,now+310000),null);
  const route=middleware({}, {strapi:app});
  const request=(secret,value=setting)=>({path:'/internal-izipay-readiness',method:'POST',set:()=>{},get:key=>key==='X-Surf-Pilot-Setting'?value:secret});
  const bad=request('0'.repeat(64));
  await route(bad,assert.fail);
  assert.equal(bad.status,404);
  assert.equal(calls.length,0);
  const auth=createHmac('sha256',process.env.ADMIN_JWT_SECRET).update('surf-izipay-readiness-v2/'+setting).digest('hex');
  const tampered=request(auth,setting.replace('1234','1111'));
  await route(tampered,assert.fail);
  assert.equal(tampered.status,404);
  assert.equal(calls.length,0);
  const ctx=request(auth);
  await route(ctx,assert.fail);
  assert.equal(calls.filter(c => c.url.includes('/cards?')).length,1);
  assert.deepEqual(ctx.body, { balanceRead:true, cardListRead:true, priorLinked:true, noIssuerDuplicate:true,
    tronReaderReady:false,tronHistoryReady:false,ledgerEnabled:false,businessPilotOn:false,
    mailRoute:false,mailVerified:false,businessEnabled:false,topUpLimitsReady:false,scorechainConfigured:false,scorechainTronFull:false,issueConfigured:false,
    businessFundingConfigured:false,businessQuoteAvailable:false,
    keyMaskMatches:false,keyOwnerMatches:false,businessKeyBound:false,issuerHookLoaded:false,issueCapsReady:false,
    dualInvitation:false,flexListed:true,businessListed:true,invitedActive:false,invitedOther:false,
    noLocalOrders:true, invitation:true, termsMatch:true, issueFunds:true, issueQuota:true, ledgerSchema:true, receiving:false });
  const blocked = async () => { throw Error('private'); };
  const partial = await pilotCheck({db:{...app.db, connection:{raw:blocked},
    query:()=>({count:blocked,findMany:blocked})},store:app.store},setting,now);
  assert.deepEqual(partial,{...ctx.body,priorLinked:false,noLocalOrders:false,ledgerSchema:false,flexListed:false,businessListed:false});
  row.client_card_ref='unrelated';
  cards.push({...row,card_id:'card_second',issue_status:'pending',cardholder_email:process.env.SURF_BUSINESS_PILOT_EMAIL});
  process.env.SURF_PAID_PILOT_EMAIL = process.env.SURF_BUSINESS_PILOT_EMAIL;
  const conflict=await pilotCheck(app,setting,now);
  assert.equal(conflict.priorLinked,false);
  assert.equal(conflict.noIssuerDuplicate,false);
  assert.equal(conflict.dualInvitation,true);
  assert.equal(conflict.invitedOther,true);
  assert.equal(conflict.invitedActive,false);
  cards[1].issue_status='issued';
  assert.equal((await pilotCheck(app,setting,now)).invitedActive,true);
  Object.assign(process.env,{SCORECHAIN_MODE:'required',SCORECHAIN_MIN_SCORE:'85',SCORECHAIN_API_KEY:'scorechain-fixture'});
  const screened=await pilotCheck(app,setting,now);
  assert.equal(screened.scorechainTronFull,true);
  assert.equal(screened.scorechainConfigured,true);
  assert.equal(screened.businessQuoteAvailable,false);
  assert.doesNotMatch(JSON.stringify(screened),/fixture|@|secret/);
  denied=true;
  const deniedCheck=await pilotCheck(app,setting,now);
  for (const flag of ['balanceRead','cardListRead','priorLinked','termsMatch','noIssuerDuplicate']) assert.equal(deniedCheck[flag],false);
  assert.equal(deniedCheck.scorechainTronFull,false);
  assert.equal(calls.filter(c=>c.url.startsWith('https://api.scorechain.com/')).length,2);
  for (const {url,init} of calls) {
    if (url==='https://api.scorechain.com/v1/blockchains') {
      assert.equal(init.method,'GET');
      assert.equal(init.body,undefined);
      assert.deepEqual(init.headers,{'X-API-KEY':'scorechain-fixture',Accept:'application/json'});
      continue;
    }
    assert.ok(['https://izipay.me/api/v1/balance','https://izipay.me/api/v1/cards?limit=100&page=1'].includes(url));
    assert.equal(init.method,'GET');
    assert.equal(init.headers['User-Agent'],'SurfCards-IZIPAY/1.0');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer izpk_live_fixture');
    assert.match(init.headers['X-Signature'],/^[0-9a-f]{64}$/);
  }
  assert.equal(process.env.SURF_BUSINESS_PILOT_ENABLED,'false');

  // A CMS-only pin must not pass when the live Worker has not loaded it.
  denied=false;
  const {pilotMail}=await import('../cloudflare/pilot-mail.mjs');
  const {randomBytes,createHash}=require('node:crypto');
  const worker={SURF_BUSINESS_PILOT_EMAIL:process.env.SURF_BUSINESS_PILOT_EMAIL,
    SURF_BUSINESS_PILOT_SUBJECT:process.env.SURF_BUSINESS_PILOT_SUBJECT,
    SURF_PILOT_MAIL_KEY:randomBytes(32).toString('hex')};
  Object.assign(process.env,worker,{SCORECHAIN_MODE:'off',SURF_IZIPAY_MAX_TOPUP_CENTS:'10000',
    SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS:'9999',SURF_PAID_IZIPAY_TOPUP_ENABLED:'false',
    SURF_PILOT_MAIL_VERIFIED:createHash('sha256').update(worker.SURF_BUSINESS_PILOT_EMAIL).digest('hex')});
  worker.SURF_CARD_EMAIL={send:t.mock.fn()};
  const remote=global.fetch;
  global.fetch=(url,init)=>url==='http://surf-card-mail.internal/v1/code'
    ? pilotMail(new Request(url,init),worker) : remote(url,init);
  const stale=await pilotCheck(app,setting,now);
  assert.equal(stale.mailRoute,true);
  assert.equal(stale.mailVerified,false);
  assert.equal(stale.topUpLimitsReady,false);
  worker.SURF_PILOT_MAIL_VERIFIED=process.env.SURF_PILOT_MAIL_VERIFIED;
  process.env.SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS='10000';
  const staged=await pilotCheck(app,setting,now);
  assert.equal(staged.mailVerified,true);
  assert.equal(staged.topUpLimitsReady,true);
  assert.equal(staged.businessFundingConfigured,false);
  assert.equal(staged.businessQuoteAvailable,false);

  Object.assign(process.env,{TATUM_API_KEY:'fixture',SURF_CUSTOMER_LEDGER_ENABLED:'true'});
  const wallet={verified:true,xpub:'xpub-fixture',treasury:'fixture-treasury',signerBackup:'unused',signerPassword:'unused',feeLimit:1};
  const fundedApp={...app,store:()=>({get:async()=>wallet}),db:{...app.db,
    query:uid=>uid==='api::treasury-wallet.treasury-wallet'?{count:async()=>1}:app.db.query(uid)}};
  const previousFetch=global.fetch, reads=[];
  let staleBlock=false, rejectHistory=false;
  global.fetch=async(url,init)=>{
    if (!url.includes('tatum.io/')) return previousFetch(url,init);
    reads.push([new URL(url),init.method,init.body]);
    if (url.endsWith('/walletsolidity/getnowblock'))
      return Response.json({block_header:{raw_data:{number:1,timestamp:staleBlock?1:Date.now()}}});
    return rejectHistory ? new Response('private',{status:403}) : Response.json({transactions:[{transaction_id:'a'.repeat(64)}]});
  };
  const receiving=await pilotCheck(fundedApp,setting,now);
  assert.equal(receiving.receiving,true);
  assert.equal(receiving.ledgerEnabled,true);
  assert.equal(receiving.tronReaderReady,true);
  assert.equal(receiving.tronHistoryReady,true);
  assert.equal(receiving.businessQuoteAvailable,false);
  assert.doesNotMatch(JSON.stringify(receiving),/fixture|private|unused|a{64}/);
  assert.deepEqual(reads.map(([url,method,body])=>[url.pathname,method,body]),[
    ['/walletsolidity/getnowblock','POST','{}'],['/v3/tron/transaction/account/fixture-treasury/trc20','GET',undefined]]);
  assert.equal(reads[1][0].searchParams.get('onlyTo'),'true');
  assert.equal(reads[1][0].searchParams.get('onlyConfirmed'),'true');
  rejectHistory=true;
  const partialRead=await pilotCheck(fundedApp,setting,now);
  assert.equal(partialRead.tronReaderReady,true);
  assert.equal(partialRead.tronHistoryReady,false);
  staleBlock=true;
  rejectHistory=false;
  const behind=await pilotCheck(fundedApp,setting,now);
  assert.equal(behind.tronReaderReady,false);
  assert.equal(behind.tronHistoryReady,true);
  assert.equal(worker.SURF_CARD_EMAIL.send.mock.callCount(),0);
});
