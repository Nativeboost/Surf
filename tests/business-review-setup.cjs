// Isolated contract test. No provider or live credentials.
const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { createHash,generateKeyPairSync,sign } = require('node:crypto');
const ts = require('typescript');
function load(name, dependencies) {
  const source = readFileSync('src/finance/'+name+'.ts','utf8');
  const {outputText} = ts.transpileModule(source,{compilerOptions:{
    module: ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }});
  const api={};
  Function('exports','require','process',outputText)(api, path=>{
    if (path.startsWith('node:')) return require(path);
    return dependencies[path] ?? {};
  },{env,cwd:()=>process.cwd()});
  return api;
}
const env={SURF_BUSINESS_PILOT_SUBJECT:'surf-account-6',
  SURF_BUSINESS_PILOT_EMAIL:'pilot@example.invalid',SCORECHAIN_MODE:'off'};
const reviewer={id:2,email:'support@surf.cards',roles:[{code:'surf-business-aml-reviewer-my6pqw25'}]};
const admin={id:1,email:'operator@example.invalid',roles:[{code:'strapi-super-admin'}]};
const utils={errors:{ForbiddenError:Error,ValidationError:Error}};
const binding={businessKeyStatus:()=>({businessKeyBound:true}),paidKeyAllows:()=>true};
const evidence=load('manual-aml-evidence',{'./issuers/paid-key':binding,'./custody':{mainnets:{TRON:{tokens:{USDT:'test-contract'}}}}});
const receiving={'./receiving-wallet':{receivingConfig:async()=>({treasury:'fixture-treasury'})}};
const manual=load('manual-aml',{'@strapi/utils':utils,'./manual-aml-evidence':evidence,...receiving});
const {reviewSetup,createBusinessMandate}=load('business-review-setup',{
  '@strapi/utils':utils,
  './manual-aml':manual,
  './manual-aml-evidence':evidence,
  './issuers/paid-key':binding,
  ...receiving,
  './paid-card-policy':{issuanceConfig:()=>null,paidWebhookSecret:()=>true,topUpLimits:()=>true},
});
function app(row,order=false) {
  const slots=new Map();
  return {store:()=>({get:async({key})=>slots.get(key),set:async({key,value})=>slots.set(key,value)}),
  db:{dialect:{client:'postgres'},transaction:fn=>fn({trx:{raw:async()=>{}}}),query(name){
    if(name==='api::live-deposit.live-deposit')return {findOne:async()=>order};
    if(name==='api::flex-pilot-card.flex-pilot-card')return {count:async()=>0};
    assert.equal(name,'admin::user');
    return {findOne:async ({where})=>{
      assert.deepEqual(where,{id:2,isActive:true,blocked:false});
      return row;
    }};
  }}};
}
const owner=createHash('sha256').update('surf-account-6\npilot@example.invalid').digest('hex');
function prove({privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'})) {
  const spki=publicKey.export({type:'spki',format:'der'}).toString('base64');
  const proof=sign('sha256',Buffer.from(JSON.stringify([evidence.pilotScope,owner,2,spki])),
    {key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  return {spki,proof};
}
test('a single signed review enrolls the device but cannot unlock payment without an independent matching pin',async()=>{
  const buyer={subject:env.SURF_BUSINESS_PILOT_SUBJECT,email:env.SURF_BUSINESS_PILOT_EMAIL};
  const wallet='fixture-treasury';
  for (const decision of ['hold','pass']) {
    const actor={...reviewer};
    const db=app(actor);
    const key=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
    const grant=prove(key);
    const {intake}=await reviewSetup(db,actor);
    assert.equal(intake.facts.treasury,wallet);
    assert.equal(intake.facts.owner,owner);
    assert.equal(intake.facts.stage,'payer');
    assert.equal(intake.facts.units,'5000000');
    assert.equal(intake.scope,evidence.scopeOf(intake.facts));
    assert.equal((await reviewSetup(db,admin)).intake,undefined);
    const signed=(at=Date.now(),scope=intake.scope)=>{
      const fields={scope,at,decision,sanctions:'b'.repeat(64),source:'c'.repeat(64),assessment:'d'.repeat(64)};
      const signature=sign('sha256',Buffer.from(JSON.stringify([evidence.manualProvider,...Object.values(fields)])),
        {key:key.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
      return {...fields,signature};
    };
    const report=signed();
    const payload={...grant,report};
    const admit=(to=wallet)=>manual.manualAdmission(db,buyer,to);
    await assert.rejects(createBusinessMandate(db,admin,payload));
    await assert.rejects(createBusinessMandate(app(reviewer,true),actor,payload));
    for (const bad of [
      {...payload,privateKey:'forbidden'}, {...prove(),report},
      {...grant,report:signed(Date.now()+3600000)}, {...grant,report:signed(Date.now()-86400001)},
      {...grant,report:signed(Date.now(),'f'.repeat(64))},
      {...grant,report:{...report,assessment:report.source}},
      {...grant,report:{...report,decision:decision==='pass'?'hold':'pass'}},
    ]) await assert.rejects(createBusinessMandate(db,actor,bad));
    assert.equal((await reviewSetup(db,admin)).proposal,undefined);
    assert.equal(await manual.payerReview(db,buyer.subject),undefined);
    const proposal=await createBusinessMandate(db,actor,payload);
    assert.deepEqual(proposal,{pilot:evidence.pilotScope,reviewer:2,owner,...grant});
    const staged=await reviewSetup(db,admin);
    assert.equal(staged.awaitingBinding,true);
    assert.equal(staged.checks.enrolled,false);
    assert.ok(!JSON.stringify(staged).includes(report.signature));
    assert.equal((await reviewSetup(db,actor)).intake,undefined);
    await assert.rejects(createBusinessMandate(db,actor,payload));
    assert.equal(await admit(),null);
    env.SURF_BUSINESS_AML_MANDATE=JSON.stringify({...proposal,...prove()});
    assert.equal((await reviewSetup(db,actor)).conflict,true);
    assert.equal(await admit(),null);
    env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(proposal);
    assert.equal((await reviewSetup(db,actor)).device.spki,grant.spki);
    assert.equal((await reviewSetup(db,admin)).device,undefined);
    assert.equal(await admit('other-treasury'),null);
    assert.equal(await manual.manualAdmission(db,{...buyer,subject:'surf-account-1'},wallet),null);
    assert.deepEqual(await admit(),decision==='pass'?report:null);
    actor.roles=[];
    assert.equal(await admit(),null);
    delete env.SURF_BUSINESS_AML_MANDATE;
    assert.equal(await admit(),null);
    assert.deepEqual(await manual.payerReview(db,buyer.subject),report);
  }
});
test('only the dedicated reviewer can propose a key. Registration is not payment approval',async()=>{
  const db=app(reviewer);
  const key=prove();
  const first=await reviewSetup(db,reviewer);
  assert.equal(first.enrollmentOwner,owner);
  assert.equal(first.checks.enrolled,false);
  assert.equal(first.checks.issue,false);
  assert.deepEqual(Object.keys(await reviewSetup(db,admin)),['checks']);
  for(const actor of [admin,{...reviewer,id:3},{...reviewer,roles:[]}]){
    await assert.rejects(createBusinessMandate(db,actor,key));
  }
  await assert.rejects(createBusinessMandate(app(null),reviewer,key));
  await assert.rejects(createBusinessMandate(app(reviewer,true),reviewer,key));
  await assert.rejects(createBusinessMandate(db,reviewer,{...key,reviewer:2}));
  await assert.rejects(createBusinessMandate(db,reviewer,{...key,proof:prove().proof}));
  const proposed=await createBusinessMandate(db,reviewer,key);
  assert.deepEqual(proposed,{owner,reviewer:2,pilot:evidence.pilotScope,...key});
  assert.deepEqual(await createBusinessMandate(db,reviewer,key),proposed);
  await assert.rejects(createBusinessMandate(db,reviewer,prove()));
  assert.equal(evidence.mandate(),null);
  assert.equal(await manual.payerReview(db,'surf-account-6'),undefined);
  assert.deepEqual((await reviewSetup(db,admin)).proposal,proposed);
  assert.equal((await reviewSetup(db,reviewer)).signer,undefined);
  env.SURF_BUSINESS_AML_MANDATE=JSON.stringify(proposed);
  const enrolled=await reviewSetup(db,reviewer);
  assert.ok(enrolled.checks.enrolled);
  assert.ok(enrolled.signer.includes(key.spki));
  assert.ok(enrolled.signer.includes(owner));
  assert.ok(!enrolled.signer.includes(env.SURF_BUSINESS_PILOT_EMAIL));
  assert.equal((await reviewSetup(db,admin)).signer,undefined);
  await assert.rejects(createBusinessMandate(db,reviewer,key));
  env.SURF_BUSINESS_AML_MANDATE='{';
  assert.equal((await reviewSetup(db,reviewer)).conflict,true);
  await assert.rejects(createBusinessMandate(app(reviewer),reviewer,key));
  delete env.SURF_BUSINESS_AML_MANDATE;
});
test('policy and pilot scopes are explicit, distinct, and reject mixed data',()=>{
  const {spki,proof}=prove();
  const pilot={owner,reviewer:2,spki,proof,pilot:evidence.pilotScope};
  const policy='a'.repeat(64);
  const original={owner,reviewer:2,spki,policy};
  const legacy=evidence.admissionFacts(evidence.readMandate(original),'test');
  assert.equal(JSON.stringify(legacy),JSON.stringify({provider:'manual_business_v1',stage:'payer',owner,policy,reviewer:2,
    product:'apple-google-pay',quantity:1,network:'TRON-mainnet',contract:'test-contract',units:'5000000',treasury:'test'}));
  const scoped=evidence.admissionFacts(evidence.readMandate(pilot),'test');
  assert.ok(!('policy' in scoped));
  assert.notEqual(evidence.scopeOf(scoped),evidence.scopeOf(legacy));
  for(const bad of [{...pilot,policy},{...pilot,owner:policy},{...pilot,reviewer:1},{...pilot,proof:prove().proof},
    {...pilot,pilot:'other'},{...pilot,spki:prove().spki},{owner,reviewer:2,spki}])assert.equal(evidence.readMandate(bad),null);
});
test('only the active, dedicated reviewer receives a personalized signer',async()=>{
  const owner=createHash('sha256').update('surf-account-6\npilot@example.invalid').digest('hex');
  const result=await reviewSetup(app(reviewer),reviewer);
  assert.equal(result.checks.enrolled,false);
  assert.equal(result.checks.issue,false);
  assert.equal(result.enrollmentOwner,owner);
  assert.equal(result.signer,undefined);
  assert.ok(!JSON.stringify(result).includes(env.SURF_BUSINESS_PILOT_EMAIL));
  const status=await reviewSetup(app(reviewer),admin);
  assert.deepEqual(Object.keys(status),['checks']);
  assert.deepEqual(status.checks,result.checks);
  await assert.rejects(reviewSetup(app(null),reviewer));
  await assert.rejects(reviewSetup(app(admin),reviewer));
  await assert.rejects(reviewSetup(app(reviewer),{...reviewer,id:3}));
  await assert.rejects(reviewSetup(app(reviewer),{...reviewer,roles:[]}));
  env.SURF_BUSINESS_PILOT_SUBJECT='surf-account-999';
  assert.equal((await reviewSetup(app(reviewer),reviewer)).enrollmentOwner,undefined);
  env.SURF_BUSINESS_PILOT_SUBJECT='surf-account-6';
  env.SCORECHAIN_MODE=undefined;
  assert.equal((await reviewSetup(app(reviewer),reviewer)).enrollmentOwner,undefined);
});
