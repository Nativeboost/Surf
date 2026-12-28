// Disposable compliance authority, only in the isolated Postgres fixture.
const assert = require('node:assert/strict');
const {generateKeyPairSync,sign,createHash,randomBytes} = require('node:crypto');
const {supportReviewer,businessReview,submitBusinessReview} = require('../dist/src/finance/manual-aml');
const {manualProvider} = require('../dist/src/finance/manual-aml-evidence');
const {amlCleared} = require('../dist/src/finance/amlbot');
const {accountInvoices} = require('../dist/src/customer/invoice');
const {reconcileLiveDeposits} = require('../dist/src/finance/live-deposit');
const {addressHex} = require('../dist/src/finance/nile');

module.exports = async function start(app,owner,other,input) {
  const reviewer = {id:2,email:'support@surf.cards',roles:[{code:'surf-business-aml-reviewer-my6pqw25'}]};
  assert.equal(supportReviewer(reviewer),true);
  for (const mismatch of [{id:3},{email:owner.email},{roles:[]},{roles:[{code:'strapi-author'}]},
      {roles:[...reviewer.roles,{code:'strapi-super-admin'}]}]) {
    assert.equal(supportReviewer({...reviewer,...mismatch}),false);
  }
  const admins = app.db.query('admin::user');
  const role = await app.db.query('admin::role').findOne({where:{code:'strapi-super-admin'}});
  const actor = await admins.create({data:{firstname:'Test',lastname:'Reviewer',
    email:'reviewer@example.invalid',isActive:true,blocked:false,roles:[role.id]}});
  const {privateKey,publicKey} = generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  const evidence = () => randomBytes(32).toString('hex');
  const report = (scope,decision='pass',at=Date.now()) => {
    const fields = {scope,at,decision,sanctions:evidence(),source:evidence(),assessment:evidence()};
    const data = Buffer.from(JSON.stringify([manualProvider,...Object.values(fields)]));
    return {...fields,signature:sign('sha256',data,{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64')};
  };
  const inspect = () => businessReview(app,actor);
  const submit = r => submitBusinessReview(app,actor,r);
  const buy = (buyer,params=input) => accountInvoices(app,buyer,'live-tron',params);
  const orders = app.db.query('api::live-deposit.live-deposit');
  const cfg = {
    policy:evidence(),reviewer:actor.id,
    owner:createHash('sha256').update(owner.subject+'\n'+owner.email).digest('hex'),
    spki:publicKey.export({format:'der',type:'spki'}).toString('base64'),
  };
  process.env.SCORECHAIN_MODE='off';
  delete process.env.SCORECHAIN_API_KEY;
  delete process.env.SCORECHAIN_MIN_SCORE;
  assert.equal((await inspect()).state,'unassigned');
  const summary = buyer => accountInvoices(app,buyer,'portfolio',{view:'summary'});
  const terms = {slug:'apple-google-pay',quantity:1,quotedCents:500};
  const request = (buyer=owner,params=terms) => accountInvoices(app,buyer,'business-review',params);
  assert.deepEqual((await summary(owner)).businessReview,{state:'paused'});
  assert.deepEqual(await request(),{state:'paused'});
  assert.ok(!(await inspect()).request);
  await assert.rejects(buy(owner));
  process.env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(cfg);
  assert.deepEqual((await summary(owner)).businessReview,{state:'available'});
  for (const bad of [other,{...owner,subject:other.subject},{...owner,email:other.email}]) {
    assert.equal(await request(bad),null);
    assert.equal((await summary(bad)).businessReview,undefined);
  }
  for (const change of [{slug:'virtual-card'},{quantity:2},{quotedCents:1},{decision:'pass'},{subject:owner.subject}])
    assert.equal(await request(owner,{...terms,...change}),null);
  const [a,b]=await Promise.all([request(),request()]);
  assert.match(a.reference,/^SC-[0-9A-F]{10}$/);
  assert.deepEqual(a,b);
  assert.deepEqual((await summary(owner)).businessReview,a);
  assert.equal((await inspect()).request.reference,a.reference);
  assert.equal((await summary(owner)).paidBusinessPriceUsd,null);
  assert.equal(await orders.count({}),0);
  await assert.rejects(buy(owner));
  console.log('PASS: pinned Business request is visible to staff, idempotent and cannot create or approve a payment');
  const paused = {state:'paused',reference:a.reference};
  const assertPaused = async () => {
    assert.deepEqual((await summary(owner)).businessReview,paused);
    assert.deepEqual(await request(),paused);
    assert.equal(await orders.count({}),0);
  };
  delete process.env.SURF_BUSINESS_AML_MANDATE;
  await assertPaused();
  process.env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...cfg,owner:evidence()});
  await assertPaused();
  await assert.rejects(buy(owner));
  assert.equal((await inspect()).state,'unassigned');
  process.env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(cfg);
  for (const change of [{blocked:true},{isActive:false},{email:owner.email},{roles:[]}]) {
    await admins.update({where:{id:actor.id},data:change});
    await assertPaused();
    await admins.update({where:{id:actor.id},data:{blocked:false,isActive:true,email:actor.email,roles:[role.id]}});
  }
  process.env.SCORECHAIN_MODE='required';
  await assertPaused();
  process.env.SCORECHAIN_MODE='off';
  assert.deepEqual((await summary(owner)).businessReview,a);
  assert.deepEqual(await request(),a);
  console.log('PASS: unstaffed reviews pause without duplicate tickets and resume with the original reference');
  await assert.rejects(businessReview(app,{...actor,id:actor.id+1}));
  await assert.rejects(businessReview(app,{...actor,email:owner.email}));
  const pre=await inspect();
  assert.equal(pre.state,'payer');
  await assert.rejects(buy(owner,{...input,amlStatus:'clear',amlProvider:manualProvider}));
  const signed=report(pre.scope);
  await assert.rejects(submit({...signed,assessment:evidence()}));
  await assert.rejects(submit(report(pre.scope,'pass',Date.now()-86400001)));
  await assert.rejects(submit(report(pre.scope,'pass',Date.now()+3600000)));
  await assert.rejects(submit({...signed,actor:actor.id}));
  process.env.SCORECHAIN_MODE='required';
  await assert.rejects(submit(signed));
  process.env.SCORECHAIN_MODE='off';
  // Roll the hold back only in the fixture so the independent success case
  // can run on the same disposable database.
  const rollback = new Error('fixture rollback');
  await assert.rejects(app.db.transaction(async () => {
    assert.equal((await submit(report(pre.scope,'hold'))).state,'hold');
    await assert.rejects(submit(signed));
    await assert.rejects(buy(owner));
    throw rollback;
  }), e => e === rollback);
  assert.equal((await submit(signed)).state,'payer_verified');
  assert.equal((await summary(owner)).businessReview,undefined);
  await assert.rejects(submit(signed));
  await assert.rejects(buy(other));
  await assert.rejects(buy({...owner,email:other.email}));
  await assert.rejects(buy(owner,{...input,slug:'virtual-card'}));
  assert.equal((await accountInvoices(app,owner,'portfolio',{})).paidBusinessPriceUsd,5);
  assert.equal(await orders.count({}),0);
  return async (row,payer) => {
    assert.equal(row.amlProvider,manualProvider);
    assert.equal(row.amlStatus,'pending');
    assert.equal(row.nextCheckAt,null);
    assert.equal(row.scorechainMinimum,null);
    assert.equal(amlCleared(row),false);
    assert.equal((await accountInvoices(app,owner,'view',{reference:row.reference})).state,'aml_pending');
    await reconcileLiveDeposits(app);
    await assert.rejects(app.db.connection('surf_live_tron_deposits').where({id:row.id})
      .update({aml_status:'clear'}),/surf_izipay_aml_v2/);
    const pending=await inspect();
    assert.equal(pending.state,'transfer');
    assert.equal(pending.facts.sender,'41'+addressHex(payer));
    assert.equal(pending.facts.txId,row.txId);
    assert.equal(pending.facts.units,'5000000');
    await assert.rejects(submit(signed));
    await assert.rejects(submit({...report(pending.scope,'hold'),decision:'pass'}));
    await assert.rejects(submit(report(evidence())));
    await assert.rejects(app.db.transaction(async () => {
      assert.equal((await submit(report(pending.scope,'hold'))).state,'hold');
      assert.equal((await inspect()).state,'hold');
      await assert.rejects(submit(report(pending.scope)));
      throw rollback;
    }), e => e === rollback);
    const final=report(pending.scope);
    const results=await Promise.allSettled([submit(final),submit(final)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1,JSON.stringify(results));
    const cleared=await orders.findOne({where:{id:row.id}});
    assert.equal(amlCleared(cleared),true);
    const sales=await require('../dist/src/finance/manual-activation').liveSales(app,1);
    assert.doesNotMatch(JSON.stringify(sales),/signature|sanctions|assessment/);
    assert.equal((await inspect()).state,'transfer_verified');
    await assert.rejects(submit(final));
    const manual=cleared.amlDetails.manual;
    for(const change of [{customerRef:other.subject},{customerEmail:other.email},{reference:'live-'+evidence().slice(0,32)},
      {txId:evidence()},{transferIndex:2},{totalCents:501},{receivedUnits:'5000001'},{address:payer},
      {treasuryAddress:payer},{productSlug:'virtual-card'},{checkoutKind:'izipay_topup'},{amlProvider:null},
      {scorechainMinimum:88},{amlStatus:'review'},{additionalPaymentReview:true},{amlDetails:{manual:{...manual,transfer:signed}}},
      {amlDetails:{manual:{...manual,sender:'41'+'1'.repeat(40)}}},{amlDetails:{manual:{...manual,transfer:undefined}}}])
      assert.equal(amlCleared({...cleared,...change}),false,JSON.stringify(change));
    delete process.env.SURF_BUSINESS_AML_MANDATE;
    assert.equal(amlCleared(cleared),false);
    process.env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(cfg);
    await admins.delete({where:{id:actor.id}});
    return cleared;
  };
};
