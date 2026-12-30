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
  sender:'41'+'b'.repeat(40),receivedAt:now-120000,units:'5000000',tatumSender:'not_listed',screenedAt:now-90000};
function packet(stage) {
  const {reference,address,txId,index,sender,receivedAt,units}=receipt;
  const facts={stage,reviewer:1,treasury:'T'+'c'.repeat(33),units,contract:'test-contract',
    ...(stage==='transfer'?{prior:digest('prior'),reference,address,txId,index,sender,receivedAt}:{})};
  return {facts,scope:digest(JSON.stringify(facts)),receipt,reference,generatedAt:now};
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
    for(const bad of [null,undefined,{...receipt,units:'4999999'},{...receipt,tatumSender:'flagged'},
      {...receipt,tatumSender:'unavailable'},{...receipt,screenedAt:now+1},{...receipt,screenedAt:0},
      {...receipt,reference:'live-'+'f'.repeat(32)},{...receipt,index:-1},{...receipt,address:p.facts.treasury}])
      assert.throws(()=>buildReports({...p,receipt:bad},complete,'pass'));
  }
  for(const patch of [{sender:'41'+'d'.repeat(40)},{txId:digest('other')},{index:1},{receivedAt:now-180000}])
    assert.throws(()=>buildReports({...packet('transfer'),receipt:{...receipt,...patch}},complete,'pass'));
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

test('reviewer sees three previews with no document uploads or preselected findings',()=>{
  const {renderToStaticMarkup}=require('react-dom/server');
  const {createElement}=require('react');
  const ui={};
  Function('exports','require',compile('ReviewDocuments',true))(ui,name=>name==='./reviewReports'?api:require(name));
  for(const transfer of [false,true]){
    const docs=buildReports(packet(transfer?'transfer':'payer'),initialFindings,'');
    const html=renderToStaticMarkup(createElement(ui.ReviewDocuments,
      {receipt,transfer,docs,findings:initialFindings,update:()=>{},busy:false}));
    assert.equal(html.match(/Текст отчёта/g).length,3);
    const approved=buildReports(packet(transfer?'transfer':'payer'),complete,'pass');
    for(const text of Object.values(api.reviewStatements(transfer))){
      assert.ok(html.includes(text) && approved[2].text.includes(text));
    }
    assert.ok(html.includes('https://tronscan.org/#/transaction/'+receipt.txId));
    assert.doesNotMatch(html,/type="file"|checked=""|Одобрить/);
  }
});
