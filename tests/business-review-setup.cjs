// Isolated contract test. No provider or live credentials.
const assert = require('node:assert/strict');
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { createHash } = require('node:crypto');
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
const manual=load('manual-aml',{'@strapi/utils':{errors:{ForbiddenError:Error}}});
const {reviewSetup}=load('business-review-setup',{
  '@strapi/utils':{errors:{ForbiddenError:Error}},
  './manual-aml':manual,
  './manual-aml-evidence':{mandate:()=>null},
  './issuers/paid-key':{businessKeyStatus:()=>({businessKeyBound:true})},
  './receiving-wallet':{receivingConfig:async()=>({})},
  './paid-card-policy':{issuanceConfig:()=>null,paidWebhookSecret:()=>true,topUpLimits:()=>true},
});
function app(row) {
  return {db:{dialect:{client:'postgres'},query(name){
    assert.equal(name,'admin::user');
    return {findOne:async ({where})=>{
      assert.deepEqual(where,{id:2,isActive:true,blocked:false});
      return row;
    }};
  }}};
}
test('only the active, dedicated reviewer receives a personalized signer',async()=>{
  const owner=createHash('sha256').update('surf-account-6\npilot@example.invalid').digest('hex');
  const result=await reviewSetup(app(reviewer),reviewer);
  assert.equal(result.checks.enrolled,false);
  assert.equal(result.checks.issue,false);
  assert.ok(result.signer.includes(owner));
  assert.ok(!result.signer.includes('__VERIFIED_OWNER__'));
  assert.ok(!result.signer.includes(env.SURF_BUSINESS_PILOT_EMAIL));
  const status=await reviewSetup(app(reviewer),admin);
  assert.deepEqual(Object.keys(status),['checks']);
  assert.deepEqual(status.checks,result.checks);
  await assert.rejects(reviewSetup(app(null),reviewer));
  await assert.rejects(reviewSetup(app(admin),reviewer));
  await assert.rejects(reviewSetup(app(reviewer),{...reviewer,id:3}));
  await assert.rejects(reviewSetup(app(reviewer),{...reviewer,roles:[]}));
  env.SURF_BUSINESS_PILOT_SUBJECT='surf-account-999';
  assert.equal((await reviewSetup(app(reviewer),reviewer)).signer,undefined);
  env.SURF_BUSINESS_PILOT_SUBJECT='surf-account-6';
  env.SCORECHAIN_MODE=undefined;
  assert.equal((await reviewSetup(app(reviewer),reviewer)).signer,undefined);
});
