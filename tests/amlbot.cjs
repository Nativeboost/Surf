const {test} = require('node:test');
const {readFileSync} = require('node:fs');
const {parseConfigFileTextToJson} = require('typescript');
const worker = parseConfigFileTextToJson('wrangler.jsonc',readFileSync(require.resolve('../wrangler.jsonc'),'utf8')).config;
const assert = require('node:assert/strict');
const {screenDeposit,amlCleared,amlConfig,amlQueue} = require('../dist/src/finance/amlbot');
const {acceptedReceipt} = require('../dist/src/finance/manual-activation');
const {reconcileTreasury} = require('../dist/src/finance/tron-collection');

const txId = 'b'.repeat(64);
const address = 'T'+'A'.repeat(33);
const tokenDetails={code:'USDT',precision:6,issuer:require('../dist/src/finance/custody').mainnets.TRON.tokens.USDT};
const result = {amount:1000000,tokenDetails,uid:'123',asset:'TRX',address,tx:txId,flow:'advanced',direction:'deposit',
  status:'success',riskscore:0.12,signals:{sanctions:0}};
const order = {id:1,address,txId,transferIndex:0,receivedUnits:'1000000',totalCents:100,
  amlStatus:'queued',paymentState:'received',sweepState:'waiting',receivedAt:new Date().toISOString()};

function setup(t) {
  const env = {...process.env};
  Object.assign(process.env,{AMLBOT_ENABLED:'true',AMLBOT_ACCESS_ID:'99',
    AMLBOT_ACCESS_KEY:'test-only',AMLBOT_REVIEW_PERCENT:worker.vars.AMLBOT_REVIEW_PERCENT});
  t.after(()=>{for(const k of Object.keys(process.env).filter(k=>k.startsWith('AMLBOT_'))) {
    if (k in env) process.env[k]=env[k]; else delete process.env[k];
  }});
}

for (const [name,overrides,reason] of [
  ['just below threshold',{riskscore:0.5999},undefined],
  ['sanctions with zero score',{riskscore:0,signals:{sanctions:0.000001}},'sanctions'],
  ['threshold inclusive',{riskscore:0.6},'threshold'],
  ['sanctions at low risk',{signals:{sanctions:0.001}},'sanctions'],
  ['flagged counterparty',{hasBlackListFlag:true},'blacklist'],
  ['different token',{tokenDetails:{...tokenDetails,issuer:'different'}},'transfer_mismatch'],
  ['different amount',{amount:1000001},'transfer_mismatch'],
  ['blacklist',{blackListsConnections:'BlackListIn'},'blacklist'],
  ['missing score',{riskscore:undefined},'invalid_response'],
  ['invalid score',{riskscore:1.1},'invalid_response'],
  ['different tx',{tx:'f'.repeat(64)},'invalid_response'],
  ['different recipient',{address:'other'},'invalid_response'],
  ['wrong direction',{direction:'withdrawal'},'invalid_response'],
  ['wrong chain',{asset:'ETH'},'invalid_response'],
  ['unexpected mode',{flow:'lite'},'invalid_response'],
  ['failed response',{status:'error'},'invalid_response'],
  ['lost submission',null,'unavailable'],
  ['interrupted submission',null,'interrupted'],
  ['missing config',null,'configuration'],
  ['mismatched UID',{uid:'456'},'invalid_response'],
  ['expired polling window',null,'timeout'],
  ['transient recheck failure',null,'unavailable'],
  ['valid result',{},undefined],
]) {
  test('AMLBot '+name, async t=>{
    setup(t);
    const row={...order};
    if(name==='interrupted submission') row.amlStatus='checking';
    if(name==='missing config') delete process.env.AMLBOT_ACCESS_KEY;
    if(['mismatched UID','expired polling window','transient recheck failure'].includes(name)){
      row.amlStatus='pending';
      row.amlDetails={uid:'123',attempts:name==='expired polling window'?15:1};
    }
    const send=t.mock.method(global,'fetch',async()=>{
      if(!overrides) throw Error('connection lost');
      return Response.json({result:true,data:{...result,...overrides}});
    });
    const events=[];
    const app={db:{transaction:fn=>fn({}),query:()=>({
      updateMany:async({where,data})=>{
        if(where.amlStatus!==row.amlStatus) return {count:0};
        Object.assign(row,data);return {count:1};
      },
      findOne:async()=>row,create:async({data})=>events.push(data),
    })}};
    const input={...row};
    await Promise.all([screenDeposit(app,input),screenDeposit(app,input)]);
    assert.equal(send.mock.callCount(),['interrupted','configuration','timeout'].includes(reason)?0:1);
    assert.equal(events.length,1);
    assert.doesNotMatch(JSON.stringify(events),/test-only|accessId|token"/);
    assert.equal(row.amlDetails.reason,reason);
    const pending=name==='transient recheck failure';
    assert.equal(row.amlStatus,pending?'pending':reason?'review':'clear');
    assert.equal(acceptedReceipt(app,row),!reason);
    assert.equal(amlCleared({...row,transferIndex:1}),false);
    if(reason) {
      assert.equal(row.paymentState,pending?'received':'review');
      if(!pending) assert.equal(row.nextCheckAt,null);
      await reconcileTreasury({}, {...row,paymentState:'received',treasuryAddress:'treasury'});
    }
  });
}

test('AMLBot legacy, overpayment and configuration rules', t=>{
  setup(t);
  assert.equal(amlConfig().threshold,60);
  assert.equal(amlCleared({}),true);
  assert.equal(amlQueue({},100).amlStatus,'queued');
  delete process.env.AMLBOT_ENABLED;
  assert.equal(amlQueue({amlStatus:'required'},100).amlStatus,'queued');
  assert.deepEqual(amlQueue({},100),{});
  for(const threshold of ['0','101','NaN','']) {
    process.env.AMLBOT_REVIEW_PERCENT=threshold;
    assert.equal(amlConfig(),null);
  }
});
