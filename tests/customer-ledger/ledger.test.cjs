const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Ledger}=require('./ledger.ts');
const {compareAudit}=require('./reconcile.ts');
const {append,readModels}=require('./store.ts');
function seed() {
 const l=new Ledger();
 l.apply({kind:'deposit',id:'d',owner:'alice',network:'TRON',token:'fixture-USDT',tx:'fixture-tx',index:0,units:'570000000',confirmed:true});
 return l;
}
const aml={kind:'aml',id:'aml',deposit:'d',final:true,risk:10,sanctions:false,flags:false,verdict:'clear',evidence:'aml_fixture'};
function release(l) {
 l.apply(aml);
 l.apply({kind:'sweepStart',id:'sw1',deposit:'d',evidence:'sweep_sent'});
 l.apply({kind:'sweepDone',id:'sw2',deposit:'d',evidence:'sweep_confirmed'});
}
function ready() {
 const l=seed(); release(l);
 l.apply({kind:'convert',id:'fx',deposit:'d',cents:'57000',evidence:'fx'});
 l.apply({kind:'capital',id:'cap',issuer:'test-issuer',account:'a',cents:'100000'});
 return l;
}
const reserve={kind:'reserve',id:'load',owner:'alice',issuer:'test-issuer',account:'a',card:'card1',operationKey:'op',customer:'57000',net:'54720',fee:'1425',version:'fixture-gross'};
const statement={issuer:'test-issuer',account:'a',cardId:'card1',operationKey:'op',transferId:'transfer1',environment:'sandbox',currency:'USD',state:'credited',debitCents:56145,creditCents:54720,feeCents:1425};
const settlement={kind:'settle',id:'settle',load:'load',statement};
test('confirmed deposit only; dedupe across customers and idempotency conflict',()=>{
 const l=seed(), e=l.history()[0].event;
 assert.equal(l.apply(e),null);
 assert.throws(()=>l.apply({...e,owner:'bob'}),/conflict/);
 assert.throws(()=>l.apply({...e,id:'d2',owner:'bob'}),/duplicate/);
 assert.throws(()=>l.apply({...e,id:'d3',index:1,confirmed:false}),/unconfirmed/);
 assert.equal(l.customer('alice')[0].amlHold,'570000000');
});
test('unknown/threshold/sanctions/flag/nonfinal AML stays held',()=>{
 for(const patch of [{risk:null},{risk:60},{sanctions:true},{flags:true},{final:false}]) {
  const l=seed(); l.apply({...aml,...patch});
  assert.throws(()=>l.apply({kind:'sweepStart',id:'s',deposit:'d',evidence:'s'}),/AML/);
  assert.equal(l.customer('alice')[0].available,'0');
 }
});
test('sweep transit and actual confirmation, separate currency conversion, no dust',()=>{
 const l=seed(); l.apply(aml); l.apply({kind:'sweepStart',id:'s',deposit:'d',evidence:'s'});
 assert.equal(l.balance('A:transit:TRON','USDT'),'570000000');
 assert.equal(l.customer('alice')[0].available,'0');
 l.apply({kind:'sweepDone',id:'sd',deposit:'d',evidence:'sd'});
 assert.throws(()=>l.apply({kind:'convert',id:'fx',deposit:'d',cents:'56999',evidence:'fx'}),/exact/);
 l.apply({kind:'convert',id:'fx',deposit:'d',cents:'57000',evidence:'fx'});
 assert.equal(l.balance('X:fx','USDT'),'0'); assert.equal(l.balance('X:fx','USD'),'0');
 assert.equal(l.customer('alice')[1].available,'57000');
});
test('load reservation; timeout persists on replay; verified settle only once; fee split',()=>{
 let l=ready(); l.apply(reserve); l.apply({kind:'timeout',id:'t',load:'load'});
 l=new Ledger(l.history().map(r=>r.event));
 assert.equal(l.customer('alice')[1].reserved,'57000');
 assert.throws(()=>l.apply({...reserve,id:'other',operationKey:'other'}),/card locked/);
 assert.throws(()=>l.apply({...settlement,statement:{...statement,account:'other'}}),/mismatch/);
 assert.throws(()=>l.apply({...settlement,statement:{...statement,feeCents:1}}),/amount/);
 l.apply(settlement); assert.equal(l.apply(settlement),null);
 assert.throws(()=>l.apply({...settlement,id:'s2'}),/terminal/);
 assert.equal(l.balance('L:card:alice:test-issuer:a:card1','USD'),'54720');
 assert.equal(l.balance('R:topup','USD'),'2280');
 assert.equal(l.balance('D:issuer','USD'),'1425');
 assert.equal(l.customer('alice')[1].reserved,'0');
 for(const {lines} of l.history()) for(const c of ['USDT','USD','TRX']) assert.equal(lines.filter(x=>x.currency===c).reduce((a,x)=>a+(x.debit?1n:-1n)*BigInt(x.units),0n),0n);
 assert.deepEqual(compareAudit(l.history(),'test-issuer','a',{total:1,failed:0,debitCents:56145,creditCents:54720,feeCents:1425}),{total:1,failed:0,debitCents:56145,creditCents:54720,feeCents:1425});
 assert.throws(()=>compareAudit(l.history(),'test-issuer','a',{total:1,failed:0,debitCents:56145,creditCents:54720,feeCents:0}),/mismatch/);
});
test('failed issuer releases both reserves; nonzero failure rejected',()=>{
 const l=ready(); l.apply(reserve);
 assert.throws(()=>compareAudit(l.history(),'test-issuer','a',{total:0,failed:0,debitCents:0,creditCents:0,feeCents:0}),/unresolved/);
 assert.throws(()=>l.apply({...settlement,statement:{...statement,state:'failed'}}),/failure/);
 l.apply({...settlement,statement:{...statement,state:'failed',debitCents:0,creditCents:0,feeCents:0}});
 assert.equal(l.customer('alice')[1].available,'57000');
 assert.equal(l.balance('A:issuer:test-issuer:a','USD'),'100000');
});
test('cross-card overdraw fails atomically; no impact on replay',()=>{
 const l=ready(); l.apply(reserve); const before=l.history();
 assert.throws(()=>l.apply({...reserve,id:'load2',card:'card2',operationKey:'op2'}),/insufficient/);
 assert.deepEqual(l.history(),before);
});
test('refund pending, partial USDT, failed USD releases once, AML blocked',()=>{
 const l=seed();
 assert.throws(()=>l.apply({kind:'refundReserve',id:'r',owner:'alice',currency:'USDT',network:'TRON',units:'1000000',approval:'fixture-approved'}),/insufficient/);
 release(l);
 l.apply({kind:'refundReserve',id:'r',owner:'alice',currency:'USDT',network:'TRON',units:'1000000',approval:'fixture-approved'});
 l.apply({kind:'refundDone',id:'done',refund:'r',evidence:'fixture-chain'});
 assert.equal(l.customer('alice')[0].available,'569000000');
 assert.throws(()=>l.apply({kind:'refundDone',id:'again',refund:'r',evidence:'fixture-chain'}),/pending/);
 const u=ready(); u.apply({kind:'refundReserve',id:'r',owner:'alice',currency:'USD',units:'100',approval:'ok'});
 u.apply({kind:'refundFailed',id:'failed',refund:'r',evidence:'verified-failure'});
 assert.equal(u.customer('alice')[1].available,'57000');
});
test('separate gas expense and issuance revenue; no float',()=>{
 const l=ready(); l.apply({kind:'gasCapital',id:'g',units:'10000000',evidence:'fixture'});
 l.apply({kind:'gasExpense',id:'ge',units:'123456',evidence:'fixture'});
 l.apply({kind:'issuance',id:'i',owner:'alice',order:'order1',cents:'4900',evidence:'fixture'});
 assert.equal(l.balance('D:gas','TRX'),'123456');
 assert.equal(l.balance('R:issuance','USD'),'4900');
 assert.throws(()=>l.apply({kind:'gasExpense',id:'g2',units:'1.23',evidence:'fixture'}),/invalid/);
});
test('store refuses other database and read-only model denies non-admin',async()=>{
 const fake={query:async()=>({rows:[{db:'postgres'}]})};
 await assert.rejects(append(fake,reserve),/offline/);
 await assert.rejects(readModels(fake,'customer','balances'),/forbidden/);
});
