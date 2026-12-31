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

test('checking the device and downloading a validated copy are local, read-only and sign no decision',async()=>{
  const rows=new Map(),api=device(rows);
  const password=randomBytes(24).toString('hex');
  const {spki,backup}=await api.enrollOnDevice(owner,password);
  const before=[...rows];
  const input={owner,spki};
  const copies=[];
  const save=file=>copies.push(file);
  assert.equal(await api.inspectReviewerKey(input),'device');
  assert.equal(await api.checkReviewerKey(input,'short',save),'short');
  assert.equal(await api.checkReviewerKey(input,password+'!',save),'locked');
  assert.equal(copies.length,0);
  assert.equal(await api.checkReviewerKey(input,password,save),'verified');
  assert.equal(copies.length,1);
  assert.equal(copies[0].name,'reviewer-private.json');
  assert.equal(await copies[0].text(),await backup.text());
  assert.deepEqual([...rows],before);
  const empty=new Map(),other=device(empty);
  assert.equal(await other.inspectReviewerKey(input),'missing');
  assert.equal(await other.checkReviewerKey(input,password),'missing');
  assert.equal(await other.checkReviewerKey({...input,backup},password),'verified');
  assert.equal(empty.size,0);
});

test('key check separates browser, import and proof errors and never exports a failed copy',async t=>{
  const rows=new Map(),api=device(rows);
  const password=randomBytes(24).toString('hex');
  const {spki,backup}=await api.enrollOnDevice(owner,password);
  const input={owner,spki,backup};
  const before=[...rows];
  for (const [operation,error,expected] of [
    ['deriveKey','NotSupportedError','browser'],
    ['unwrapKey','NotSupportedError','browser'],
    ['unwrapKey','DataError','importFailed'],
    ['unwrapKey','OperationError','locked'],
    ['sign','InvalidAccessError','browser'],
    ['verify','OperationError','proofFailed'],
  ]){
    const stub=t.mock.method(crypto.subtle,operation,async()=>{throw new DOMException('fixture',error);});
    try {
      assert.equal(await api.checkReviewerKey(input,password,()=>assert.fail()),expected);
      assert.equal(stub.mock.callCount(),1);
    } finally {stub.mock.restore();}
  }
  assert.deepEqual([...rows],before);
  assert.equal(await api.checkReviewerKey(input,password),'verified');
});

test('wallet, mandate and incorrect or corrupt copies never fall back to a working device',async()=>{
  const rows=new Map(),api=device(rows);
  const password=randomBytes(24).toString('hex');
  const {spki,backup}=await api.enrollOnDevice(owner,password);
  const original=JSON.parse(await backup.text());
  const cases=[
    [{name:'surf-receiving-keystore (2).json',text(){assert.fail();}},'wallet'],
    [{name:'mandate.json',text(){assert.fail();}},'public'],
    [new File(['{'],'broken.json'),'invalid'],
    [new File([JSON.stringify({...original,owner:digest('different')})],'other.json'),'mismatch'],
    [new File([JSON.stringify({...original,sealed:'AA=='})],'damaged.json'),'invalid'],
  ];
  const before=[...rows];
  for (const [file,result] of cases){
    const input={owner,spki,backup:file};
    assert.equal(await api.checkReviewerKey(input,password,()=>assert.fail()),result);
    await assert.rejects(api.signOnDevice({...input,password,scope:digest('scope'),decision:'hold',
      files:['one','two','three'].map(t=>new File([t],t))}));
  }
  assert.deepEqual([...rows],before);
});

test('a pinned encrypted backup takes precedence over stale storage without overwriting it',async()=>{
  const password=randomBytes(24).toString('hex');
  const {spki,backup}=await device(new Map()).enrollOnDevice(owner,password);
  const rows=new Map(),api=device(rows);
  await api.enrollOnDevice(owner,password+'-other');
  const before=[...rows];
  const unavailable=load('reviewerDevice',{'./reviewerKey':key},{open(){throw Error();}});
  const scope=digest('case'),files=['one','two','three'].map(t=>new File([t],t));
  assert.equal(await api.inspectReviewerKey({owner,spki}),'mismatch');
  assert.equal(await unavailable.inspectReviewerKey({owner,spki}),'storage');
  for(const client of [api,unavailable]) {
    const input={owner,spki,backup};
    assert.equal(await client.inspectReviewerKey(input),'backup');
    assert.equal(await client.checkReviewerKey(input,password),'verified');
    const signed=await client.signOnDevice({...input,password,files,scope,decision:'hold'});
    assert.equal(signed.spki,spki);
    assert.equal(signed.report.decision,'hold');
    await key.verifyProof(owner,spki,signed.proof);
  }
  assert.deepEqual([...rows],before);
  const old=JSON.parse(await backup.text());
  delete old.owner;
  const legacy=new File([JSON.stringify({...old,untrusted:'ignore'})],'legacy.json');
  const empty=new Map(),next=device(empty);
  const input={owner,spki,backup:legacy,files,scope,decision:'hold'};
  await assert.rejects(next.signOnDevice({...input,password:password+'!'}));
  assert.equal(empty.size,0);
  await next.signOnDevice({...input,password});
  assert.equal(await next.inspectReviewerKey({owner,spki}),'device');
  assert.equal([...empty.values()][0],await backup.text());
});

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

test('a replacement proves its exact case and keeps both signing keys usable in separate slots',async()=>{
  const rows=new Map(),api=device(rows);
  const first=randomBytes(24).toString('hex'),second=randomBytes(24).toString('hex');
  const {spki:oldSpki}=await api.enrollOnDevice(owner,first);
  const original=new Map(rows);
  const reference='live-'+'e'.repeat(32),incident='KR-'+'D'.repeat(24);
  const result=await api.prepareReplacement(owner,oldSpki,second,reference,incident);
  assert.deepEqual(Object.keys(result).sort(),['backup','proof','rotationProof','spki']);
  const {spki,proof,rotationProof,backup}=result;
  assert.notEqual(spki,oldSpki);
  assert.equal(backup.name,'reviewer-private-'+digest(spki).slice(0,16)+'.json');
  const encrypted=await backup.text();
  assert.equal(encrypted.includes(second),false);
  assert.deepEqual([...rows],[...original,[JSON.stringify([key.pilot,key.reviewerId,owner,spki]),encrypted]]);
  await key.verifyProof(owner,spki,proof);
  const payload=['surf-business-reviewer-rotation-v1',owner,reference,incident,oldSpki,spki];
  const valid=(fields,signer=spki,signature=rotationProof)=>verify('sha256',Buffer.from(JSON.stringify(fields)),
    {key:Buffer.from(signer,'base64'),type:'spki',format:'der',dsaEncoding:'ieee-p1363'},Buffer.from(signature,'base64'));
  assert.equal(valid(payload),true);
  assert.equal(valid(payload,oldSpki),false);
  assert.equal(valid(payload,spki,proof),false);
  for (let i=0;i<payload.length;i++) assert.equal(valid(payload.with(i,payload[i]+'!')),false);
  const reloaded=device(rows),bound={owner,spki};
  assert.equal(await reloaded.checkReviewerKey({owner,spki:oldSpki},first),'verified');
  assert.equal(await reloaded.checkReviewerKey(bound,first),'locked');
  const copies=[];
  assert.equal(await reloaded.checkReviewerKey(bound,second,file=>copies.push(file)),'verified');
  assert.equal(copies[0].name,backup.name);
  assert.equal(await copies[0].text(),encrypted);
  assert.equal(await reloaded.inspectReviewerKey({...bound,owner:digest('other')}),'missing');
  const files=['one','two','three'].map(t=>new File([t],t));
  const input={...bound,password:second,scope:digest('case'),decision:'hold',files};
  const {report,spki:used}=await reloaded.signOnDevice(input);
  assert.equal(used,spki);
  assert.equal(valid(['manual_business_v1',input.scope,report.at,'hold',...['one','two','three'].map(digest)],
    spki,report.signature),true);
  const domain='manual_business_topup_v1';
  const {report:funding}=await reloaded.signOnDevice({...input,domain});
  const payloadFields=[input.scope,funding.at,'hold',...['one','two','three'].map(digest)];
  assert.equal(valid([domain,...payloadFields],spki,funding.signature),true);
  assert.equal(valid(['manual_business_v1',...payloadFields],spki,funding.signature),false);
  const restored=device(original);
  assert.equal(await restored.inspectReviewerKey(bound),'mismatch');
  assert.equal((await restored.signOnDevice({...input,backup})).spki,spki);
  assert.deepEqual(original,rows);
  assert.equal(await restored.inspectReviewerKey(bound),'device');
});

test('replacement fails closed on malformed context, inaccessible storage and failed readback',async()=>{
  const password=randomBytes(24).toString('hex');
  const {spki}=await device(new Map()).enrollOnDevice(owner,password);
  const args=[owner,spki,password,'live-'+'e'.repeat(32),'KR-'+'D'.repeat(24)];
  let created=0;
  const guard={...key,createVault(){created++;throw Error();}};
  const blocked={open(){throw Error();}};
  const api=load('reviewerDevice',{'./reviewerKey':guard},blocked);
  for (const [index,value] of [[0,'other'],[1,'bad'],[1,'A'.repeat(122)+'=='],[2,'short'],[3,'other'],[4,'bad']])
    await assert.rejects(api.prepareReplacement(...args.with(index,value)));
  await assert.rejects(load('reviewerDevice',{'./reviewerKey':guard},blocked,false).prepareReplacement(...args));
  assert.equal(created,0);
  await assert.rejects(load('reviewerDevice',{'./reviewerKey':key},blocked).prepareReplacement(...args));
  const noWrite=new Map();
  noWrite.set=()=>{};
  await assert.rejects(device(noWrite).prepareReplacement(...args),/не сохранён/);
  assert.equal(noWrite.size,0);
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
