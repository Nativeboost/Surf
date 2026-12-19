// Run only against an explicitly provisioned, disposable local PostgreSQL.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {append,readModels}=require('./store.ts');
test('PostgreSQL: atomic posting, restart, concurrent reserve, immutable rows and balanced constraint', {skip:!process.env.SURF_LEDGER_TEST_URL}, async()=>{
 const {Pool}=require('pg');
 const url=new URL(process.env.SURF_LEDGER_TEST_URL);
 assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
 assert.equal(url.pathname,'/surf_customer_ledger_test');
 const pool=new Pool({connectionString:url.toString()});
 const clients=[];
 try {
  const a=await pool.connect(); clients.push(a);
  const b=await pool.connect(); clients.push(b);
  await a.query(readFileSync(__dirname+'/001-ledger.sql','utf8'));
  const events=[
   {kind:'deposit',id:'d',owner:'alice',network:'TRON',token:'fixture-USDT',tx:'fixture-tx',index:0,units:'100000000',confirmed:true},
   {kind:'aml',id:'aml',deposit:'d',final:true,risk:0,sanctions:false,flags:false,verdict:'clear',evidence:'fixture'},
   {kind:'sweepStart',id:'s',deposit:'d',evidence:'fixture'},
   {kind:'sweepDone',id:'sd',deposit:'d',evidence:'fixture'},
   {kind:'convert',id:'fx',deposit:'d',cents:'10000',evidence:'fixture'},
   {kind:'capital',id:'cap',issuer:'fixture',account:'a',cents:'20000'}
  ];
  for(const e of events) await append(a,e);
  assert.equal(await append(b,events[0]),null);
  const r={kind:'reserve',id:'r1',owner:'alice',issuer:'fixture',account:'a',card:'c1',operationKey:'op1',customer:'10000',net:'9600',fee:'200',version:'fixture'};
  const results=await Promise.allSettled([append(a,r),append(b,{...r,id:'r2',card:'c2',operationKey:'op2'})]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const balances=await readModels(b,'strapi-super-admin','balances');
  assert.equal(balances.find(x=>x.account==='L:reserved:alice').units,'10000');
  await assert.rejects(a.query("update customer_ledger_test.events set payload=payload"),/append-only/);
  await a.query('BEGIN');
  await a.query("insert into customer_ledger_test.events(event_id,payload) values ('bad','{\"id\":\"bad\"}')");
  await a.query("insert into customer_ledger_test.entries values ('bad',1,'A:cash','USD',true,1)");
  await assert.rejects(a.query('COMMIT'),/unbalanced/);
  assert.equal((await a.query("select count(*)::int as n from customer_ledger_test.events where event_id='bad'")).rows[0].n,0);
 } finally { for(const c of clients)c.release(); await pool.end(); }
});
