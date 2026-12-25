const {test}=require('node:test');
const assert=require('node:assert/strict');
const {existsSync}=require('node:fs');
const {join}=require('node:path');
const {Ledger}=require('./ledger.ts');
const {compareAudit}=require('./reconcile.ts');
const dist=join(__dirname,'../../dist/src/finance/issuers');
test('actual auditFunding contract: complete fixture journal, quoteLoad and statement', {skip:!existsSync(join(dist,'audit.js'))},async()=>{
 const {auditFunding}=require(join(dist,'audit.js'));
 const {programScope,quoteLoad}=require(join(dist,'program.js'));
 const {hash,transferKey,operations,entries}=require(join(dist,'journal.js'));
 const program={adapter:{id:'fixture',mode:'sandbox',account:'fixture-account'},product:'virtual-card',bin:'900001',tariff:{version:'fixture_v1',retailBps:400,costBps:250,fixedCents:0,basis:'gross',minimumNetCents:1000}};
 const quote=quoteLoad(10000,program.tariff);
 const {provider}=programScope(program), key=hash('fixture-operation'), card='card1', transfer='transfer1';
 const plan={...quote,cardId:card};
 const receipt={op:'fund',cardId:card,transferId:transfer,state:'credited',grossCents:quote.grossCents,netCents:quote.netCents};
 const statement={issuer:'fixture',account:'fixture-account',environment:'sandbox',currency:'USD',operationKey:key,cardId:card,transferId:transfer,state:'credited',debitCents:quote.grossCents,creditCents:quote.netCents,feeCents:quote.feeCents};
 const rows=[{operationKey:key,fundingPlan:plan,receipt,targetLock:null,transferKey:transferKey(provider,transfer)}];
 const journal=[{entryKey:key,kind:'reserve',grossCents:quote.grossCents,netCents:0},{entryKey:hash('close:'+key),closesKey:key,kind:'credit',grossCents:quote.grossCents,netCents:quote.netCents}];
 const app={db:{transaction:fn=>fn(),query:uid=>({findMany:async()=>uid===operations?rows:uid===entries?journal:[]})}};
 const result=await auditFunding(app,program,async()=>({snapshot:'fixture',next:null,lines:[statement]}));
 const l=new Ledger();
 for(const e of [
  {kind:'deposit',id:'d',owner:'alice',network:'TRON',token:'fixture-USDT',tx:'fixture-tx',index:0,units:'100000000',confirmed:true},
  {kind:'aml',id:'aml',deposit:'d',final:true,risk:0,sanctions:false,flags:false,verdict:'clear',evidence:'fixture'},
  {kind:'sweepStart',id:'s',deposit:'d',evidence:'fixture'},
  {kind:'sweepDone',id:'sd',deposit:'d',evidence:'fixture'},
  {kind:'convert',id:'fx',deposit:'d',cents:'10000',evidence:'fixture'},
  {kind:'capital',id:'cap',issuer:'fixture',account:'fixture-account',cents:'20000'},
  {kind:'reserve',id:'load',owner:'alice',issuer:'fixture',account:'fixture-account',card,operationKey:key,customer:String(quote.customerCents),net:String(quote.netCents),fee:String(quote.feeCents),version:quote.version},
  {kind:'settle',id:'settle',load:'load',statement}
 ]) l.apply(e);
 assert.deepEqual(compareAudit(l.history(),'fixture','fixture-account',result),result);
 await assert.rejects(auditFunding(app,program,async()=>({snapshot:'fixture',next:null,lines:[{...statement,feeCents:0}]})));
});
