// Disposable receiving keys and an isolated TronGrid fixture. No external requests or real funds.
const assert = require('node:assert/strict');
const {randomBytes,randomUUID,createHash} = require('node:crypto');
const {accountInvoices} = require('../dist/src/customer/invoice');
const {checkLiveDeposit,reconcileLiveDeposits} = require('../dist/src/finance/live-deposit');
const {reconcileTreasury,reconcileDeferredTreasury} = require('../dist/src/finance/tron-collection');
const {liveSales} = require('../dist/src/finance/manual-activation');
const {setupReceivingWallet,walletStatus,receivingConfig} = require('../dist/src/finance/receiving-wallet');
const {addressHex} = require('../dist/src/finance/nile');
const {mainnets} = require('../dist/src/finance/custody');
const {receiptTransfers} = require('../dist/src/finance/tron-mainnet');
const fixture=require('./nile-derivation.cjs');
const topic='ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const nonce=()=>randomUUID().replaceAll('-','');

module.exports=async function testIntake(app) {
  const {withinBusinessLimits} = require('../dist/src/finance/live-card-topup');
  for (const [gross,used,expected] of [
    [499,0,false],[500,0,true],[50000,150000,true],[50001,0,false],
    [50000,150001,false],[2500,197500,true],[2500,197501,false],
    [500,-1,false],[500,NaN,false],[500.1,0,false],
  ]) assert.equal(withinBusinessLimits(gross,used),expected);
  const hasLedger = app.db.dialect.client === 'postgres';
  const business = process.argv.includes('--business-pilot');
  const direct = process.argv.includes('--direct');
  if (direct) assert.ok(business && process.argv.includes('--manual-review'));
  const owner={subject:'surf-account-164',email:'pilot@example.test'};
  if (business) assert.ok(hasLedger, 'Business must use the isolated Postgres fixture');
  const pinKey = () => {
    delete process.env.IZIPAY_FLEX_ISSUE_KEY;
    delete process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET;
    const hash = s => createHash('sha256').update(s).digest('hex');
    Object.assign(process.env,{
      IZIPAY_FLEX_PILOT_KEY:'izpk_live_abcd1234_fixture_1234',
      IZIPAY_FLEX_PILOT_SIGNING_SECRET:'izps_fixture',
      SURF_IZIPAY_BUSINESS_KEY_PIN:'v1:'+hash('izpk_live_abcd1234...1234')+':'+hash(owner.subject+'\n'+owner.email),
    });
  };
  const issuePrice = business ? 500 : 4990;
  const initialBalance = business ? 0 : 1045;
  const load = business ? {gross:2500,fee:88,credit:2412,provider:2614} : {gross:2000,fee:60,credit:1940,provider:1980};
  const users=app.db.query('plugin::users-permissions.user');
  const recipient=await users.create({data:{documentId:nonce(),username:'gift-fixture',email:'other@example.test',confirmed:true,blocked:false}});
  const other={subject:'surf-account-'+recipient.id,email:recipient.email};
  const store=app.db.query('api::live-deposit.live-deposit');
  const pool=app.db.query('api::treasury-wallet.treasury-wallet');
  const treasury=fixture.addresses[0];
  const flex={slug:'virtual-card',quantity:1,quotedCents:4990,nonce:nonce()};
  const input=business ? {...flex,slug:'apple-google-pay',quotedCents:issuePrice} : flex;
  const original=global.fetch;
  const scored = [];
  const scorechain = require('./scorechain-fixture.cjs');
  const storeSettings=app.store({type:'core',name:'surf-mainnet-receiving'});
  try {
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidFlexPriceUsd,null);
    await assert.rejects(accountInvoices(app,owner,'live-tron',input));
    process.env.TATUM_API_KEY='fixture';
    await pool.create({data:{documentId:nonce(),poolRef:'LIVE-FIXTURE',network:'TRON',asset:'USDT',publicAddress:treasury,active:true,addressSource:'trust_wallet'}});
    const password=randomBytes(32).toString('base64');
    const {backup}=await setupReceivingWallet(app,'create',{treasury,password,feeLimit:1000000});
    assert.ok(JSON.parse(Buffer.from(backup,'base64')).crypto.ciphertext);
    assert.equal(await receivingConfig(app),null);
    assert.equal((await setupReceivingWallet(app,'backup',{})).backup,backup);
    await assert.rejects(setupReceivingWallet(app,'verify',{backup,password:'incorrect but long enough'}));
    await setupReceivingWallet(app,'verify',{backup,password});
    const status=await walletStatus(app);
    assert.equal(status.verified,true);assert.equal(Object.keys(status.addresses).length,6);
    assert.equal(status.addresses.BASE,status.addresses.ETHEREUM);assert.notEqual(status.addresses.TRON,treasury);
    Object.assign(process.env,{
      SURF_PAID_IZIPAY_ENABLED:'true',SURF_PAID_PILOT_EMAIL:owner.email,IZIPAY_FLEX_ISSUE_KEY:'izpk_live_fixture',
      IZIPAY_FLEX_ISSUE_SIGNING_SECRET:'fixture-signing',SURF_IZIPAY_MAX_ISSUE_CENTS:'300',
      SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS:'600',IZIPAY_FLEX_WEBHOOK_SECRET:'webhook-fixture',
    });
    assert.equal((await accountInvoices(app,other,'portfolio',{})).paidFlexPriceUsd,null);
    if (business) {
      Object.assign(process.env, {
        SURF_PAID_PILOT_EMAIL:other.email, SURF_BUSINESS_PILOT_SUBJECT:owner.subject,
        SURF_BUSINESS_PILOT_EMAIL:owner.email, SURF_PAID_IZIPAY_TOPUP_ENABLED:'true',
        SURF_IZIPAY_MAX_TOPUP_CENTS:business?'20000':'2500', SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS:business?'50000':'4000',
      });
      const summary = buyer => accountInvoices(app,buyer,'portfolio',{view:'summary'});
      const { pilotProduct } = require('../dist/src/finance/paid-card-policy');
      const testActions = ['create','nile','simulate','fund','test-card-details','card-name','card-status'];
      const stranger = {subject:'surf-account-455',email:'ordinary@example.test'};
      assert.equal((await summary(stranger)).businessInvitation,undefined);
      const originalMode = process.env.SURF_PROVIDER_MODE;
      try {
        for (const mode of ['live','demo','']) {
          process.env.SURF_PROVIDER_MODE=mode;
          const ordinary=await summary(stranger);
          assert.equal(ordinary.sandboxFlexCheckout,false);
          assert.equal(ordinary.businessInvitation,undefined);
          assert.equal(ordinary.paidBusinessPriceUsd,undefined);
          for (const action of testActions) assert.equal(await accountInvoices(app,stranger,action,input),null);
        }
      } finally { process.env.SURF_PROVIDER_MODE=originalMode; }
      process.env.SURF_BUSINESS_PILOT_ENABLED='true';
      delete process.env.SURF_BUSINESS_PILOT_SUBJECT;
      process.env.SURF_BUSINESS_PILOT_EMAIL=owner.email.toUpperCase();
      const pending=await summary(owner);
      assert.equal(pending.liveOnly,true);
      assert.equal(pending.sandboxFlexCheckout,false);
      assert.deepEqual(pending.businessInvitation,{priceUsd:5,accountRef:owner.subject});
      assert.equal(pending.paidBusinessPriceUsd,null);
      assert.equal(pilotProduct(app,owner),null);
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      for (const action of testActions) assert.equal(await accountInvoices(app,owner,action,input),null);
      process.env.SURF_BUSINESS_PILOT_EMAIL=owner.email;
      process.env.SURF_BUSINESS_PILOT_SUBJECT=owner.subject;
      // Both choices can be reviewed before payments are enabled.
      process.env.SURF_PAID_PILOT_EMAIL=owner.email;
      process.env.SURF_BUSINESS_PILOT_ENABLED='false';
      for (const buyer of [owner,{...owner,email:owner.email.toUpperCase()}]) {
        const pendingOwner=await summary(buyer);
        assert.deepEqual(pendingOwner.businessInvitation,{priceUsd:5,accountRef:owner.subject});
        assert.equal(pendingOwner.paidBusinessPriceUsd,null);
        assert.equal(pendingOwner.paidFlexPriceUsd,null);
        assert.equal(pendingOwner.pendingFlexPriceUsd,buyer.email === owner.email ? 49.90 : null);
        await assert.rejects(accountInvoices(app,buyer,'live-tron',flex));
        assert.equal(pilotProduct(app,buyer),null);
        await assert.rejects(accountInvoices(app,buyer,'live-tron',{...input,quotedCents:500}));
      }
      process.env.SURF_BUSINESS_PILOT_ENABLED='true';
      for (const mismatch of [{...owner,email:stranger.email},{...owner,subject:stranger.subject}]) {
        const profile=await summary(mismatch);
        assert.equal(profile.liveOnly,true);
        assert.equal(profile.businessInvitation,null);
        assert.equal(profile.pendingFlexPriceUsd,null);
        assert.equal(pilotProduct(app,mismatch,flex.slug),null);
        assert.equal(profile.paidBusinessPriceUsd,null);
        assert.equal(pilotProduct(app,mismatch),null);
      }
      process.env.SURF_PAID_PILOT_EMAIL=other.email;
      delete process.env.SURF_BUSINESS_PILOT_ENABLED;
      const safe=await summary(owner);
      assert.equal(safe.businessInvitation.priceUsd,5);
      console.log('PASS: production rejects simulator and Nile, pending invitation cannot authorize live checkout');
      assert.equal(safe.liveOnly,true);
      assert.equal(safe.paidBusinessPriceUsd,null);
      assert.deepEqual(safe.cards,[]);
      assert.deepEqual((await accountInvoices(app,owner,'portfolio',{view:'history'})).items,[]);
      for (const a of ['create','nile','simulate','fund','test-card-details','card-name','card-status'])
        assert.equal(await accountInvoices(app,owner,a,input),null);
    }
    const cfg=await receivingConfig(app);
    const derive=require('../dist/src/finance/tron-public-address').deriveTronAddress;
    const head={number:300,timestamp:Date.now(),version:32,parentHash:'b'.repeat(64),txTrieRoot:'c'.repeat(64),witness_address:'41'+'d'.repeat(40)};
    const headerBytes = require('protobufjs').Writer.create().uint32(8).int64(head.timestamp)
      .uint32(18).bytes(Buffer.from(head.txTrieRoot,'hex')).uint32(26).bytes(Buffer.from(head.parentHash,'hex'))
      .uint32(56).int64(head.number).uint32(74).bytes(Buffer.from(head.witness_address,'hex')).uint32(80).int32(head.version).finish();
    const blockID='000000000000012c'+createHash('sha256').update(headerBytes).digest('hex').slice(16);
    let inboxId='a'.repeat(64);
    let row, showIncoming=false, showOutgoing=false,wrongSender=false, treasuryTx, signed, broadcasts=0, amount=issuePrice*10000;
    let gas=!direct, tatumUnavailable=false, resourceChecks=0, unexpectedChecks=0;
    let exhausted=false, gridReads=0;
    let addressChecks=0, deferAddress=false;
    let postCount=0, balanceDebits=0, issuedReference;
    const issuedId = 'card_paid_fixture';
    let unavailableList = false;
    let showIssuerCard = false, failedOrder, failAt, refundId;
    let walletRequests = 0;
    let topupPosts = 0, dropTopupResponse = false, topupOrder;
    let fixtureCardCents = initialBalance, businessCost = 6;
    let liquidity = 59, networkFee = 0.10, priorCard = null;
    let fixtureObservation = Date.now();
    const fundingReceipts = new Map();
    const isoUtc = time => new Date(time).toISOString().slice(0,19).replace('T',' ');
    const failedCardId='card_failed_fixture';
    const payer=fixture.addresses[3];
    const addressLookups=[];
    let addressResponse=()=>Response.json({status:'valid'});

    global.fetch=async(url,init)=>{
      if (url === 'https://api.scorechain.com/v1/scoringAnalysis') {
        assert.equal(init.headers['X-API-KEY'],'scorechain-fixture');
        assert.deepEqual(JSON.parse(init.body),scorechain.request(inboxId));
        scored.push(inboxId);
        return Response.json(scorechain.analysis(inboxId));
      }
      if (new URL(url).origin==='https://izipay.me') {
        const path = new URL(url).pathname;
        const pinned = !!process.env.SURF_IZIPAY_BUSINESS_KEY_PIN;
        assert.equal(init.headers.Authorization,pinned?'Bearer izpk_live_abcd1234_fixture_1234':'Bearer izpk_live_fixture');
        if (path.endsWith('/balance')) return Response.json({success:true,data:{
          account_balance:{balance_usd:liquidity},pricing:{mastercard_issue_usd:businessCost,mastercard_topup_commission_pct:2,visa_issue_usd:3,visa_topup_commission_pct:1.5,topup_network_fee_by_network:{trc20:networkFee}},limits:{max_cards_per_day:50,cards_used_today:0},
        }});
        if (path === '/api/v1/cards/'+issuedId+'/apple-pay-code') {
          assert.equal(init.method,'POST');
          assert.equal(init.body,'');
          const expected = require('node:crypto').createHmac('sha256',pinned?'izps_fixture':'fixture-signing')
            .update([init.headers['X-Timestamp'],'POST',path,''].join('\n')).digest('hex');
          assert.equal(init.headers['X-Signature'],expected);
          walletRequests++;
          return Response.json({success:true,data:{card_id:issuedId,status:'armed',expires_in:600}});
        }
        if (path === '/api/v1/cards/'+issuedId+'/topup') {
          assert.equal(init.headers['X-Idempotency-Key'],topupOrder.reference);
          assert.deepEqual(JSON.parse(init.body),{amount:load.provider/100,pay_currency:'balance',network:'trc20'});
          const id = 'BAL_fixture_'+(++topupPosts);
          const created = Date.now();
          fundingReceipts.set(id,{topup_id:id,card_id:issuedId,status:'credited',amount_usd:load.provider/100,amount_on_card:load.credit/100,
            funded_from:'balance',created_at:isoUtc(created),credited_at:isoUtc(created)});
          fixtureCardCents += load.credit;
          fixtureObservation = Math.max(fixtureObservation + 1000, created + 1000);
          if (dropTopupResponse) throw Error('Fixture lost the response after accepting the top-up');
          return Response.json({success:true,data:fundingReceipts.get(id)});
        }
        if (path.startsWith('/api/v1/topups/')) {
          const receipt = fundingReceipts.get(path.split('/').pop());
          assert.ok(receipt);
          return Response.json({success:true,data:receipt});
        }
        if (path.endsWith('/cards/issue')) {
          postCount++;
          const body=JSON.parse(init.body);
          assert.equal(init.headers['X-Idempotency-Key'],body.client_card_ref);
          assert.equal(body.card_type,business && body.cardholder_email === owner.email ? 'mastercard_applepay' : 'mastercard_online');
          assert.equal(body.pay_currency,'balance');
          if (body.client_card_ref===failedOrder?.reference) {
            assert.equal(body.cardholder_email,other.email);
            return Response.json({success:true,data:{card_id:failedCardId,client_card_ref:failedOrder.reference,
              funded_from:'balance',issue_status:'paid_pending_issue',price_paid_usd:3}});
          }
          assert.equal(body.cardholder_email,owner.email);
          if (!issuedReference) { issuedReference=body.client_card_ref; balanceDebits++; }
          assert.equal(body.client_card_ref,issuedReference);
          if (postCount===1) throw Error('Fixture timed out after accepting the request');
          return Response.json({success:true,data:{card_id:issuedId,duplicate:true}});
        }
        if (business && path.endsWith('/cards') && !issuedReference) {
          const cards = priorCard ? [priorCard] : [];
          return Response.json({success:true,data:{page:1,total_pages:1,total:cards.length,cards}});
        }
        if (path.endsWith('/cards') && unavailableList)
          return Response.json({error:'fixture-private-upstream-message'}, {status:503});
        if (path.endsWith('/cards')) return Response.json({success:true,data:{cards:showIssuerCard ? [{
          card_id:issuedId,client_card_ref:issuedReference,cardholder_email:owner.email,
        }] : []}});
        if (path==='/api/v1/cards/'+failedCardId) return Response.json({success:true,data:{card_id:failedCardId,
          client_card_ref:failedOrder.reference,cardholder_email:other.email,
          issue_status:failAt?'failed':'paid_pending_issue'}});
        assert.equal(path,'/api/v1/cards/'+issuedId);
        return Response.json({success:true,data:{card_id:issuedId,client_card_ref:issuedReference,
          cardholder_email:owner.email,issue_status:'issued',payment_status:'paid',price_paid_usd:business?businessCost:3,
          card:{last4:'1234',brand:'mastercard',is_frozen:false,number:business ? '5240000000001234' : '5378000000001234',cvv:'456',exp_month:'08',exp_year:'2030',
             balance:fixtureCardCents / 100,pending_topup:0,balance_source:'live',balance_synced_at:isoUtc(fixtureObservation)},
        }});
      }
      if (new URL(url).origin==='https://extrnlapiendpoint.silencatech.com') {
        unexpectedChecks++;
        assert.fail('New IZIPAY invoices must never contact AMLBot');
      }
      const path=new URL(url).pathname,body=init.body&&JSON.parse(init.body);
      if (new URL(url).origin==='https://api.trongrid.io') {
        assert.ok(direct && exhausted);
        assert.equal(init.redirect,'error');
        assert.equal(init.headers?.['x-api-key'],undefined);
        gridReads++;
        if (init.method==='GET') {
          assert.equal(path,'/v1/accounts/'+row.address+'/transactions/trc20');
          return Response.json({success:true,meta:{at:Date.now(),page_size:1},data:[{
            type:'Transfer',transaction_id:inboxId,from:payer,to:row.address,value:String(amount),
            block_timestamp:Date.parse(row.openedAt)+1,token_info:{address:mainnets.TRON.tokens.USDT,decimals:6},
          }]});
        }
        assert.equal(path,'/walletsolidity/gettransactioninfobyid');
        assert.deepEqual(body,{value:inboxId});
      } else {
        assert.equal(init.headers['x-api-key'],'fixture');
        assert.equal(new URL(url).origin,path.startsWith('/v3/') ?
          'https://api.tatum.io' : 'https://tron-mainnet.gateway.tatum.io');
        if (exhausted && path.endsWith('/trc20')) return new Response(null,{status:402});
      }
      if (path.startsWith('/v3/security/address/')) {
        addressLookups.push({url,method:init.method,redirect:init.redirect});
        return addressResponse();
      }
      if(path.endsWith('/getnowblock'))return Response.json({blockID,block_header:{raw_data:head}});
      if(path.endsWith('/trc20')) {
        const params=new URL(url).searchParams;
        assert.equal(params.get('onlyConfirmed'),'true');
        assert.equal(params.get('contractAddress'),mainnets.TRON.tokens.USDT);
        if(params.get('minTimestamp')==='0'){
          addressChecks++;
          if (deferAddress) throw new Error('Fixture address history unavailable');
          return Response.json({transactions:[]});
        }
        if(tatumUnavailable)throw new Error('Fixture history timed out');
        const outbound=new URL(url).searchParams.has('onlyFrom');
        return Response.json({transactions:(outbound?showOutgoing:showIncoming)?[{type:'Transfer',
          to:outbound?treasury:row.address,transaction_id:outbound?treasuryTx:inboxId}]:[]});
      }
      if(path.endsWith('/getaccountresource') || path.endsWith('/getaccount')) resourceChecks++;
      if(path.endsWith('/getaccountresource'))return Response.json({});
      if(path.endsWith('/getaccount'))return Response.json({address:row.address,balance:gas?50000000:0});
      if(path.endsWith('/broadcasttransaction')){
        broadcasts++;if(signed)assert.deepEqual(body,signed);signed=body;treasuryTx=body.txID;
        assert.equal(signed.raw_data.contract[0].type,'TriggerSmartContract');
        const params=signed.raw_data.contract[0].parameter.value;
        assert.equal(params.data,'a9059cbb'+addressHex(treasury).padStart(64,'0')+amount.toString(16).padStart(64,'0'));
        return Response.json({result:true});
      }
      if(path.endsWith('/gettransactioninfobyid')) {
        if (body.value===refundId) return Response.json({id:refundId,receipt:{result:'SUCCESS'},blockNumber:300,
          blockTimeStamp:failAt+1000,log:[{address:addressHex(mainnets.TRON.tokens.USDT),
            topics:[topic,addressHex(treasury).padStart(64,'0'),addressHex(payer).padStart(64,'0')],data:amount.toString(16).padStart(64,'0')}]});
        const outgoing=body.value!==inboxId;
        const from=outgoing&&!wrongSender?row.address:payer,to=outgoing?treasury:row.address;
        return Response.json({id:body.value,receipt:{result:'SUCCESS'},blockNumber:300,blockTimeStamp:Date.parse(row.openedAt)+(outgoing?10:1),
          log:[{address:addressHex(mainnets.TRON.tokens.USDT),topics:[topic,addressHex(from).padStart(64,'0'),addressHex(to).padStart(64,'0')],
            data:amount.toString(16).padStart(64,'0')}]});
      }
      throw Error('Unexpected HTTP request');
    };
    const {scheduleLiveDeposits,screeningStatus}=require('../dist/src/finance/deposit-scheduler');
    assert.equal(app.cron.jobs.some(j=>j.name==='surfLiveDeposits'),false);
    process.env.SURF_LIVE_SCHEDULER='strapi';
    scheduleLiveDeposits(app);
    const job=app.cron.jobs.find(j=>j.name==='surfLiveDeposits');
    assert.equal(job.options.rule,'*/2 * * * *');
    job.job.pause(); // Advance the real Strapi task manually, independent of wall time.
    process.env.AMLBOT_ENABLED='true';
    delete process.env.AMLBOT_ACCESS_KEY;
    await job.job.invoke();
    assert.equal(screeningStatus().lastCompletedAt,null);
    assert.equal(screeningStatus().required,true);
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidFlexPriceUsd,null);
    await assert.rejects(accountInvoices(app,owner,'live-tron',input),/checkout unavailable/);
    assert.equal(await store.count({}),0);
    process.env.AMLBOT_ENABLED='false';
    process.env.AMLBOT_ACCESS_ID='99';
    process.env.AMLBOT_ACCESS_KEY='example-key';
    process.env.AMLBOT_REVIEW_PERCENT='60';
    await job.job.invoke();
    assert.equal(screeningStatus().lastCompletedAt,null);
    await assert.rejects(accountInvoices(app,owner,'live-tron',input),/checkout unavailable/);
    process.env.AMLBOT_ENABLED='true';
    // Complete AMLBot credentials must not unlock new payments without Scorechain.
    await assert.rejects(accountInvoices(app,owner,'live-tron',input),/checkout unavailable/);
    for (const key of ['ENABLED','ACCESS_ID','ACCESS_KEY','REVIEW_PERCENT']) delete process.env['AMLBOT_'+key];
    Object.assign(process.env,{SCORECHAIN_MODE:'required',SCORECHAIN_MIN_SCORE:'85',SCORECHAIN_API_KEY:'scorechain-fixture'});
    if (business) {
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SURF_BUSINESS_PILOT_ENABLED='true';
      // An existing pilot DB still enforces the old fixed load. Exercise restart too.
      await app.db.connection.raw("ALTER TABLE surf_live_tron_deposits ADD CONSTRAINT surf_business_pilot_load_amount CHECK (checkout_kind <> 'izipay_topup' OR product_slug <> 'apple-google-pay' OR total_cents = 2500)");
      const { protectPaidOrderStates } = require('../dist/src/finance/paid-card-policy');
      await protectPaidOrderStates(app);
      await protectPaidOrderStates(app);
      process.env.SURF_CARD_SMTP_URL='smtps://fixture:fixture@mail.example.invalid';
      process.env.SURF_CARD_MAIL_FROM='surf@pilot.invalid';
      await assert.rejects(accountInvoices(app,owner,'live-tron',input)); // Provider fee over ceiling
      businessCost=8;
      networkFee=1.50;
      Object.assign(process.env,{SURF_IZIPAY_MAX_ISSUE_CENTS:'800', SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS:'1600'});
      delete process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS;
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS='299';
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS='300';
      delete process.env.SURF_CARD_MAIL_FROM;
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SURF_CARD_MAIL_FROM='surf@pilot.invalid';
      liquidity=7.99;
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      liquidity=8; // No speculative charge or balance requirement for a future load.
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidBusinessPriceUsd,5);
      liquidity=250;
      priorCard={card_id:'card_unlinked',cardholder_email:owner.email.toUpperCase(),issue_status:'paid_pending_issue'};
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      priorCard={...priorCard,issue_status:'issued',last4:'1111'};
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      priorCard=null;
      assert.equal(postCount,0);
      console.log('PASS: no invoice or issue when liquidity, fees or existing IZIPAY orders block the Business pilot');
      await assert.rejects(accountInvoices(app,owner,'live-tron',flex));
      await assert.rejects(accountInvoices(app,other,'live-tron',input));
      await assert.rejects(accountInvoices(app,{...owner,email:other.email},'live-tron',input));
      await assert.rejects(accountInvoices(app,{...owner,subject:other.subject},'live-tron',input));
      Object.assign(process.env,{SCORECHAIN_MODE:'required',SCORECHAIN_MIN_SCORE:'85'});
      delete process.env.SCORECHAIN_API_KEY;
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidBusinessPriceUsd,null);
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SCORECHAIN_API_KEY='scorechain-fixture';
      const ready=await accountInvoices(app,owner,'portfolio',{});
      assert.equal(ready.paidBusinessPriceUsd,5);
      assert.equal(ready.businessInvitation,null);
      assert.equal(ready.paidFlexPriceUsd,null);
      process.env.SURF_PAID_PILOT_EMAIL=owner.email;
      const dual=await accountInvoices(app,owner,'portfolio',{view:'summary'});
      assert.equal(Number(dual.paidFlexPriceUsd),49.90);
      assert.equal(dual.paidBusinessPriceUsd,5);
      assert.equal(dual.pendingFlexPriceUsd,null);
      await assert.rejects(accountInvoices(app,owner,'live-tron',{...flex,quotedCents:500}));
      priorCard={card_id:'card_unlinked',cardholder_email:owner.email,issue_status:'paid_pending_issue'};
      await assert.rejects(accountInvoices(app,owner,'live-tron',flex));
      priorCard=null;
      process.env.SURF_PAID_PILOT_EMAIL=other.email;
      delete process.env.SURF_PAID_IZIPAY_TOPUP_ENABLED;
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidBusinessPriceUsd,null);
      pinKey();
      await assert.rejects(accountInvoices(app,other,'live-tron',flex));
      await assert.rejects(accountInvoices(app,other,'live-tron',input));
      const limit=process.env.SURF_IZIPAY_MAX_TOPUP_CENTS;
      delete process.env.SURF_IZIPAY_MAX_TOPUP_CENTS;
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SURF_IZIPAY_MAX_TOPUP_CENTS=limit;
      process.env.SURF_PAID_IZIPAY_ENABLED='false';
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      process.env.SURF_PAID_IZIPAY_ENABLED='true';
      process.env.SCORECHAIN_MODE='off';
      await assert.rejects(accountInvoices(app,owner,'live-tron',input));
      assert.equal(postCount,0);
      process.env.SCORECHAIN_MODE='required';
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidBusinessPriceUsd,5);
      await assert.rejects(accountInvoices(app,owner,'live-tron',{...input,quotedCents:5900}));
      assert.equal(await store.count({}),0);
    } else assert.equal(Number((await accountInvoices(app,owner,'portfolio',{})).paidFlexPriceUsd),49.90);
    await assert.rejects(accountInvoices(app,owner,'live-tron',{...input,quotedCents:100}));
    await assert.rejects(accountInvoices(app,owner,'live-tron',{...input,quantity:2}));
    const manual = business && process.argv.includes('--manual-review')
      ? await require('./manual-business-review.cjs')(app,owner,other,input) : null;
    const initialChecks=addressChecks;
    deferAddress=!!manual;
    const order=await accountInvoices(app,owner,'live-tron',{...input,issuerProvider:'usdtcryptocard'});
    assert.deepEqual(Object.keys(order),['reference']);
    deferAddress=false;
    assert.deepEqual(await accountInvoices(app,owner,'live-tron',input),order);
    assert.deepEqual(await accountInvoices(app,owner,'live-tron',{...input,nonce:nonce()}),order);
    assert.equal(await accountInvoices(app,other,'view',order),null);
    await assert.rejects(accountInvoices(app,owner,'activate',order),/Invalid reference/);
    row=await store.findOne({where:order});
    assert.equal(row.issuerProvider,'izipay');
    if (business) {
      assert.equal(row.totalCents,500);
      assert.equal(row.issuerFeeLimitCents,800);
      assert.equal(row.surfSubsidyCents,300);
      await assert.rejects(app.db.connection('surf_live_tron_deposits').where({id:row.id})
        .update({surf_subsidy_cents:301}), /surf_business_subsidy_v1/);
    }
    if (app.db.dialect.client==='postgres')
      await assert.rejects(app.db.connection('surf_live_tron_deposits')
        .where({id:row.id}).update({issuer_state:'issuing'}),/surf_paid_izipay_evidence_(check|v2|v3|v4|v5)/);
    assert.equal(row.address,(await derive(cfg.xpub,1)).address);assert.equal(row.treasuryAddress,treasury);
    assert.equal(addressChecks-initialChecks,business ? 1 : 0);
    if (!business || manual) {
      const allocatingInvoice=await accountInvoices(app,owner,'view',order);
      assert.equal(allocatingInvoice.address,null);
      assert.equal(allocatingInvoice.qr,undefined);
      if (manual) await store.update({where:order,data:{nextCheckAt:new Date(0)}});
      await checkLiveDeposit(app,row);
    } else assert.equal(row.paymentState,'awaiting');
    row=await store.findOne({where:order});
    const openedInvoice=await accountInvoices(app,owner,'view',order);
    assert.equal(openedInvoice.productSlug,input.slug);
    assert.equal(openedInvoice.address,row.address);
    assert.notEqual(openedInvoice.address,treasury);
    assert.match(openedInvoice.qr,/^data:image\/svg\+xml;base64,/);
    const svg=Buffer.from(openedInvoice.qr.split(',')[1],'base64');
    for (const width of [112,148]) {
      const bytes=await require('sharp')(svg,{density:240}).resize(width,width).ensureAlpha().raw().toBuffer();
      assert.equal(require('jsqr')(new Uint8ClampedArray(bytes),width,width)?.data,row.address);
    }
    assert.equal(receiptTransfers({id:inboxId,receipt:{result:'FAILED'}},inboxId,row.address).length,0);
    showIncoming=true;
    tatumUnavailable=true;
    await store.update({where:order,data:{nextCheckAt:new Date(0)}});
    await assert.rejects(checkLiveDeposit(app,row),/timed out/);
    assert.equal((await store.findOne({where:order})).paymentState,'awaiting');
    assert.equal(postCount,0);
    tatumUnavailable=false;
    await store.update({where:order,data:{nextCheckAt:new Date(0)}});
    assert.equal(addressLookups.length,0);
    if (business) {
      const rollback = new Error('rollback held fixture');
      for (const [result,response] of [
        ['flagged',()=>Response.json({status:'invalid',address:payer,source:'private-test-source'})],
        ['unavailable',()=>Response.json({status:'valid',address:row.address})],
        ['unavailable',()=>Response.json({status:'valid',sanctions:{}})],
        ['unavailable',()=>Response.json({})],
        ['unavailable',()=>Response.json({status:'valid'},{status:202})],
        ['unavailable',()=>new Response('quota',{status:429})],
        ['unavailable',()=>{throw Error('Tatum timeout');}],
      ]) {
        addressResponse=response;
        await assert.rejects(app.db.transaction(async({trx})=>{
          await checkLiveDeposit(app,row);
          const held=await store.findOne({where:order});
          assert.equal(held.paymentState,'review');
          assert.equal(held.paymentReviewReason,'tatum_sender_'+result);
          assert.equal(held.sweepState,'review');
          assert.equal(held.amlStatus,'review');
          assert.equal(held.issuerState,'not_requested');
          assert.equal(held.nextCheckAt,null);
          const customer=await accountInvoices(app,owner,'view',order);
          assert.equal(customer.address,null);
          assert.equal(customer.reviewReason,'payment_review');
          assert.doesNotMatch(JSON.stringify(customer),/tatum|flagged|private-test-source/i);
          const entries=await trx.withSchema('surf_customer_ledger').table('movements')
            .where({order_ref:order.reference,kind:'deposit'});
          assert.equal(entries.length,1);
          assert.equal(entries[0].credit_account,'customer_deposit_hold');
          const event=await app.db.query('api::payment-event.payment-event').findOne({
            where:{reference:order.reference,eventKind:'tatum_sender_hold'},
          });
          assert.equal(event.details.tatumSender,result);
          assert.ok(!JSON.stringify(event.details).includes(payer));
          assert.ok(!JSON.stringify(event.details).includes('private-test-source'));
          await checkLiveDeposit(app,row);
          assert.equal(addressLookups.length,1);
          assert.equal(broadcasts,0);
          assert.equal(postCount,0);
          throw rollback;
        }),e=>e===rollback);
        addressLookups.length=0;
      }
      addressResponse=()=>Response.json(manual ? {status:'valid'} : {status:'valid',address:payer});
    }
    await Promise.all([checkLiveDeposit(app,row),checkLiveDeposit(app,row)]);
    assert.deepEqual(addressLookups,business ? [{
      url:'https://api.tatum.io/v3/security/address/'+payer,method:'GET',redirect:'error',
    }] : []);
    row=await store.findOne({where:order});
    assert.equal(row.paymentState,'received');assert.equal(row.txId,inboxId);assert.equal(row.paidAt,null);
    if (manual) {
      row = await manual(row,payer);
      assert.equal(broadcasts,0);
      assert.equal(postCount,0);
    } else {
      assert.equal(row.amlStatus,'queued');
      assert.equal(row.amlProvider,'scorechain');
      assert.equal(row.scorechainMinimum,85);
      if (hasLedger) await assert.rejects(app.db.connection('surf_live_tron_deposits').where({id:row.id})
        .update({scorechain_minimum:null}), /surf_izipay_aml_v[23]/);
      assert.equal(scored.length,0);
      process.env.SCORECHAIN_MIN_SCORE='95'; // Changing policy cannot mutate an existing invoice.
      assert.equal(Date.parse(row.nextCheckAt)-Date.parse(row.receivedAt),300000);
      assert.equal(screeningStatus().threshold,null);
      assert.doesNotMatch(JSON.stringify(screeningStatus()),/example-key|accessId|ACCESS_KEY/);
      await reconcileLiveDeposits(app);
      assert.equal(scored.length,0);
      await assert.rejects(accountInvoices(app,owner,'activate',order),/Invalid reference/);
      assert.equal((await liveSales(app,1)).paidCents,0);
      const tick=async()=>{
        await store.update({where:order,data:{nextCheckAt:new Date(0)}});
        await Promise.all([job.job.invoke(),job.job.invoke()]);
        assert.ok(screeningStatus().lastCompletedAt);
        assert.equal(screeningStatus().failed,false);
        return store.findOne({where:order});
      };
      const pending=await accountInvoices(app,owner,'view',order);
      assert.equal(pending.state,'aml_pending');
      assert.doesNotMatch(JSON.stringify(pending),/amlDetails|riskscore|example-key|amlStatus|scorechain/i);
      await reconcileTreasury(app,row);
      assert.equal(broadcasts,0);
      row=await tick();
      assert.equal(row.amlStatus,'clear');
      assert.deepEqual(scored,[inboxId]);
      assert.equal(row.amlDetails.scorechain.minimum,85);
      assert.equal(row.amlDetails.uid,undefined);
      process.env.SCORECHAIN_MIN_SCORE='85';
      if (business) {
        const {amlCleared} = require('../dist/src/finance/amlbot');
        assert.ok(amlCleared(row));
        const missing = {...row,amlDetails:{...row.amlDetails,scorechain:undefined}};
        assert.equal(amlCleared(missing),false);
        await reconcileTreasury(app,missing);
        assert.equal(broadcasts,0);
      }
    }
    app.cron.remove('surfLiveDeposits');
    delete process.env.SURF_LIVE_SCHEDULER;
    delete process.env.AMLBOT_ENABLED;
    console.log('PASS: standalone Strapi AML cron, missing credentials and concurrent ticks');
    assert.equal(scored.length,manual?0:1);
    assert.equal((await accountInvoices(app,owner,'view',order)).state,'treasury_pending');
    assert.equal((await liveSales(app,1)).paidCents,0);
    assert.equal(postCount,0);
    const collect=async()=>{
      await store.update({where:order,data:{nextCheckAt:new Date(0)}});
      await reconcileTreasury(app,await store.findOne({where:order}));
    };
    const signedReview=row.amlDetails;
    if (direct) {
      // Enable only after the two signed decisions. The same receipt must
      // settle from both a fresh wait and a pre-existing wait for gas.
      process.env.SURF_BUSINESS_DIRECT_ISSUE='true';
      assert.equal(row.sweepState,'waiting');
      const rollback=new Error('rollback fresh signed receipt');
      await assert.rejects(app.db.transaction(async()=>{
        await collect();
        assert.equal((await store.findOne({where:order})).sweepState,'custody');
        throw rollback;
      }),error=>error===rollback);
      process.env.SURF_BUSINESS_DIRECT_ISSUE='verify';
      await store.update({where:order,data:{sweepState:'waiting_gas'}});
      exhausted=true;
      await collect();
      exhausted=false;
      assert.equal(gridReads,2);
      const verified=await app.db.query('api::payment-event.payment-event').findOne({
        where:{reference:order.reference,eventKind:'business_received'},
      });
      assert.equal(verified.details.source,'trongrid');
      assert.equal(resourceChecks,0);
      assert.equal(broadcasts,0);
    } else {
      await collect();await collect();assert.equal(broadcasts,2);
      showOutgoing=true;wrongSender=true;await collect();assert.equal((await store.findOne({where:order})).paymentState,'received');
      wrongSender=false;await collect();
    }
    row=await store.findOne({where:order});
    assert.equal(row.paymentState,'confirmed');assert.equal(row.treasuryTxId,direct?null:treasuryTx);assert.equal(row.signedSweep,null);
    assert.equal(row.sweepState,direct?'custody':'confirmed');
    if (direct) {
      assert.equal(row.amlProvider,'manual_business_v1');
      assert.equal(row.amlStatus,'clear');
      assert.deepEqual(row.amlDetails,signedReview);
      assert.equal(row.txId,inboxId);
      assert.equal(scored.length,0);
    }
    assert.equal((await accountInvoices(app,owner,'view',order)).state,'issuer_pending');
    assert.equal(postCount,0);
    const {reconcilePaidCards} = require('../dist/src/finance/paid-card-issuance');
    if (direct) {
      await reconcilePaidCards(app);
      const paused=await store.findOne({where:order});
      assert.equal(paused.issuerState,'not_requested');
      assert.equal(paused.issuerAttemptAt,null);
      assert.equal(postCount,0);
      assert.equal(broadcasts,0);
      process.env.SURF_BUSINESS_DIRECT_ISSUE='true';
    }
    const inbox = app.db.query('api::webhook-event.webhook-event');
    const {receiveNotice} = require('../dist/src/finance/issuers/inbox');
    const {izipayPaidIssueNotice} = require('../dist/src/finance/issuers/izipay-notice');
    const {createHmac} = require('node:crypto');
    const now = Math.floor(Date.now()/1000);
    const webhook = Buffer.from(JSON.stringify({id:'evt_paid_fixture',type:'card.issued',created:now,
      data:{card_id:issuedId,client_card_ref:order.reference}}));
    const channel = {namespace:'izipay-paid-flex',verify:(raw,header)=>izipayPaidIssueNotice(raw,header,'webhook-fixture')};
    const headers = {'X-Izipay-Signature':createHmac('sha256','webhook-fixture').update(webhook).digest('hex'),
      'X-Izipay-Timestamp':String(now),'X-Izipay-Event':'card.issued'};
    assert.equal(await receiveNotice(app,channel,webhook,()=>''),401);
    assert.equal(await receiveNotice(app,channel,webhook,name=>headers[name]),204);
    assert.equal(await receiveNotice(app,channel,webhook,name=>headers[name]),204);
    assert.equal(await inbox.count({where:{provider:'izipay-paid-flex',providerEventId:'evt_paid_fixture'}}),1);
    assert.equal((await store.findOne({where:order})).issuerState,'not_requested');
    await Promise.all([reconcilePaidCards(app),reconcilePaidCards(app)]);
    assert.equal(postCount,1);
    assert.equal((await store.findOne({where:order})).issuerState,'issuer_pending');
    const latestIssuerEvent = eventKind => app.db.query('api::payment-event.payment-event').findOne({
      where:{reference:order.reference,eventKind},orderBy:{id:'desc'},
    });
    const lost = await latestIssuerEvent('issuer_reconciliation_needed');
    assert.equal(lost.details.issuerStage,'issue');
    assert.equal(lost.details.issuerFailure,'network');
    assert.doesNotMatch(JSON.stringify(lost.details),/Fixture timed out/);
    if (direct) {
      // Model three uncertain attempts, then a missing card and an HTTP error during read-only review.
      const rollback = new Error('restore the first attempt');
      await assert.rejects(app.db.transaction(async()=>{
        await store.update({where:order,data:{issuerAttempts:3,issuerCheckAt:new Date(0)}});
        await reconcilePaidCards(app);
        assert.equal((await latestIssuerEvent('issuer_review')).details.issuerLookup,'absent');
        await store.update({where:order,data:{issuerCheckAt:new Date(0)}});
        unavailableList = true;
        try { await reconcilePaidCards(app); } finally { unavailableList = false; }
        const checked = await store.findOne({where:order});
        assert.equal(checked.issuerState,'issuer_review');
        assert.equal(checked.issuerAttempts,3);
        assert.equal(checked.issuerReviewReason,'issuer_confirmation_unavailable');
        const {details} = await latestIssuerEvent('issuer_review');
        assert.equal(details.issuerStage,'lookup');
        assert.equal(details.issuerFailure,'http');
        assert.equal(details.issuerHttpStatus,503);
        assert.doesNotMatch(JSON.stringify(details),/fixture-private-upstream-message/);
        assert.equal(postCount,1);
        assert.equal(balanceDebits,1);
        throw rollback;
      }),error=>error===rollback);
    }
    await store.update({where:order,data:{issuerCheckAt:new Date(0)}});
    await Promise.all([reconcilePaidCards(app),reconcilePaidCards(app)]);
    assert.equal(postCount,2);
    assert.equal(balanceDebits,1);
    showIssuerCard=true;
    await store.update({where:order,data:{issuerCheckAt:new Date(0)}});
    await Promise.all([reconcilePaidCards(app),reconcilePaidCards(app)]);
    assert.equal(postCount,2);
    assert.equal((await accountInvoices(app,owner,'view',order)).state,'issued');
    if (hasLedger) {
      const moves = () => app.db.connection.withSchema('surf_customer_ledger').table('movements');
      const posted = await moves().where('order_ref',order.reference).orderBy('booked_at').orderBy('kind');
      assert.deepEqual(posted.map(row => [row.kind, row.currency, String(row.amount_minor)]), [
        ['deposit','USDT',String(issuePrice*10000)], ...(direct ? [] : [['treasury','USDT',String(issuePrice*10000)]]),
        ['issue_revenue','USDT',String(issuePrice*10000)], ['issuer_fee','USD',business?'800':'300'],
      ]);
      assert.ok(posted.every(row => row.owner_ref === owner.subject));
      assert.equal(posted.find(m => m.kind === 'issue_revenue').from_receipt,direct);
      await assert.rejects(moves().where('order_ref',order.reference).update('amount_minor','1'), /append-only/);
      assert.equal(await accountInvoices(app,other,'card-balance',order),null);
      fixtureObservation = Date.now();
      const balance = await accountInvoices(app,owner,'card-balance',order);
      assert.deepEqual({ ...balance, asOf: undefined }, {state:'current',balanceCents:initialBalance,pendingCents:0,status:'active',asOf:undefined});
    }
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveCards[0].last4,'1234');
    assert.equal((await accountInvoices(app,other,'portfolio',{})).liveCards.length,0);
    if (manual) {
      await assert.rejects(accountInvoices(app,owner,'live-tron',{...input,nonce:nonce()}));
      assert.equal(scored.length,0);
      assert.equal(balanceDebits,1);
      if (direct) {
        const orderClaims=()=>app.db.query('api::live-transfer-claim.live-transfer-claim').findMany({where:{orderReference:order.reference}});
        const claims=await orderClaims();
        assert.deepEqual(claims.map(c=>c.orderSlot),[order.reference+':deposit']);
        const orderFunds=()=>app.db.connection.withSchema('surf_customer_ledger').table('order_funds')
          .where({owner_ref:owner.subject,order_ref:order.reference}).first();
        const funds=await orderFunds();
        assert.equal(String(funds.held_usdt_micro),'0');
        assert.equal(funds.treasury_confirmed,false);
        assert.equal(broadcasts,0);
        assert.equal(resourceChecks,0);
        console.log('PASS: direct issue from signed Business receipt, one mock issuer debit, no treasury sweep or TRX');

        // A later external sweep must reconcile exactly once, independently of issuance.
        const due=async()=>{
          await store.update({where:order,data:{nextCheckAt:new Date(0)}});
          return store.findOne({where:order});
        };
        const treasuryEntries=()=>app.db.connection.withSchema('surf_customer_ledger').table('movements')
          .where({owner_ref:owner.subject,order_ref:order.reference,kind:'treasury'});
        const issued=await due();
        await reconcileDeferredTreasury(app,issued);
        const waiting=await store.findOne({where:order});
        assert.equal(waiting.sweepState,'custody');
        assert.equal(waiting.treasuryTxId,null);
        assert.equal((await orderClaims()).length,1);
        assert.equal((await treasuryEntries()).length,0);
        treasuryTx='b'.repeat(64);
        showOutgoing=true;
        const pending=await due();
        await Promise.all([reconcileDeferredTreasury(app,pending),reconcileDeferredTreasury(app,pending)]);
        await reconcilePaidCards(app);
        const settled=await store.findOne({where:order});
        assert.equal(settled.sweepState,'confirmed');
        assert.equal(settled.treasuryTxId,treasuryTx);
        assert.equal(settled.treasuryTransferIndex,0);
        assert.equal(settled.issuerState,'issued');
        assert.equal(settled.issuerCardId,issued.issuerCardId);
        assert.deepEqual(settled.amlDetails,signedReview);
        assert.equal(settled.activationNoticeId,issued.activationNoticeId);
        assert.equal(new Date(settled.paidAt).getTime(),new Date(issued.paidAt).getTime());
        assert.equal((await accountInvoices(app,owner,'view',order)).state,'issued');
        assert.equal(await app.db.query('api::payment-event.payment-event').count({
          where:{reference:order.reference,eventKind:'collected'},
        }),1);
        const evidence='tron-mainnet:'+treasuryTx+':0';
        const settledClaims=await orderClaims();
        assert.equal(settledClaims.length,2);
        assert.equal(settledClaims.find(c=>c.orderSlot===order.reference+':treasury')?.transferKey,evidence);
        const entries=await treasuryEntries();
        assert.equal(entries.length,1);
        assert.equal(entries[0].evidence_ref,evidence);
        assert.equal(String(entries[0].amount_minor),'5000000');
        const finalFunds=await orderFunds();
        assert.equal(finalFunds.treasury_confirmed,true);
        assert.equal(String(finalFunds.held_usdt_micro),'0');
        assert.equal(postCount,2);
        assert.equal(balanceDebits,1);
        assert.equal(scored.length,0);
        assert.equal(unexpectedChecks,0);
        assert.equal(broadcasts,0);
        assert.equal(resourceChecks,0);
        console.log('PASS: deferred treasury receipt recorded once after Business issuance');
        return;
      }
      console.log('PASS: signed Business review before invoice and after confirmed transfer, one mock issuer debit');
      return;
    }
    async function setupWalletAfterFunding(setup) {
      const beforeWallet = {cardReference:order.reference,grossCents:load.gross};
      const mail=require('../dist/src/customer/card-detail-mail');
      const saved=mail.sendCardDetailCode;
      const codes=new Map();
      mail.sendCardDetailCode=async(to,code,expires,suffix,wallet)=>{
        assert.equal(to,owner.email);assert.equal(suffix,'1234');codes.set(wallet,code);
      };
      try {
        const normal=await accountInvoices(app,owner,'card-code',order);
        const basic={...order,challenge:normal.challenge,code:codes.get(false)};
        await assert.rejects(accountInvoices(app,owner,'card-details',{...basic,prepareWallet:true}));
        assert.equal((await accountInvoices(app,owner,'card-details',basic)).walletUntil,undefined);
        const wallet=await accountInvoices(app,owner,'card-code',setup);
        assert.equal(walletRequests,0);
        const verify={...setup,challenge:wallet.challenge,code:codes.get(true)};
        assert.equal(await accountInvoices(app,other,'card-details',verify),null);
        const replies=await Promise.allSettled([1,2].map(()=>accountInvoices(app,owner,'card-details',verify)));
        const success=replies.filter(reply=>reply.status==='fulfilled');
        assert.equal(success.length,1);
        assert.ok(success[0].value.walletUntil>Date.now()+580000);
        assert.deepEqual(Object.keys(success[0].value).sort(),['cvv','expMonth','expYear','pan','walletUntil']);
        await assert.rejects(accountInvoices(app,owner,'card-details',verify));
        assert.equal(walletRequests,1);
        assert.equal(await accountInvoices(app,other,'wallet-acknowledge',order),null);
        assert.equal((await accountInvoices(app,owner,'live-fund-quote',beforeWallet)).creditCents,load.credit);
        const armed=(await accountInvoices(app,owner,'portfolio',{})).liveCards[0];
        assert.equal(armed.walletPrepared,true);
        assert.equal(armed.canTopUp,true);
        delete process.env.SURF_PAID_IZIPAY_TOPUP_ENABLED;
        for (let i=0;i<2;i++) assert.deepEqual(await accountInvoices(app,owner,'wallet-acknowledge',order),{acknowledged:true});
        const acknowledged=(await accountInvoices(app,owner,'portfolio',{})).liveCards[0];
        assert.equal(acknowledged.walletAcknowledged,true);
        assert.equal(acknowledged.canTopUp,false);
        await assert.rejects(accountInvoices(app,owner,'live-fund-quote',beforeWallet));
        process.env.SURF_PAID_IZIPAY_TOPUP_ENABLED='true';
        assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveCards[0].canTopUp,true);
        console.log('PASS: pinned Business issuance and Wallet work independently of live funding');
        assert.equal(topupPosts,1);
        assert.equal(balanceDebits,1);
        console.log('PASS: owner-verified IZIPAY wallet preparation, separate email challenge, one signed POST and no debit');
      } finally { mail.sendCardDetailCode=saved; }
    }
    const setup={reference:order.reference,prepareWallet:true};
    assert.equal(await accountInvoices(app,other,'card-code',setup),null);
    if (business) {
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveCards[0].canPrepareWallet,true);
      const beforeWallet = {cardReference:order.reference,grossCents:load.gross};
      assert.equal(await accountInvoices(app,owner,'wallet-acknowledge',order),null);
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveCards[0].canTopUp,false);
      await assert.rejects(accountInvoices(app,owner,'live-fund-quote',beforeWallet));
      process.env.SURF_PAID_IZIPAY_TOPUP_ENABLED='true';
      const active=(await accountInvoices(app,owner,'portfolio',{})).liveCards[0];
      assert.equal(active.walletRequiredForTopUp,false);
      assert.equal(active.walletPrepared,false);
      assert.equal(active.walletAcknowledged,false);
      assert.equal(active.canTopUp,true);
      await store.update({where:order,data:{issuerStatus:'frozen'}});
      assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveCards[0].canTopUp,false);
      await assert.rejects(accountInvoices(app,owner,'live-fund-quote',beforeWallet));
      await store.update({where:order,data:{issuerStatus:'active'}});
    } else {
      assert.equal(await accountInvoices(app,owner,'card-code',setup),null);
      assert.equal(walletRequests,0);
    }
    assert.equal((await liveSales(app,1)).paidCents,issuePrice);
    const paidClaims=await app.db.query('api::live-transfer-claim.live-transfer-claim').findMany({where:{orderReference:order.reference}});
    assert.equal(paidClaims.length,2);
    const claims=app.db.query('api::live-transfer-claim.live-transfer-claim');
    const refundSlot=order.reference+':refund';
    const unusedEvent='tron-mainnet:'+'9'.repeat(64)+':1';
    await assert.rejects(claims.create({data:{transferKey:paidClaims[0].transferKey,
      orderSlot:refundSlot,orderReference:order.reference}}),/unique/i);
    await assert.rejects(claims.create({data:{transferKey:unusedEvent,
      orderSlot:paidClaims[0].orderSlot,orderReference:order.reference}}),/unique/i);
    if (app.db.dialect.client==='postgres') {
      const absentOrder='live-'+nonce();
      await assert.rejects(claims.create({data:{transferKey:unusedEvent,
        orderSlot:absentOrder+':deposit',orderReference:absentOrder}}),/surf_live_transfer_claim_owned/);
      await assert.rejects(claims.create({data:{transferKey:'invalid-identity',
        orderSlot:refundSlot,orderReference:order.reference}}),/surf_live_transfer_claim_format/);
    }
    const otherOrder={reference:'live-'+nonce()};
    const second=(await derive(cfg.xpub,2)).address;
    const legacy = await store.create({data:{...otherOrder,documentId:nonce(),address:second,addressIndex:2,customerRef:other.subject,
      customerEmail:other.email,productSlug:'virtual-card',productName:'Virtual Card',totalCents:100,
      openedAt:new Date(),expiresAt:new Date(Date.now()+300000),nextCheckAt:new Date(0),paymentState:'awaiting',
      issuerState:'not_requested',treasuryAddress:treasury,receivingAccount:row.receivingAccount}});
    await require('../dist/src/finance/payment-events').recordEvent(app,legacy.id,'opened');
    row=await store.findOne({where:otherOrder});
    inboxId='c'.repeat(64);showOutgoing=false;signed=undefined;
    amount=2600000;await checkLiveDeposit(app,row);assert.equal((await store.findOne({where:otherOrder})).paymentState,'review');
    const {approveOverpayment,allocated}=require('../dist/src/finance/overpayment');
    const approve=(receivedUnits='2600000')=>approveOverpayment(app,otherOrder.reference,
      {receivedUnits,totalCents:100,txId:inboxId},'admin:7');
    await assert.rejects(approve('1000000'));
    amount=2500000;await assert.rejects(approve());
    amount=2600000;
    assert.equal((await approve()).creditUnits,'1600000');
    await assert.rejects(approve());
    row=await store.findOne({where:otherOrder});
    assert.equal(row.paymentState,'received');
    assert.equal(allocated(app,row),true);
    assert.equal(allocated(app,{...row,customerRef:'wrong'}),false);
    assert.equal(allocated(app,{...row,overpayment:null}),false);
    assert.equal((await liveSales(app,1)).paidCents,issuePrice+100);
    const sweepOther=async()=>{
      await store.update({where:otherOrder,data:{nextCheckAt:new Date(0)}});
      await reconcileTreasury(app,await store.findOne({where:otherOrder}));
    };
    gas=false;await sweepOther();
    assert.equal((await liveSales(app,1,'gas',otherOrder.reference)).count,1);
    const before=await liveSales(app,1);
    assert.equal(before.rows.find(r=>r.reference===otherOrder.reference).sweepState,'waiting_gas');
    assert.equal(before.pendingUnits,'2600000');assert.equal(before.owedUnits,'1600000');
    gas=true;await sweepOther();showOutgoing=true;await sweepOther();
    const reviewed=await liveSales(app,1);
    assert.equal(reviewed.paidCents,issuePrice+100);
    assert.equal(reviewed.rows.find(r=>r.reference===otherOrder.reference).creditUnits,'1600000');
    assert.equal(reviewed.paidCount,2);assert.equal(reviewed.pendingUnits,'0');
    assert.equal(reviewed.collectedUnits,String(issuePrice*10000+2600000));assert.equal(reviewed.owedUnits,'1600000');
    const timeline=reviewed.rows.find(r=>r.reference===otherOrder.reference).history;
    assert.deepEqual(timeline.map(e=>e.eventKind),['opened','review','approved','waiting_gas','signed','attempt','collected']);
    assert.equal(timeline.at(-1).details.creditUnits,'1600000');
    assert.equal(timeline.at(-1).details.treasuryTxId,treasuryTx);
    assert.equal(reviewed.rows.find(r=>r.reference===order.reference).history.filter(e=>e.eventKind==='attempt').length,3); // includes retry after unrelated outgoing transfer
    assert.doesNotMatch(JSON.stringify(timeline),/signedSweep|treasuryAddress|signature"|customerEmail/);
    const {flagPayment}=require('../dist/src/finance/manual-activation');
    const ref=otherOrder.reference;
    assert.equal((await liveSales(app,1,'open')).count,1);
    assert.equal((await liveSales(app,1,'gas')).count,0);
    assert.equal((await liveSales(app,1,'debt',ref)).count,1);
    assert.equal((await liveSales(app,1,'collected')).count,2);
    await assert.rejects(liveSales(app,1,'invalid'));
    await flagPayment(app,ref,'take','admin:7');
    await flagPayment(app,ref,'take','admin:7');
    await assert.rejects(flagPayment(app,ref,'release','admin:8'));
    const assigned=await liveSales(app,1,'open',inboxId,'admin:7');
    assert.equal(assigned.rows[0].mine,true);
    assert.equal(assigned.rows[0].history.filter(e=>e.eventKind==='take').length,1);
    await flagPayment(app,ref,'release','admin:7');
    const released=await liveSales(app,1,'open',ref);
    assert.equal(released.rows[0].owner,undefined);
    assert.equal(released.owedUnits,'1600000');
    assert.equal(released.paidCents,issuePrice+100);
    assert.equal(postCount,2);

    process.env.SURF_PAID_PILOT_EMAIL=other.email;
    if (business) {
      // The unrelated Flex+ failure fixture uses its own dedicated credentials.
      await assert.rejects(accountInvoices(app,other,'live-tron',flex));
      delete process.env.SURF_IZIPAY_BUSINESS_KEY_PIN;
      Object.assign(process.env,{IZIPAY_FLEX_ISSUE_KEY:'izpk_live_fixture',IZIPAY_FLEX_ISSUE_SIGNING_SECRET:'fixture-signing'});
    }
    failedOrder=await accountInvoices(app,other,'live-tron',{...flex,nonce:nonce()});
    row=await store.findOne({where:failedOrder});
    assert.equal(row.addressIndex,3);
    await checkLiveDeposit(app,row);
    row=await store.findOne({where:failedOrder});
    assert.equal(row.paymentState,'awaiting');
    inboxId='d'.repeat(64); treasuryTx='e'.repeat(64); amount=49900000;
    showIncoming=true;showOutgoing=true;wrongSender=false;
    await store.update({where:failedOrder,data:{nextCheckAt:new Date(0)}});
    await checkLiveDeposit(app,row);
    assert.equal((await store.findOne({where:failedOrder})).paymentState,'received');
    const {screenDeposit}=require('../dist/src/finance/amlbot');
    for (let i=0;i<2;i++) {
      await store.update({where:failedOrder,data:{nextCheckAt:new Date(0)}});
      await screenDeposit(app,await store.findOne({where:failedOrder}));
    }
    row=await store.findOne({where:failedOrder});
    assert.equal(row.amlStatus,'clear',row.amlDetails?.reason);
    await store.update({where:failedOrder,data:{nextCheckAt:new Date(0)}});
    await reconcileTreasury(app,row);
    assert.equal((await store.findOne({where:failedOrder})).paymentState,'confirmed');
    await reconcilePaidCards(app);
    assert.equal(postCount,3);
    assert.equal((await accountInvoices(app,other,'view',failedOrder)).state,'issuer_pending');
    const failure=Buffer.from(JSON.stringify({id:'evt_paid_failure_fixture',type:'card.failed',created:now,
      data:{card_id:failedCardId,client_card_ref:failedOrder.reference}}));
    const failureHeaders={...headers,'X-Izipay-Event':'card.failed',
      'X-Izipay-Signature':createHmac('sha256','webhook-fixture').update(failure).digest('hex')};
    assert.equal(await receiveNotice(app,channel,failure,name=>failureHeaders[name]),204);
    assert.equal(await receiveNotice(app,channel,failure,name=>failureHeaders[name]),204);
    failAt=Date.now();
    await Promise.all([reconcilePaidCards(app),reconcilePaidCards(app)]);
    assert.equal((await accountInvoices(app,other,'view',failedOrder)).state,'issuer_failed');
    assert.equal(postCount,3);
    assert.equal((await liveSales(app,1,'debt',failedOrder.reference)).count,1);
    const {recordPaidCardRefund}=require('../dist/src/finance/paid-card-refund');
    refundId='f'.repeat(64);
    await assert.rejects(recordPaidCardRefund(app,failedOrder.reference,refundId,payer,'admin:7'));
    await flagPayment(app,failedOrder.reference,'take','admin:7');
    await assert.rejects(recordPaidCardRefund(app,failedOrder.reference,refundId,fixture.addresses[1],'admin:7'));
    const refundResults=await Promise.all([1,2].map(()=>recordPaidCardRefund(app,failedOrder.reference,refundId,payer,'admin:7')));
    assert.deepEqual(refundResults.map(r=>r.status),['refunded','refunded']);
    assert.equal((await accountInvoices(app,other,'view',failedOrder)).state,'refunded');
    if (hasLedger) {
      const received = await app.db.connection.withSchema('surf_customer_ledger').table('order_funds')
        .where({owner_ref:other.subject,order_ref:failedOrder.reference}).first();
      assert.equal(String(received.held_usdt_micro),'0');
    }
    assert.equal((await liveSales(app,1,'debt',failedOrder.reference)).count,0);
    if (hasLedger) {
      Object.assign(process.env,{
        SURF_PAID_PILOT_EMAIL:business?other.email:owner.email, SURF_PAID_IZIPAY_TOPUP_ENABLED:'true',
        SURF_IZIPAY_MAX_TOPUP_CENTS:business?'20000':'2500', SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS:business?'50000':'4000',
      });
      if (business) {
        // A dedicated pair retains the original Wallet requirement.
        const dedicated=(await accountInvoices(app,owner,'portfolio',{})).liveCards[0];
        assert.equal(dedicated.walletRequiredForTopUp,true);
        assert.equal(dedicated.canTopUp,false);
        await assert.rejects(accountInvoices(app,owner,'live-fund-quote',{cardReference:order.reference,grossCents:load.gross}));
        pinKey();
      }
      const topups = require('../dist/src/finance/live-card-topup');
      const args = {cardReference:order.reference,grossCents:load.gross};
      if (business) {
        for (const [grossCents,credit] of [[500,482],[725,700],[1234,1191],[2499,2412],[4001,3861],[13183,12722]]) {
          const quote=await accountInvoices(app,owner,'live-fund-quote',{...args,grossCents});
          assert.equal(quote.creditCents,credit);
          assert.equal(quote.feeCents,grossCents-credit);
        }
        for (const bad of [499,500.1,20001,'500',null]) await assert.rejects(accountInvoices(app,owner,'live-fund-quote',{...args,grossCents:bad}));
        process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS='113';
        await assert.rejects(accountInvoices(app,owner,'live-fund-quote',args));
        process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS='300';
        await assert.rejects(accountInvoices(app,owner,'live-fund',{...args,creditCents:load.gross,nonce:nonce(),surfSubsidyCents:9999}));
        await assert.rejects(accountInvoices(app,{...owner,email:other.email},'live-fund-quote',args));
        await assert.rejects(accountInvoices(app,owner,'live-tron',{...input,nonce:nonce()}));
      }
      await assert.rejects(accountInvoices(app,other,'live-fund-quote',args));
      await assert.rejects(accountInvoices(app,owner,'live-fund-quote',{...args,grossCents:499}));
      assert.deepEqual(await accountInvoices(app,owner,'live-fund-quote',args),{
        customerCents:load.gross,creditCents:load.credit,feeCents:load.fee,cardReference:order.reference,
      });
      const movements = () => app.db.connection.withSchema('surf_customer_ledger').table('movements');
      async function receiveTopUp(incoming, outgoing) {
        if (business) {
          delete process.env.SCORECHAIN_API_KEY;
          await assert.rejects(accountInvoices(app,owner,'live-fund-quote',args));
          process.env.SCORECHAIN_API_KEY='scorechain-fixture';
        }
        const request={...args,creditCents:load.credit,nonce:nonce()};
        topupOrder=await accountInvoices(app,owner,'live-fund',request);
        assert.deepEqual(await accountInvoices(app,owner,'live-fund',request),topupOrder);
        assert.equal(await accountInvoices(app,other,'view',topupOrder),null);
        await checkLiveDeposit(app,await store.findOne({where:topupOrder}));
        assert.equal((await accountInvoices(app,owner,'view',topupOrder)).purpose,'topup');
        inboxId=incoming; treasuryTx=outgoing; amount=load.gross*10000;
        await store.update({where:topupOrder,data:{nextCheckAt:new Date(0)}});
        row=await store.findOne({where:topupOrder});
        await checkLiveDeposit(app,row);
        await topups.reconcileLiveCardTopUps(app);
        assert.equal(await movements().where({order_ref:topupOrder.reference,kind:'card_funded'}).first(),undefined);
        for (let i=0;i<2;i++) {
          await store.update({where:topupOrder,data:{nextCheckAt:new Date(0)}});
          await screenDeposit(app,await store.findOne({where:topupOrder}));
        }
        if (business) {
          const checked=await store.findOne({where:topupOrder});
          assert.equal(checked.amlProvider,'scorechain');
          assert.equal(checked.amlDetails.uid,undefined);
          assert.equal(checked.amlDetails.scorechain.txId,incoming);
          assert.equal(scored.filter(hash=>hash===incoming).length,1);
          console.log('PASS: Scorechain commercial contract fixture for purchase and funding, no duplicate submission');
        }
        await store.update({where:topupOrder,data:{nextCheckAt:new Date(0)}});
        await reconcileTreasury(app,await store.findOne({where:topupOrder}));
        assert.equal((await accountInvoices(app,owner,'view',topupOrder)).state,'topup_pending');
        await Promise.all([topups.reconcileLiveCardTopUps(app),topups.reconcileLiveCardTopUps(app)]);
      }
      await receiveTopUp('1'.repeat(64),'2'.repeat(64));
      assert.equal(topupPosts,1);
      assert.equal((await accountInvoices(app,owner,'view',topupOrder)).state,'topup_credited');
      const entries=await movements().where('order_ref',topupOrder.reference).orderBy('kind');
      assert.deepEqual(entries.map(entry=>[entry.kind,entry.currency,String(entry.amount_minor)]),[
        ['card_funded','USD',String(load.credit)],['deposit','USDT',String(load.gross*10000)],['topup_provider_fee','USD',String(load.provider-load.credit)],
        ['topup_settled','USDT',String(load.gross*10000)],['treasury','USDT',String(load.gross*10000)],
      ]);
      assert.equal((await accountInvoices(app,owner,'card-balance',order)).balanceCents,initialBalance+load.credit);
      if (business) {
        const portfolio=await accountInvoices(app,owner,'portfolio',{view:'summary'});
        assert.equal(portfolio.liveCards[0].canTopUp,true);
        assert.equal(portfolio.paidBusinessPriceUsd,null);
        assert.equal(portfolio.businessInvitation,null);
        assert.equal(portfolio.liveCards.length,1);
        assert.equal(portfolio.livePurchases.find(p => p.purpose === 'topup').creditCents,load.credit);
        assert.equal(walletRequests,0);
        assert.equal(portfolio.liveCards[0].walletPrepared,false);
        assert.equal(portfolio.liveCards[0].walletAcknowledged,false);
        console.log('PASS: pinned active Business credited before any Wallet request');
        await setupWalletAfterFunding(setup);
        const firstTopUp=topupOrder.reference;
        assert.equal((await store.findOne({where:topupOrder})).surfSubsidyCents,114);
        let expectedBalance=load.credit;
        for (const [gross,credit,provider,tx,collection] of [
          [1234,1191,1368,'3','4'], [4001,3861,4093,'5','6'], [13183,12722,13135,'7','8'],
        ]) {
          Object.assign(load,{gross,credit,fee:gross-credit,provider});
          args.grossCents=gross;
          await receiveTopUp(tx.repeat(64),collection.repeat(64));
          assert.notEqual(topupOrder.reference,firstTopUp);
          const paid=await store.findOne({where:topupOrder});
          assert.equal(paid.issuerState,'funded');
          assert.equal(paid.surfSubsidyCents,Math.max(0,provider-gross));
          expectedBalance+=credit;
          assert.equal((await accountInvoices(app,owner,'card-balance',order)).balanceCents,expectedBalance);
        }
        assert.equal(topupPosts,4);
        assert.equal(balanceDebits,1);
        const settled=await app.db.query('api::payment-event.payment-event').findMany({
          where:{eventKind:{$in:['issuer_issued','topup_credited']}},orderBy:{id:'asc'},
        });
        assert.deepEqual(settled.map(e=>e.details.settledSubsidyCents),[300,114,134,92,0]);
        for (const event of settled) {
          const rows=await movements().where({owner_ref:owner.subject,order_ref:event.reference});
          const receipt=rows.find(r=>['issue_revenue','topup_settled'].includes(r.kind));
          const expense=rows.filter(r=>r.currency==='USD').reduce((total,r)=>total+Number(r.amount_minor),0);
          assert.equal(Math.max(0,expense-Number(receipt.amount_minor)/10000),event.details.settledSubsidyCents);
          assert.ok(event.details.settledSubsidyCents <= event.details.reservedSubsidyCents);
        }
        // Existing debits plus the next issuer debit exceed this daily budget.
        process.env.SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS='30000';
        await assert.rejects(accountInvoices(app,owner,'live-fund-quote',args));
        process.env.SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS='50000';
        assert.equal((await accountInvoices(app,owner,'live-fund-quote',args)).creditCents,load.credit);
        console.log('PASS: one subsidised Business, Wallet acknowledgement, repeat variable loads, exact fees, no duplicate issuer debit');
        return;
      }
      const spentAt = Math.floor(fixtureObservation / 1000) + 1;
      const purchase = Buffer.from(JSON.stringify({id:'evt_fixture_purchase',type:'card.transaction',created:spentAt,
        data:{card_id:issuedId,transaction_id:'fixture_purchase',balance:900}}));
      const purchaseHeaders = {'X-Izipay-Signature':createHmac('sha256','webhook-fixture').update(purchase).digest('hex'),
        'X-Izipay-Timestamp':String(spentAt),'X-Izipay-Event':'card.transaction'};
      assert.equal(await receiveNotice(app,channel,purchase,name=>purchaseHeaders[name]),204);
      assert.equal(await receiveNotice(app,channel,purchase,name=>purchaseHeaders[name]),204);
      await reconcilePaidCards(app);
      const stale = await accountInvoices(app,owner,'card-balance',order);
      assert.equal(stale.state,'stale');
      assert.equal(stale.balanceCents,initialBalance+load.credit);
      fixtureCardCents -= 500;
      fixtureObservation = (spentAt + 1) * 1000;
      const afterPurchase = await accountInvoices(app,owner,'card-balance',order);
      assert.equal(afterPurchase.state,'current');
      assert.equal(afterPurchase.balanceCents,2485);

      dropTopupResponse = true;
      await receiveTopUp('3'.repeat(64),'4'.repeat(64));
      assert.equal(topupPosts,2);
      await store.update({where:topupOrder,data:{issuerCheckAt:new Date(0)}});
      await Promise.all([topups.reconcileLiveCardTopUps(app),topups.reconcileLiveCardTopUps(app)]);
      assert.equal((await accountInvoices(app,owner,'view',topupOrder)).state,'topup_review');
      assert.equal(topupPosts,2);
      assert.equal(await movements().where({order_ref:topupOrder.reference,kind:'card_funded'}).first(),undefined);
      await assert.rejects(topups.linkTopUpReceipt(app,topupOrder.reference,'BAL_fixture_2','admin:8'));
      await flagPayment(app,topupOrder.reference,'take','admin:7');
      const repair=await Promise.allSettled([1,2].map(()=>topups.linkTopUpReceipt(app,topupOrder.reference,'BAL_fixture_2','admin:7')));
      assert.equal(repair.filter(result=>result.status==='fulfilled').length,1);
      assert.equal((await accountInvoices(app,owner,'view',topupOrder)).state,'topup_credited');
      assert.equal(topupPosts,2);
      console.log('PASS: live top-up, verified posting, issuer balance after a purchase and timeout without a second debit');
    }
    assert.equal(addressLookups.length,business?1:0);
    console.log('PASS: terminal issuer failure, replayed webhook and single confirmed refund');
    console.log('PASS: payment event timeline and reconciliation');
    console.log('PASS: encrypted multicoin backup, two TRON addresses, signed collection, receipt attribution, paid issuance, timeout recovery and legacy reconciliation');
  }finally{
    if (business) { delete process.env.SURF_CARD_MAIL_FROM; delete process.env.SURF_CARD_SMTP_URL; }
    for (const key of ['SURF_IZIPAY_BUSINESS_KEY_PIN','IZIPAY_FLEX_PILOT_KEY','IZIPAY_FLEX_PILOT_SIGNING_SECRET',
      'SURF_BUSINESS_SUBSIDY_MAX_CENTS','SURF_BUSINESS_PILOT_ENABLED','SURF_BUSINESS_PILOT_SUBJECT','SURF_BUSINESS_PILOT_EMAIL','SURF_PAID_IZIPAY_ENABLED','SURF_PAID_PILOT_EMAIL','IZIPAY_FLEX_ISSUE_KEY','IZIPAY_FLEX_ISSUE_SIGNING_SECRET',
      'SURF_IZIPAY_MAX_ISSUE_CENTS','SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS','IZIPAY_FLEX_WEBHOOK_SECRET',
      'SURF_PAID_IZIPAY_TOPUP_ENABLED','SURF_IZIPAY_MAX_TOPUP_CENTS','SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS']) delete process.env[key];
    delete process.env.SURF_LIVE_SCHEDULER;
    for (const key of ['ENABLED','ACCESS_ID','ACCESS_KEY','REVIEW_PERCENT']) delete process.env['AMLBOT_'+key];
    for (const key of ['MODE','API_KEY','MIN_SCORE']) delete process.env['SCORECHAIN_'+key];
    delete process.env.SURF_BUSINESS_AML_MANDATE;
    delete process.env.SURF_BUSINESS_DIRECT_ISSUE;
    global.fetch=original;delete process.env.TATUM_API_KEY;
    await storeSettings.delete({key:'wallet-v1'});
    await users.delete({where:{id:recipient.id}});
    await app.db.query('api::card-activation.card-activation').deleteMany({where:{customerRef:{$in:[owner.subject,other.subject]}}});
    const fixtures=await store.findMany({where:{customerRef:{$in:[owner.subject,other.subject]}}});
    await app.db.query('api::payment-event.payment-event').deleteMany({where:{reference:{$in:fixtures.map(r=>r.reference)}}});
    await app.db.query('api::live-transfer-claim.live-transfer-claim').deleteMany({where:{orderReference:{$in:fixtures.map(r=>r.reference)}}});
    await app.db.query('api::webhook-event.webhook-event').deleteMany({where:{provider:'izipay-paid-flex',
      providerEventId:{$in:['evt_paid_fixture','evt_paid_failure_fixture']}}});
    await store.deleteMany({where:{customerRef:{$in:[owner.subject,other.subject]}}});
    await pool.deleteMany({where:{poolRef:'LIVE-FIXTURE'}});
  }
};
