// Browser contract with real Web Crypto and an isolated reviewer key.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {createHash,generateKeyPairSync,sign}=require('node:crypto');
const ts=require('typescript');
function load(name,deps={}) {
  const {outputText}=ts.transpileModule(readFileSync('src/admin/finance/'+name+'.ts','utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const api={};
  Function('exports','require',outputText)(api,path=>deps[path]);
  return api;
}
const key=load('reviewerKey');
const {canReview,registerMandate,MandateUnconfirmed}=load('reviewerMandate',{'./reviewerKey':key});
const owner=createHash('sha256').update('surf-account-6\npilot@example.invalid').digest('hex');
const pair=()=>generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const reviewer=pair();
function grant(keys=reviewer,subject=owner,id=1,pilot=key.pilot) {
  const spki=keys.publicKey.export({format:'der',type:'spki'}).toString('base64');
  const proof=sign('sha256',Buffer.from(JSON.stringify([pilot,subject,id,spki])),
    {key:keys.privateKey,dsaEncoding:'ieee-p1363'}).toString('base64');
  return {pilot,owner:subject,reviewer:id,spki,proof};
}
const file=value=>new File([JSON.stringify(value)],'mandate.json',{type:'application/json'});
const setup=proposal=>({proposal,checks:{assigned:true,manual:true,pinned:true,enrolled:false},
  registration:{role:'operator_reviewer'},awaitingBinding:true});
const pending=()=>new Promise(()=>{});
const data=grant();
const {spki,proof}=data;

test('only an active combined role can confirm a registration, even with a valid public proposal',async()=>{
  assert.equal(canReview(setup(data)),true);
  for(const registration of [undefined,{role:'reviewer'},{role:'operator'},{role:'other'}]){
    const stale={...setup(data),registration};
    assert.equal(canReview(stale),false);
    await assert.rejects(registerMandate({post:async()=>({data}),get:async()=>({data:stale})},owner,file(data)),
      MandateUnconfirmed);
  }
});

test('the existing enrollment and a signed public restore send only proof, then read back the original key',async()=>{
  const saved=grant();
  for (const input of [{spki,proof},file(data)]) {
    const calls=[];
    const stored=await registerMandate({
      async post(...args){calls.push(args); return {data};},
      async get(...args){calls.push(args); return {data:setup(saved)};},
    },owner,input);
    assert.deepEqual(calls,[['/surf-finance/business-mandate',{spki,proof}],['/surf-finance/business-review-setup']]);
    assert.deepEqual(stored,saved);
  }
});

test('wrong role, owner, pilot, signature, private material and invalid files fail before any request',async()=>{
  let calls=0;
  const client={post:()=>{calls++;},get:()=>{calls++;}};
  for (const input of [
    file(grant(reviewer,owner,2)),file({...grant(reviewer,owner,2),reviewer:1}),
    file(grant(reviewer,owner,3)),file(grant(reviewer,'a'.repeat(64))),file(grant(reviewer,owner,1,'other')),
    file({...data,reviewer:'1'}),file({...data,proof:grant(pair()).proof}),file({...data,spki:spki+' '}),
    file({...data,privateKey:'invalid'}),file({version:1,salt:'salt',iv:'iv',spki,sealed:'sealed'}),
    file({...data,proof:undefined}),file([data]),file(null),new File([],'empty.json'),
    new File(['{'],'bad.json'),new File([JSON.stringify(data).padEnd(4097)],'large.json'),
    {spki,proof,report:{}},{spki,proof:grant(pair()).proof},
  ]) await assert.rejects(registerMandate(client,owner,input));
  assert.equal(calls,0);
});

test('a lost POST response or timeout is recovered without a second write only when the same signed key is persisted',async()=>{
  for (const post of [async()=>{throw Error();},pending]) {
    let writes=0;
    const client={post:()=>{writes++; return post();},get:async()=>({data:setup(data)})};
    assert.deepEqual(await registerMandate(client,owner,file(data),15),data);
    assert.equal(writes,1);
    client.get=async()=>({data:setup(undefined)});
    await assert.rejects(registerMandate(client,owner,file(data),15),MandateUnconfirmed);
    assert.equal(writes,2);
  }
});

test('an unconfirmed, conflicted, mismatched or forbidden setup never reports successful enrollment',async()=>{
  const post=async()=>({data});
  for (const value of [
    undefined,{},setup(undefined),setup(grant(pair())),setup(grant(reviewer,owner,7)),
    setup(grant(reviewer,'b'.repeat(64))),setup({...data,proof:grant(pair()).proof}),
    {...setup(data),conflict:true},...['assigned','manual','pinned'].map(k=>({
      ...setup(data),checks:{...setup(data).checks,[k]:false},
    })),
  ]) await assert.rejects(registerMandate({post,get:async()=>({data:value})},owner,file(data)),MandateUnconfirmed);
  for (const get of [async()=>{throw Error();},pending]) {
    await assert.rejects(registerMandate({post,get},owner,{spki,proof},15),MandateUnconfirmed);
  }
  for (const denied of [{response:{status:403}},{status:401}]) {
    await assert.rejects(registerMandate({post:async()=>{throw denied;},get:async()=>({data:setup(data)})},
      owner,file(data)),MandateUnconfirmed);
  }
});
