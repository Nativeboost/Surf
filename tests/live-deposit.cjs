// Disposable receiving keys and an isolated TronGrid fixture. No external requests or real funds.
const assert = require('node:assert/strict');
const {randomBytes,randomUUID,createHash} = require('node:crypto');
const {accountInvoices} = require('../dist/src/customer/invoice');
const {checkLiveDeposit,reconcileLiveDeposits} = require('../dist/src/finance/live-deposit');
const {reconcileTreasury} = require('../dist/src/finance/tron-collection');
const {activateTestCard,liveSales} = require('../dist/src/finance/manual-activation');
const {setupReceivingWallet,walletStatus,receivingConfig} = require('../dist/src/finance/receiving-wallet');
const {addressHex} = require('../dist/src/finance/nile');
const {mainnets} = require('../dist/src/finance/custody');
const {receiptTransfers} = require('../dist/src/finance/tron-mainnet');
const fixture=require('./nile-derivation.cjs');
const topic='ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const nonce=()=>randomUUID().replaceAll('-','');

module.exports=async function testIntake(app) {
  const users=app.db.query('plugin::users-permissions.user');
  const payer=await users.create({data:{documentId:nonce(),username:'paying-fixture',email:'pilot@example.test',confirmed:true,blocked:false}});
  const owner={subject:'surf-account-'+payer.id,email:payer.email};
  const {relayLiveNotices,inspectActivationReceipt}=require('../dist/src/finance/activation-receipt');
  const {acceptActivation,deliverActivationMails}=require('../dist/src/customer/activation-mail');
  const messages=[], proofs=[];
  const emailService=app.plugin('email').service('email');
  const send=emailService.send;
  emailService.send=async data=>messages.push(data);
  const recipient=await users.create({data:{documentId:nonce(),username:'gift-fixture',email:'other@example.test',confirmed:true,blocked:false}});
  const other={subject:'surf-account-'+recipient.id,email:recipient.email};
  const store=app.db.query('api::live-deposit.live-deposit');
  const pool=app.db.query('api::treasury-wallet.treasury-wallet');
  const treasury=fixture.addresses[0];
  const input={slug:'virtual-card',quantity:1,quotedCents:100,nonce:nonce()};
  const original=global.fetch;
  const storeSettings=app.store({type:'core',name:'surf-mainnet-receiving'});
  try {
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveTronPilot,undefined);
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
    const setPilot = pilotCustomerEmail => app.db.query('api::card-product.card-product').update({
      where:{slug:'virtual-card'}, data:{pilotCustomerEmail}
    });
    assert.equal((await accountInvoices(app,other,'portfolio',{})).livePrices,undefined);
    await setPilot(owner.email);
    assert.equal((await accountInvoices(app,other,'portfolio',{})).livePrices,undefined);
    const prices=(await accountInvoices(app,owner,'portfolio',{})).livePrices;
    assert.deepEqual(Object.keys(prices),['virtual-card']);
    assert.equal(Number(prices['virtual-card']),1);
    const cfg=await receivingConfig(app);
    const derive=require('../dist/src/finance/tron-public-address').deriveTronAddress;
    const head={number:300,timestamp:Date.now(),version:32,parentHash:'b'.repeat(64),txTrieRoot:'c'.repeat(64),witness_address:'41'+'d'.repeat(40)};
    const headerBytes = require('protobufjs').Writer.create().uint32(8).int64(head.timestamp)
      .uint32(18).bytes(Buffer.from(head.txTrieRoot,'hex')).uint32(26).bytes(Buffer.from(head.parentHash,'hex'))
      .uint32(56).int64(head.number).uint32(74).bytes(Buffer.from(head.witness_address,'hex')).uint32(80).int32(head.version).finish();
    const blockID='000000000000012c'+createHash('sha256').update(headerBytes).digest('hex').slice(16);
    let inboxId='a'.repeat(64);
    let row, showIncoming=false, showOutgoing=false,wrongSender=false, treasuryTx, signed, broadcasts=0, amount=1000000;
    let gas=true;
    let paidChecks=0, polls=0;
    global.fetch=async(url,init)=>{
      if (url==='https://api.surf.cards/api/card-activations/receive') {
        const proof=init.headers.Authorization.slice(7);
        proofs.push(proof);
        return new Response(null,{status:await acceptActivation(app,proof)});
      }
      if (url==='https://surf.cards/dashboard/payment-lab/activation-receipt') {
        const receipt=await inspectActivationReceipt(app,init.headers.Authorization.slice(7));
        return Response.json(receipt,{status:receipt?200:404});
      }
      if (new URL(url).origin==='https://extrnlapiendpoint.silencatech.com') {
        const recheck=new URL(url).pathname==='/recheck/';
        if (recheck) polls++; else paidChecks++;
        const uid='12345';
        const token=createHash('md5').update((recheck?uid:inboxId)+':example-key:99').digest('hex');
        assert.deepEqual(Object.fromEntries(init.body),{accessId:'99',token,...(recheck?{uid}:
          {hash:inboxId,address:row.address,direction:'deposit',asset:'TRX',flow:'advanced'})});
        return Response.json({result:true,data:{uid,tx:inboxId,address:row.address,asset:'TRX',flow:'advanced',
          amount,tokenDetails:{code:'USDT',precision:6,issuer:mainnets.TRON.tokens.USDT},
          status:recheck?'success':'pending',direction:'deposit',riskscore:0.15,signals:{sanctions:0}}});
      }
      assert.equal(init.headers['x-api-key'],'fixture');
      assert.equal(new URL(url).origin,new URL(url).pathname.startsWith('/v3/') ?
        'https://api.tatum.io' : 'https://tron-mainnet.gateway.tatum.io');
      const path=new URL(url).pathname,body=init.body&&JSON.parse(init.body);
      if(path.endsWith('/getnowblock'))return Response.json({blockID,block_header:{raw_data:head}});
      if(path.endsWith('/trc20')) {
        const params=new URL(url).searchParams;
        assert.equal(params.get('onlyConfirmed'),'true');
        assert.equal(params.get('contractAddress'),mainnets.TRON.tokens.USDT);
        if(params.get('minTimestamp')==='0')return Response.json({transactions:[]});
        const outbound=new URL(url).searchParams.has('onlyFrom');
        return Response.json({transactions:(outbound?showOutgoing:showIncoming)?[{type:'Transfer',
          to:outbound?treasury:row.address,transaction_id:outbound?treasuryTx:inboxId}]:[]});
      }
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
        const outgoing=body.value!==inboxId;
        const from=outgoing&&!wrongSender?row.address:fixture.addresses[3],to=outgoing?treasury:row.address;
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
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveTronPilot,undefined);
    await assert.rejects(accountInvoices(app,owner,'live-tron',input),/pilot unavailable/);
    assert.equal(await store.count({}),0);
    process.env.AMLBOT_ENABLED='false';
    process.env.AMLBOT_ACCESS_ID='99';
    process.env.AMLBOT_ACCESS_KEY='example-key';
    process.env.AMLBOT_REVIEW_PERCENT='60';
    await job.job.invoke();
    assert.equal(screeningStatus().lastCompletedAt,null);
    await assert.rejects(accountInvoices(app,owner,'live-tron',input),/pilot unavailable/);
    process.env.AMLBOT_ENABLED='true';
    const oldProvider=process.env.SURF_FLEX_ISSUER;
    process.env.SURF_FLEX_ISSUER='izipay';
    const order=await accountInvoices(app,owner,'live-tron',{...input,issuerProvider:'usdtcryptocard'});
    if(oldProvider===undefined)delete process.env.SURF_FLEX_ISSUER;
    else process.env.SURF_FLEX_ISSUER=oldProvider;
    assert.deepEqual(await accountInvoices(app,owner,'live-tron',input),order);
    assert.equal(await accountInvoices(app,other,'view',order),null);
    await assert.rejects(accountInvoices(app,owner,'activate',order));
    row=await store.findOne({where:order});
    assert.equal(row.issuerProvider,'izipay');
    assert.equal(row.address,(await derive(cfg.xpub,1)).address);assert.equal(row.treasuryAddress,treasury);
    assert.match((await accountInvoices(app,owner,'view',order)).qr,/^data:image\/svg\+xml;base64,/);
    assert.equal(receiptTransfers({id:inboxId,receipt:{result:'FAILED'}},inboxId,row.address).length,0);
    showIncoming=true;
    await store.update({where:order,data:{nextCheckAt:new Date(0)}});
    await checkLiveDeposit(app,row);
    row=await store.findOne({where:order});
    assert.equal(row.paymentState,'received');assert.equal(row.txId,inboxId);assert.equal(row.paidAt,null);
    assert.equal(row.amlStatus,'queued');
    assert.equal(Date.parse(row.nextCheckAt)-Date.parse(row.receivedAt),300000);
    assert.equal(screeningStatus().threshold,60);
    assert.doesNotMatch(JSON.stringify(screeningStatus()),/example-key|accessId|ACCESS_KEY/);
    await reconcileLiveDeposits(app);
    assert.equal(paidChecks,0);
    await assert.rejects(accountInvoices(app,owner,'activate',order));
    assert.equal((await liveSales(app,1)).paidCents,0);
    const tick=async()=>{
      await store.update({where:order,data:{nextCheckAt:new Date(0)}});
      await Promise.all([job.job.invoke(),job.job.invoke()]);
      assert.ok(screeningStatus().lastCompletedAt);
      assert.equal(screeningStatus().failed,false);
      return store.findOne({where:order});
    };
    row=await tick();
    assert.equal(row.amlStatus,'pending');
    assert.equal(proofs.length,0);
    assert.equal(row.activationNotifyAt,null);
    assert.equal(row.amlDetails.uid,'12345');
    const pending=await accountInvoices(app,owner,'view',order);
    assert.equal(pending.state,'received');
    assert.doesNotMatch(JSON.stringify(pending),/amlDetails|riskscore|example-key|amlStatus/);
    await assert.rejects(activateTestCard(app,{kind:'purchase',...order},'admin:7'));
    await reconcileTreasury(app,row);
    assert.equal(broadcasts,0);
    row=await tick();
    assert.equal(row.amlStatus,'clear');
    assert.equal(proofs.length,1);
    assert.equal(await acceptActivation(app,proofs[0]),202);
    await deliverActivationMails({strapi:app});
    assert.equal(messages.length,1);
    assert.equal(messages[0].to,owner.email);
    assert.equal(messages[0].subject,'Surf Card · Payment confirmed');
    assert.ok(messages[0].html.includes(order.reference));
    assert.match(messages[0].html,/flex-plus-v2.png/);
    assert.doesNotMatch(messages[0].html,/is active|Apple Pay|Google Pay|simulated|{{/i);
    app.cron.remove('surfLiveDeposits');
    delete process.env.SURF_LIVE_SCHEDULER;
    delete process.env.AMLBOT_ENABLED;
    console.log('PASS: standalone Strapi AML cron, missing credentials and concurrent ticks');
    assert.equal(paidChecks,1);
    assert.equal(polls,1);
    assert.equal((await accountInvoices(app,owner,'view',order)).state,'payment_received');
    assert.equal((await liveSales(app,1)).paidCents,100);
    const collect=async()=>{
      await store.update({where:order,data:{nextCheckAt:new Date(0)}});
      await reconcileTreasury(app,await store.findOne({where:order}));
    };
    await collect();await collect();assert.equal(broadcasts,2);
    showOutgoing=true;wrongSender=true;await collect();assert.equal((await store.findOne({where:order})).paymentState,'received');
    wrongSender=false;await collect();
    row=await store.findOne({where:order});
    assert.equal(row.paymentState,'confirmed');assert.equal(row.treasuryTxId,treasuryTx);assert.equal(row.signedSweep,null);
    assert.equal((await accountInvoices(app,owner,'view',order)).state,'payment_received');
    assert.equal(await accountInvoices(app,other,'activate',order),null);
    assert.equal((await accountInvoices(app,owner,'activate',order)).state,'simulated_active');
    const again=await activateTestCard(app,{kind:'purchase',...order},'admin:7');
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveCards[0].cardId,again.cardId);
    assert.equal(await accountInvoices(app,other,'test-card-details',order),null);
    assert.match((await accountInvoices(app,owner,'test-card-details',order)).pan,/^0{12}\d{4}$/);
    assert.equal(await inspectActivationReceipt(app,proofs[0]),null);
    assert.equal(await relayLiveNotices(app),false);
    assert.equal(await relayLiveNotices(app),false);
    assert.equal(await acceptActivation(app,proofs[1]),202);
    await Promise.all([deliverActivationMails({strapi:app}),deliverActivationMails({strapi:app})]);
    assert.equal(messages.length,2);
    assert.match(messages[1].text,/Your test card is active/);
    assert.doesNotMatch(messages[1].text,/No funds were moved/);
    assert.equal(messages[1].to,owner.email);
    const gift={kind:'gift',nonce:randomUUID(),customerRef:other.subject,slug:'apple-google-pay'};
    const result=await activateTestCard(app,gift,'admin:7');
    assert.deepEqual(await activateTestCard(app,gift,'admin:7'),result);
    await assert.rejects(activateTestCard(app,{...gift,customerRef:owner.subject},'admin:7'));
    assert.equal((await liveSales(app,1)).paidCents,100);
    assert.equal((await liveSales(app,1)).gifts.length,1);
    const sales = await require('../dist/src/finance/sales').salesOverview(app);
    assert.equal(sales.products.find(p=>p.slug==='virtual-card').live.purchases,1);
    assert.equal((await accountInvoices(app,other,'portfolio',{})).liveCards[0].origin,'gift');
    assert.equal(await store.count({}),1);
    await assert.rejects(accountInvoices(app,other,'live-tron',{...input,nonce:nonce(),email:owner.email}),/pilot unavailable/);
    assert.equal(await store.count({}),1);
    await setPilot(other.email);
    const otherOrder=await accountInvoices(app,other,'live-tron',{...input,nonce:nonce()});
    row=await store.findOne({where:otherOrder});assert.equal(row.address,(await derive(cfg.xpub,2)).address);
    inboxId='c'.repeat(64);showOutgoing=false;signed=undefined;
    amount=2600000;await checkLiveDeposit(app,row);assert.equal((await store.findOne({where:otherOrder})).paymentState,'review');
    assert.equal((await store.findOne({where:otherOrder})).activationNotifyAt,null);
    const {approveOverpayment,allocated}=require('../dist/src/finance/overpayment');
    const approve=(receivedUnits='2600000')=>approveOverpayment(app,otherOrder.reference,
      {receivedUnits,totalCents:100,txId:inboxId},'admin:7');
    await assert.rejects(accountInvoices(app,other,'activate',otherOrder));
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
    assert.equal((await liveSales(app,1)).paidCents,200);
    const sweepOther=async()=>{
      await store.update({where:otherOrder,data:{nextCheckAt:new Date(0)}});
      await reconcileTreasury(app,await store.findOne({where:otherOrder}));
    };
    gas=false;await sweepOther();
    assert.equal((await liveSales(app,1,'gas',otherOrder.reference)).count,1);
    const before=await liveSales(app,1);
    assert.equal(before.rows.find(r=>r.reference===otherOrder.reference).sweepState,'waiting_gas');
    assert.equal(before.pendingUnits,'2600000');assert.equal(before.owedUnits,'1600000');
    assert.equal((await accountInvoices(app,other,'activate',otherOrder)).state,'simulated_active');
    const card=await activateTestCard(app,{kind:'purchase',...otherOrder},'admin:7');
    // Activation before the relay replaces the pending payment notice.
    assert.equal(await relayLiveNotices(app),false);
    await deliverActivationMails({strapi:app});
    assert.equal(messages.length,3);
    assert.equal(messages[2].to,other.email);
    assert.match(messages[2].text,/Your test card is active/);
    gas=true;await sweepOther();showOutgoing=true;await sweepOther();
    const reviewed=await liveSales(app,1);
    assert.equal(reviewed.paidCents,200);
    assert.equal(reviewed.rows.find(r=>r.reference===otherOrder.reference).creditUnits,'1600000');
    assert.deepEqual(await activateTestCard(app,{kind:'purchase',...otherOrder},'admin:7'),card);
    assert.equal(reviewed.paidCount,2);assert.equal(reviewed.pendingUnits,'0');
    assert.equal(reviewed.collectedUnits,'3600000');assert.equal(reviewed.owedUnits,'1600000');
    const timeline=reviewed.rows.find(r=>r.reference===otherOrder.reference).history;
    assert.deepEqual(timeline.map(e=>e.eventKind),['opened','review','approved','waiting_gas','test_activation','signed','attempt','collected']);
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
    assert.equal(released.paidCents,200);
    console.log('PASS: payment event timeline and reconciliation');
    console.log('PASS: encrypted multicoin backup, two TRON addresses, signed collection, receipt attribution, manual activation and gift revenue isolation');
  }finally{
    await app.db.query('api::card-product.card-product').update({where:{slug:'virtual-card'},data:{pilotCustomerEmail:null}});
    delete process.env.SURF_LIVE_SCHEDULER;
    for (const key of ['ENABLED','ACCESS_ID','ACCESS_KEY','REVIEW_PERCENT']) delete process.env['AMLBOT_'+key];
    global.fetch=original;delete process.env.TATUM_API_KEY;
    await storeSettings.delete({key:'wallet-v1'});
    emailService.send=send;
    await app.db.query('api::card-activation-mail.card-activation-mail').deleteMany({where:{customer:{$in:[payer.id,recipient.id]}}});
    await users.delete({where:{id:payer.id}});
    await users.delete({where:{id:recipient.id}});
    await app.db.query('api::card-activation.card-activation').deleteMany({where:{customerRef:{$in:[owner.subject,other.subject]}}});
    const fixtures=await store.findMany({where:{customerRef:{$in:[owner.subject,other.subject]}}});
    await app.db.query('api::payment-event.payment-event').deleteMany({where:{reference:{$in:fixtures.map(r=>r.reference)}}});
    await store.deleteMany({where:{customerRef:{$in:[owner.subject,other.subject]}}});
    await pool.deleteMany({where:{poolRef:'LIVE-FIXTURE'}});
  }
};
