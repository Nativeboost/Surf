const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const {createHash}=require('node:crypto');
const ts=require('typescript');
const api={};
function compile(name,jsx=false){
  const fileName='src/admin/finance/'+name+(jsx?'.tsx':'.ts');
  return ts.transpileModule(readFileSync(fileName,'utf8'),{fileName,compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,...(jsx?{jsx:ts.JsxEmit.ReactJSX}:{}),
  }}).outputText;
}
Function('exports',compile('reviewReports'))(api);
const {buildReports,reportFiles,initialFindings,readyToSign,matchesReceipt}=api;
const digest=s=>createHash('sha256').update(s).digest('hex');
const now=Date.now();
const receipt={reference:'live-'+'1'.repeat(32),address:'T'+'a'.repeat(33),txId:digest('tx'),index:0,
  screeningEventId:'e'.repeat(32),transferKey:'tron-mainnet:'+digest('tx')+':0',
  sender:'41'+'b'.repeat(40),receivedAt:now-120000,units:'5000000',tatumSender:'not_listed',screenedAt:now-90000};
function packet(stage) {
  const {reference,address,txId,index,sender,receivedAt,units}=receipt;
  const facts={stage,reviewer:1,treasury:'T'+'c'.repeat(33),units,contract:'test-contract',
    ...(stage==='transfer'?{prior:digest('prior'),reference,address,txId,index,sender,receivedAt}:{})};
  const payerReports={sanctions:digest('sanctions'),source:digest('source')};
  return {facts,scope:digest(JSON.stringify(facts)),receipt:stage==='transfer'?{...receipt,payerReports}:receipt,reference,generatedAt:now};
}
const complete={sanctionsChecked:true,sourceChecked:true,riskChecked:true,sanctionsRef:'S-1',
  sourceRef:'F-2',rationale:'Isolated test assessment.'};

test('address list result pre-fills facts, never identity, source or approval',()=>{
  const payer=packet('payer');
  const docs=buildReports(payer,initialFindings,'');
  assert.equal(docs.length,3);
  assert.match(docs[0].text,/not_listed/);
  assert.match(docs[1].text,/не устанавливают владельца/);
  assert.match(docs[2].text,/Не выбрано/);
  for(const doc of docs) {
    assert.ok(doc.text.includes(receipt.txId) && doc.text.includes(receipt.sender));
    assert.match(doc.text,/Требуется проверка/);
    assert.doesNotMatch(doc.text,/Одобрить|Проверяющий подтверждает/);
  }
  for(const field of Object.keys(complete)){
    const missing={...complete,[field]:typeof complete[field]==='string'?'  ':false};
    assert.equal(readyToSign(missing,'pass'),false);
    assert.throws(()=>buildReports(payer,missing,'pass'));
  }
  assert.equal(readyToSign(complete,''),false);
  assert.equal(readyToSign(initialFindings,'hold'),false);
  const hold=buildReports(payer,{...initialFindings,rationale:'Missing evidence'},'hold');
  assert.match(hold[2].text,/Приостановить/);
  assert.doesNotMatch(hold[2].text,/Проверяющий подтверждает/);
});

test('wrong invoice, expired, missing, inconsistent or flagged receipts never generate reports',()=>{
  for(const stage of ['payer','transfer']){
    const p=packet(stage);
    assert.ok(matchesReceipt(p,now));
    assert.equal(matchesReceipt(p,receipt.receivedAt+86400000),false);
    const r=p.receipt;
    for(const bad of [null,undefined,{...r,units:'4999999'},{...r,tatumSender:'flagged'},
      {...r,tatumSender:'unavailable'},{...r,screenedAt:now+1},{...r,screenedAt:0},
      {...r,screeningEventId:undefined},{...r,transferKey:receipt.transferKey+'1'},
      {...r,reference:'live-'+'f'.repeat(32)},{...r,index:-1},{...r,address:p.facts.treasury}])
      assert.throws(()=>buildReports({...p,receipt:bad},complete,'pass'));
  }
  const p=packet('transfer');
  for(const patch of [{sender:'41'+'d'.repeat(40)},{txId:digest('other')},{index:1},{receivedAt:now-180000},
    {payerReports:undefined},{payerReports:{sanctions:digest('same'),source:digest('same')}}])
    assert.throws(()=>buildReports({...p,receipt:{...p.receipt,...patch}},complete,'pass'));
});

test('real trace IDs and prior reports are automatic but cannot stand in for dossier evidence',()=>{
  for (const stage of ['payer','transfer']){
    const p=packet(stage);
    const docs=buildReports(p,initialFindings,'');
    assert.ok(docs[0].text.includes(receipt.screeningEventId));
    assert.ok(docs[1].text.includes(receipt.transferKey));
    assert.equal(docs[0].text.includes(digest('sanctions')),stage==='transfer');
    assert.equal(docs[1].text.includes(digest('source')),stage==='transfer');
    const invalid=[receipt.screeningEventId,receipt.transferKey,receipt.reference,receipt.txId,receipt.sender,
      'SHA-256:'+receipt.txId,complete.sourceRef,'SHA-256:bad',p.scope,...Object.values(p.receipt.payerReports||{})];
    if(stage==='transfer') invalid.push(p.facts.prior);
    for(const ref of invalid)
      assert.throws(()=>buildReports(p,{...complete,sanctionsRef:ref},'pass'));
  }
});

test('local fingerprints identify actual bytes without names and do not preselect decisions',async()=>{
  const a=await api.evidenceFingerprint(new File(['file A'],'not-for-upload-a.pdf'));
  const b=await api.evidenceFingerprint(new File(['file B'],'not-for-upload-b.pdf'));
  assert.equal(a,'SHA-256:'+digest('file A'));
  assert.equal(a,await api.evidenceFingerprint(new File(['file A'],'other.pdf')));
  const p=packet('payer');
  const linked={...initialFindings,sanctionsRef:a,sourceRef:b};
  assert.throws(()=>buildReports(p,linked,'pass'));
  assert.throws(()=>buildReports(p,{...complete,sanctionsRef:a,sourceRef:a},'pass'));
  const docs=buildReports(p,{...complete,sanctionsRef:a,sourceRef:b},'pass');
  assert.ok(docs[0].text.includes(a) && docs[1].text.includes(b));
  assert.doesNotMatch(JSON.stringify(docs),/not-for-upload|file A|file B/);
  for(const file of [new File([],'empty.pdf'),new File(['secret'],'reviewer-private.json'),
    new File(['report'],'Surf-live-abcdef-payer.json'),{size:52428801}])
    await assert.rejects(api.evidenceFingerprint(file));
});

test('only fingerprints for this receipt, reviewer key and stage survive tab refresh',()=>{
  const rows=new Map();
  const storage={getItem:k=>rows.get(k),setItem:(k,v)=>rows.set(k,v),removeItem:k=>rows.delete(k)};
  const isolated={};
  Function('exports','sessionStorage',compile('reviewReports'))(isolated,storage);
  const p=packet('payer');
  const open=(packet=p,key='spki',time=now)=>isolated.evidenceSession(packet,key,time);
  const value='SHA-256:'+digest('document');
  open().save('sanctionsRef',value);
  open().save('sourceRef','not a fingerprint');
  assert.deepEqual([...rows.values()],[value]);
  assert.equal(open().read('sanctionsRef'),value);
  assert.equal(open().read('sourceRef'),'');
  assert.equal(open(packet('transfer')).read('sanctionsRef'),'');
  assert.equal(open(p,'other').read('sanctionsRef'),'');
  const reference='live-'+'2'.repeat(32);
  assert.equal(open({...p,reference,receipt:{...receipt,reference}}).read('sanctionsRef'),'');
  assert.equal(open(p,'spki',receipt.receivedAt+86400000),null);
  open().save('sanctionsRef','');
  assert.equal(rows.size,0);
  storage.getItem=storage.setItem=()=>{throw Error('blocked')};
  open().save('sourceRef',value);
  assert.equal(open().read('sourceRef'),'');
});

test('exact signed bytes are recoverable from the three local documents and differ by stage',async()=>{
  const hashes=new Set();
  for(const stage of ['payer','transfer']){
    const docs=buildReports(packet(stage),complete,'pass');
    const archived=JSON.parse(JSON.stringify(docs));
    const files=reportFiles(docs);
    for(let i=0;i<3;i++){
      assert.equal(await files[i].text(),archived[i].text);
      hashes.add(digest(Buffer.from(await files[i].arrayBuffer())));
    }
    assert.ok(docs[0].text.includes(complete.sanctionsRef));
    assert.ok(docs[1].text.includes(complete.sourceRef));
    assert.ok(docs[2].text.includes(complete.rationale));
    assert.equal(docs[2].text.includes(digest('prior')),stage==='transfer');
    assert.match(docs[2].text,/Одобрить/);
  }
  assert.equal(hashes.size,6);
});

test('reviewer sees three previews, automatic references and two optional local file pickers',()=>{
  const {renderToStaticMarkup}=require('react-dom/server');
  const {createElement}=require('react');
  const ui={};
  Function('exports','require',compile('ReviewDocuments',true))(ui,name=>name==='./reviewReports'?api:require(name));
  for(const transfer of [false,true]){
    const docs=buildReports(packet(transfer?'transfer':'payer'),initialFindings,'');
    const html=renderToStaticMarkup(createElement(ui.ReviewDocuments,
      {receipt:packet(transfer?'transfer':'payer').receipt,transfer,docs,findings:initialFindings,update:()=>{},busy:false}));
    assert.equal(html.match(/Текст отчёта/g).length,3);
    const approved=buildReports(packet(transfer?'transfer':'payer'),complete,'pass');
    for(const text of Object.values(api.reviewStatements(transfer))){
      assert.ok(html.includes(text) && approved[2].text.includes(text));
    }
    assert.ok(html.includes('https://tronscan.org/#/transaction/'+receipt.txId));
    assert.equal(html.match(/type="file"/g).length,2);
    assert.ok(html.includes(receipt.screeningEventId) && html.includes(receipt.transferKey));
    assert.doesNotMatch(html,/required=""|checked=""|Одобрить|<form/);
  }
});
