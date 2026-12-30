// Isolated browser storage with real Web Crypto. No network or production fixtures.
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {createHash,verify,randomBytes}=require('node:crypto');
const ts=require('typescript');

function load(name,deps={},indexedDB,isSecureContext=true) {
  const {outputText}=ts.transpileModule(readFileSync('src/admin/finance/'+name+'.ts','utf8'),
    {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  const api={};
  Function('exports','require','indexedDB','globalThis',outputText)(api,path=>deps[path],indexedDB,{isSecureContext});
  return api;
}

// Only the asynchronous get/add subset used by the reviewer's key slot.
function memoryDB(rows) {
  const db={close(){},transaction(table,mode){
    const tx={objectStore:()=>({
      get(id){
        const req={};
        queueMicrotask(()=>{req.result=rows.get(id);req.onsuccess();tx.oncomplete();});
        return req;
      },
      add(value,id){
        assert.equal(mode,'readwrite');
        assert.equal(rows.has(id),false);
        rows.set(id,value);
      },
    })};
    return tx;
  }};
  return {open(){
    const req={result:db};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }};
}

const digest=value=>createHash('sha256').update(value).digest('hex');
const owner=digest('surf-account-6\npilot@example.invalid');
const key=load('reviewerKey');
const device=rows=>load('reviewerDevice',{'./reviewerKey':key},memoryDB(rows));

test('device enrollment proves possession and reuses the encrypted key after a wrong password or reload',async()=>{
  const previous=JSON.stringify([key.pilot,2,owner]);
  const rows=new Map([[previous,'previous reviewer vault']]);
  const password=randomBytes(24).toString('hex');
  const first=await device(rows).enrollOnDevice(owner,password);
  assert.deepEqual(Object.keys(first).sort(),['backup','proof','spki']);
  await key.verifyProof(owner,first.spki,first.proof);
  assert.ok(first.backup instanceof File);
  const backup=await first.backup.text();
  assert.equal(rows.size,2);
  assert.equal(rows.get(JSON.stringify([key.pilot,1,owner])),backup);
  assert.equal(rows.get(previous),'previous reviewer vault');
  assert.equal(backup.includes(password),false);
  assert.equal((await key.openVault(first.backup,password,owner)).spki,first.spki);
  await assert.rejects(device(rows).enrollOnDevice(owner,password+'x'));
  const again=await device(rows).enrollOnDevice(owner,password);
  await key.verifyProof(owner,again.spki,again.proof);
  assert.equal(again.spki,first.spki);
  assert.equal(await again.backup.text(),backup);
  assert.equal(rows.size,2);
});

test('a separate hold decision uses the enrolled device key without importing a file',async()=>{
  const rows=new Map();
  const password=randomBytes(24).toString('hex');
  const {spki}=await device(rows).enrollOnDevice(owner,password);
  const scope=digest('isolated test case');
  const inputs=['test sanctions','test source','test assessment'];
  const files=inputs.map((value,i)=>new File([value],i+'.txt'));
  const {report,proof,spki:used,newBackup}=await device(rows).signOnDevice({
    owner,spki,password,scope,decision:'hold',files,
  });
  assert.equal(used,spki);
  assert.equal(newBackup,undefined);
  await key.verifyProof(owner,spki,proof);
  assert.equal(report.decision,'hold');
  const payload=JSON.stringify(['manual_business_v1',scope,report.at,'hold',...inputs.map(digest)]);
  assert.ok(verify('sha256',Buffer.from(payload),{key:Buffer.from(spki,'base64'),
    type:'spki',format:'der',dsaEncoding:'ieee-p1363'},Buffer.from(report.signature,'base64')));
});

test('an invalid owner, short password or insecure browser cannot create a key or access device storage',async()=>{
  let creations=0,opens=0;
  const blocked={open(){opens++; throw Error();}};
  const guarded={...key,createVault(){creations++; throw Error();}};
  const password=randomBytes(24).toString('hex');
  for (const [subject,secret,secure] of [[owner+'!',password,true],[owner,'short',true],[owner,password,false]]) {
    const {enrollOnDevice}=load('reviewerDevice',{'./reviewerKey':guarded},blocked,secure);
    await assert.rejects(enrollOnDevice(subject,secret));
  }
  assert.equal(opens,0);
  assert.equal(creations,0);
});

test('automatic reports sign the final edited rationale and only digests leave the device',async()=>{
  const {buildReports,reportFiles,initialFindings,draftRationale}=load('reviewReports');
  const rows=new Map();
  const password=randomBytes(24).toString('hex');
  const {spki}=await device(rows).enrollOnDevice(owner,password);
  const scope=digest('isolated case');
  const generatedAt=Date.now();
  const receipt={reference:'live-'+'b'.repeat(32),address:'T'+'a'.repeat(33),txId:digest('tx'),index:1,
    screeningEventId:'e'.repeat(32),transferKey:'tron-mainnet:'+digest('tx')+':1',
    sender:'41'+'b'.repeat(40),receivedAt:generatedAt-90000,units:'5000000',tatumSender:'not_listed',screenedAt:generatedAt-1000};
  const facts={stage:'payer',units:receipt.units,contract:'test-contract',reviewer:1};
  const packet={facts,reference:receipt.reference,scope,receipt,generatedAt};
  const findings={...initialFindings,rationale:draftRationale(packet),holdReason:'Confidential missing source case'};
  const unedited=buildReports(packet,findings,'hold');
  const rationale=findings.rationale+' Private reviewer note.';
  const docs=buildReports(packet,{...findings,rationale},'hold');
  assert.ok(docs[2].text.includes(rationale) && docs[2].text.includes(findings.holdReason));
  const {report}=await device(rows).signOnDevice({owner,spki,scope,decision:'hold',password,files:reportFiles(docs)});
  assert.doesNotMatch(JSON.stringify(report),/Confidential|missing source|Private reviewer note|not_listed/);
  assert.notEqual(report.assessment,digest(unedited[2].text));
  assert.deepEqual([report.sanctions,report.source,report.assessment],docs.map(d=>digest(d.text)));
  const payload=JSON.stringify(['manual_business_v1',scope,report.at,'hold',...docs.map(d=>digest(d.text))]);
  assert.ok(verify('sha256',Buffer.from(payload),{key:Buffer.from(spki,'base64'),
    type:'spki',format:'der',dsaEncoding:'ieee-p1363'},Buffer.from(report.signature,'base64')));
});

test('both pilot reports from the device verify against the server facts with Tatum address evidence',async()=>{
  const {createPublicKey}=require('node:crypto');
  const contract='TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
  const server=load('../../finance/manual-aml-evidence',{
    'node:crypto':require('node:crypto'),'./custody':{mainnets:{TRON:{tokens:{USDT:contract}}}},
    './issuers/paid-key':{},
  });
  const ui=load('reviewReports');
  const rows=new Map();
  const password=randomBytes(24).toString('hex');
  const {spki}=await device(rows).enrollOnDevice(owner,password);
  const c={owner,subject:'surf-account-6',email:'pilot@example.invalid',reviewer:key.reviewerId,pilot:key.pilot,
    key:createPublicKey({key:Buffer.from(spki,'base64'),type:'spki',format:'der'})};
  const now=Date.now(),txId=digest('isolated deposit'),sender='41'+'c'.repeat(40);
  const row={amlProvider:server.manualProvider,customerRef:c.subject,customerEmail:c.email,checkoutKind:'paid_izipay',
    issuerProvider:'izipay',productSlug:'apple-google-pay',totalCents:500,reference:'live-'+'e'.repeat(32),
    address:'T'+'a'.repeat(33),treasuryAddress:'T'+'b'.repeat(33),txId,transferIndex:0,
    openedAt:new Date(now-300000),receivedAt:new Date(now-90000),expiresAt:new Date(now+300000),
    amlDetails:{manual:{intake:server.reservedIntake}}};
  const receipt={reference:row.reference,address:row.address,txId,index:0,sender,
    receivedAt:row.receivedAt.getTime(),units:'5000000',tatumSender:'not_listed',screenedAt:now-60000,
    screeningEventId:'f'.repeat(32),transferKey:'tron-mainnet:'+txId+':0'};
  async function review(facts){
    const scope=server.scopeOf(facts);
    const packet={facts,scope,subject:c.subject,reference:row.reference,receipt,generatedAt:Date.now()};
    const v={...ui.initialFindings,sourceRef:'fixture-'+facts.stage,rationale:ui.draftRationale(packet),
      sanctionsChecked:true,sourceChecked:true,riskChecked:true};
    const docs=ui.buildReports(packet,v,'pass');
    const {report}=await device(rows).signOnDevice({owner,spki,scope,decision:'pass',password,files:ui.reportFiles(docs)});
    assert.equal(report.sanctions,digest(docs[0].text));
    assert.equal(server.authentic(c,facts,report),true);
    assert.equal(server.authentic(c,facts,{...report,sanctions:digest('replacement')}),false);
    return report;
  }
  const admission=await review(server.admissionFacts(c,row.treasuryAddress));
  row.amlDetails.manual.admission=admission;
  assert.equal(server.validAdmission(c,row),true);
  receipt.payerReports={sanctions:admission.sanctions,source:admission.source};
  const transfer=await review(server.transferFacts(c,row,sender));
  assert.notEqual(transfer.assessment,admission.assessment);
  assert.equal(server.authentic(c,server.transferFacts(c,{...row,transferIndex:1},sender),transfer),false);
});
