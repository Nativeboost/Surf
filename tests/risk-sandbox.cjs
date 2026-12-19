const {test} = require('node:test');
const assert = require('node:assert/strict');
const {riskSandbox} = require('../dist/src/finance/risk-sandbox');
const {amlCleared} = require('../dist/src/finance/amlbot');
const match = {http:200,result:'match',amlClearance:false};
for (const [name,reply,pass] of [
  ['OFAC replay',match,true], ['negative control mismatch',{...match,result:'no_match'},false],
  ['429',{...match,http:429},false], ['malformed',{},false], ['timeout',null,false],
  ['unsafe response',{...match,amlClearance:true},false],
]) test(name,()=>{
  const row=riskSandbox(reply);
  assert.equal(row.passed,pass);
  assert.equal(row.reason==='scorechain_sanctions',pass);
  assert.equal(amlCleared(row),false);
  assert.equal(row.paymentState,'review');
  assert.equal(row.sweepState,'review');
  assert.equal(row.nextCheckAt,null);
});
test('no false pass on missing receipt or elevated AMLBot score',()=>{
  assert.equal(riskSandbox(match,false).passed,false);
  assert.equal(riskSandbox(match,true,60).passed,false);
});

test('Scorechain veto overrides an otherwise eligible mock receipt',()=>{
  const receipt={txId:'a'.repeat(64),address:'T'+'A'.repeat(33),transferIndex:0,receivedUnits:'5000000'};
  const initial={...receipt,amlStatus:'clear',amlDetails:{uid:'123',score:0.12,threshold:60,
    txId:receipt.txId,address:receipt.address,transferIndex:0,units:receipt.receivedUnits}};
  assert.equal(amlCleared(initial),true);
  const held={...initial,...riskSandbox(match)};
  assert.equal(held.reason,'scorechain_sanctions');
  assert.equal(amlCleared(held),false);
  assert.equal(amlCleared({...held,...riskSandbox(null)}),false);
});
