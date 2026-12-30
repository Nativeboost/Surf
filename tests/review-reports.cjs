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
const {buildReports,reportFiles,initialFindings,readyToSign,matchesReceipt,draftRationale,missingForApproval}=api;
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

function pilotPacket(stage) {
  const p=packet(stage);
  const {reference,sender,address,txId,index,receivedAt,units}=p.receipt;
  const facts={provider:'manual_business_v1',stage,owner:digest('isolated pilot customer'),
    pilot:'surf-business-pilot-tron-5-v1',reviewer:1,product:'apple-google-pay',quantity:1,
    network:'TRON-mainnet',contract:'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',units,treasury:p.facts.treasury,
    ...(stage==='transfer'?{prior:p.facts.prior,reference,sender,address,txId,index,receivedAt}:{})};
  return {...p,subject:'surf-account-6',facts,scope:digest(JSON.stringify(facts))};
}

const unsupportedNameCheck=/Личность плательщика проверена по применимым санкционным спискам|Санкционные риски участников перевода проверены|(?:поиск|проверка) по ФИО (?:проведён|выполнен)/i;

test('a signing access incident cannot stand in for source evidence',()=>{
  const p=pilotPacket('payer');
  const findings={...complete,sanctionsRef:'',sourceRef:'KR-'+'B'.repeat(24)};
  assert.match(api.evidenceError(findings,p),/восстановлении подписи/);
  assert.equal(readyToSign(findings,'pass',p),false);
  assert.throws(()=>buildReports(p,findings,'pass'));
});

test('only the pilot payer can document findings from a protected record directly in the signed source report',async()=>{
  const p=pilotPacket('payer');
  const note={record:'Именная биржевая выписка за декабрь',ownership:'Владелец счёта совпал с плательщиком в досье',
    origin:'История покупки и вывода USDT подтверждает происхождение перевода'};
  const v={...complete,sanctionsRef:'',sourceRef:'',sourceObservation:note};
  assert.equal(readyToSign(v,'pass',p,now),true);
  const docs=buildReports(p,v,'pass',now);
  for(const [key,value] of Object.entries(note)){
    assert.ok(docs[1].text.includes(value));
    assert.ok(!docs[0].text.includes(value) && !docs[2].text.includes(value));
    const changed={...v,sourceObservation:{...note,[key]:value+' в защищённом архиве'}};
    assert.notEqual(digest(docs[1].text),digest(buildReports(p,changed,'pass',now)[1].text));
    for(const bad of ['', '  ', 'Всё в порядке', 'Проверено', 'Со слов владельца счёта', 'Факты из Tatum',
      'Сверено по TXID '+receipt.txId, 'Номер обращения KR-'+'a'.repeat(24), 'Указанный адрес a@example.com',
      api.reviewStatements(false,true).source, 'Запись из истории '+receipt.screeningEventId]){
      const invalid={...v,sourceObservation:{...note,[key]:bad}};
      assert.equal(readyToSign(invalid,'pass',p,now),false);
      assert.throws(()=>buildReports(p,invalid,'pass',now));
    }
  }
  assert.equal(await reportFiles(docs)[1].text(),docs[1].text);
  for(const change of [{sourceRef:'F-2'},{sourceRef:'SHA-256:'+digest('original')},
    {sourceObservation:{...note,origin:note.ownership}}, {sourceChecked:false},{riskChecked:false},
    {sanctionsChecked:false},{sourceObservation:undefined},{rationale:''}])
    assert.equal(readyToSign({...v,...change},'pass',p,now),false);
  for(const other of [pilotPacket('transfer'),packet('payer'),{...p,subject:'surf-account-7'},
    {...p,receipt:{...receipt,tatumSender:'flagged'}}, {...p,facts:{...p.facts,policy:digest('policy')}}])
    assert.equal(readyToSign({...v,sanctionsRef:'S-1'},'pass',other,now),false);
  assert.equal(readyToSign(v,'pass',p,receipt.receivedAt+86400000),false);
  assert.equal(readyToSign(v,'',p,now),false);
  for(const sourceRef of ['Tatum','TXID','not_listed','свои средства'])
    assert.equal(readyToSign({...complete,sanctionsRef:'',sourceRef},'pass',p,now),false);
});

test('pilot address evidence requires a verified event, source evidence and all three reviewer findings',()=>{
  for(const stage of ['payer','transfer']){
    const p=pilotPacket(stage);
    const v={...complete,sanctionsRef:'',rationale:draftRationale(p,now)};
    assert.equal(api.usesPilotAddressScreening(p,now),true);
    assert.deepEqual(missingForApproval(v,p),[]);
    assert.equal(readyToSign(v,'pass',p),true);
    const docs=buildReports(p,v,'pass',now);
    for(const fact of ['Tatum','not_listed',p.receipt.screeningEventId,p.receipt.sender])
      assert.ok(docs[0].text.includes(fact),fact);
    assert.ok(docs[1].text.includes(v.sourceRef));
    for(const doc of docs) assert.doesNotMatch(doc.text,unsupportedNameCheck);
    const required=['sanctionsChecked','sourceChecked','riskChecked','rationale'];
    if(stage==='payer') required.push('sourceRef');
    for(const key of required){
      const absent={...v,[key]:typeof v[key]==='string'?'  ':false};
      assert.equal(missingForApproval(absent,p).length,1,key);
      assert.equal(readyToSign(absent,'pass',p),false,key);
      assert.throws(()=>buildReports(p,absent,'pass',now));
    }
    const r=p.receipt;
    for(const sourceRef of [p.scope,r.reference,r.transferKey,r.screeningEventId,r.address,r.sender,
      r.txId,'SHA-256:'+r.txId,...Object.values(r.payerReports||{}),...(stage==='transfer'?[p.facts.prior]:[])]){
      assert.equal(readyToSign({...v,sourceRef},'pass',p),false);
      assert.throws(()=>buildReports(p,{...v,sourceRef},'pass',now));
    }
  }
});

test('only the exact pilot transfer can refer to its signed payer source report without reattaching it',()=>{
  const p=pilotPacket('transfer');
  const r=p.receipt;
  const v={...complete,sanctionsRef:'',sourceRef:'',rationale:draftRationale(p,now)};
  const untouched={...initialFindings,rationale:v.rationale};
  assert.equal(readyToSign(untouched,'pass',p,now),false);
  assert.equal(readyToSign(v,'',p,now),false);
  assert.match(buildReports(p,untouched,'',now)[1].text,/Требуется проверка/);
  for(const key of ['sanctionsChecked','sourceChecked','riskChecked','rationale']){
    const incomplete={...v,[key]:initialFindings[key]};
    assert.equal(readyToSign(incomplete,'pass',p,now),false);
    assert.throws(()=>buildReports(p,incomplete,'pass',now));
  }
  assert.deepEqual(missingForApproval(v,p,now),[]);
  assert.ok(readyToSign(v,'pass',p,now));
  const report=buildReports(p,v,'pass',now)[1].text;
  assert.ok(report.includes('SHA-256 '+r.payerReports.source));
  assert.ok(report.includes(r.txId) && report.includes(r.reference));
  assert.ok(report.includes(api.reviewStatements(true,true).source));
  assert.match(report,/подписанный отчёт по плательщику для этого счёта/);
  assert.doesNotMatch(report,/не указаны/);
  assert.notEqual(digest(report),r.payerReports.source);
  const others=[pilotPacket('payer'),packet('transfer'),{...p,subject:'surf-account-7'},
    {...p,facts:{...p.facts,policy:digest('other policy')}},{...p,facts:{...p.facts,prior:undefined}},
    {...p,receipt:{...r,payerReports:undefined}},
    {...p,receipt:{...r,payerReports:{...r.payerReports,source:'invalid'}}},
    {...p,receipt:{...r,sender:'41'+'c'.repeat(40)}},{...p,receipt:{...r,index:1}},
    {...p,receipt:{...r,tatumSender:'flagged'}},{...p,receipt:{...r,reference:'live-'+'2'.repeat(32)}}];
  for(const other of others){
    const noSource={...complete,sourceRef:''};
    assert.equal(readyToSign(noSource,'pass',other,now),false);
    assert.throws(()=>buildReports(other,noSource,'pass',now));
  }
  assert.equal(readyToSign(v,'pass',p,r.receivedAt+86400000),false);
  assert.equal(readyToSign({...v,sourceRef:'KR-'+'B'.repeat(24)},'pass',p,now),false);
});

test('address-only screening never applies outside this pilot or to unverified receipts',()=>{
  for(const stage of ['payer','transfer']){
    const p=pilotPacket(stage);
    const v={...complete,sanctionsRef:''};
    const changes={provider:'other',stage:'unknown',owner:'missing',pilot:'other',reviewer:2,
      product:'other',quantity:2,network:'TRON-nile',contract:'other',units:'4999999',
      policy:digest('separate mandate'),...(stage==='transfer'?{prior:'invalid'}:{})};
    const otherFacts=Object.entries(changes).map(([field,value])=>{
      const facts={...p.facts,[field]:value};
      return {...p,facts,scope:digest(JSON.stringify(facts))};
    });
    const badReceipts=[{screeningEventId:undefined},{tatumSender:'unavailable'},{tatumSender:'flagged'},
      {transferKey:receipt.transferKey+'1'},{screenedAt:now+1},{reference:'live-'+'2'.repeat(32)}];
    for(const other of [packet(stage),{...p,subject:'surf-account-7'},{...p,subject:undefined},
      {...p,scope:'invalid'},...otherFacts,{...p,receipt:null},
      ...badReceipts.map(patch=>({...p,receipt:{...p.receipt,...patch}}))]){
      assert.equal(api.usesPilotAddressScreening(other,now),false);
      assert.ok(missingForApproval(v,other).length>0);
      assert.equal(readyToSign(v,'pass',other),false);
      assert.throws(()=>buildReports(other,v,'pass',now));
    }
    const expired=p.receipt.receivedAt+86400000;
    assert.equal(api.usesPilotAddressScreening(p,expired),false);
    assert.equal(readyToSign(v,'pass',p,expired),false);
    assert.throws(()=>buildReports(p,v,'pass',expired));
  }
});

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
  const hold=buildReports(payer,{...initialFindings,holdReason:'Missing evidence'},'hold');
  assert.match(hold[2].text,/Приостановить/);
  assert.match(hold[2].text,/Missing evidence/);
  assert.doesNotMatch(hold[2].text,/Проверяющий подтверждает/);
});

test('draft describes this receipt and stage without inferring findings or selecting a decision',()=>{
  for(const [stage,label] of [['payer','Плательщик'],['transfer','Перевод']]){
    const p=packet(stage);
    const rationale=draftRationale(p,now);
    const utc=ms=>new Date(ms).toISOString().slice(0,19).replace('T',' ')+' UTC';
    for(const fact of [label,'5 USDT','TRON',receipt.txId,'Tatum','not_listed',utc(receipt.receivedAt),utc(receipt.screenedAt)])
      assert.ok(rationale.includes(fact),fact);
    assert.ok(rationale.length<=1500);
    assert.doesNotMatch(rationale,/одобрен|одобрить|рисков нет|проверяющий подтверждает|личность подтверждена/i);
    const v={...initialFindings,rationale};
    assert.equal(readyToSign(v,'pass',p),false);
    assert.throws(()=>buildReports(p,v,'pass',now));
    const preview=buildReports(p,v,'',now)[2].text;
    assert.ok(preview.includes(rationale));
    assert.match(preview,/Не выбрано/);
    assert.doesNotMatch(preview,/Проверяющий подтверждает/);
    const approved={...complete,rationale};
    assert.deepEqual(missingForApproval(approved),[]);
    const uncheckedDocs={...approved,sanctionsRef:'',sourceRef:''};
    const missing=missingForApproval(uncheckedDocs);
    assert.equal(missing.length,2);
    assert.match(missing.join(' '),/санкцион/);
    assert.match(missing.join(' '),/источника средств/);
    assert.equal(readyToSign(uncheckedDocs,'pass',p),false);
    assert.equal(readyToSign(approved,'pass',p),true);
    assert.ok(buildReports(p,approved,'pass',now)[2].text.includes(rationale));
    const edited={...approved,rationale:'Independent assessment of the selected evidence.'};
    const final=buildReports(p,edited,'pass',now)[2].text;
    assert.ok(final.includes(edited.rationale) && !final.includes(rationale));
  }
});

test('only an explicit hold reason can stop processing and it stays out of an approval',()=>{
  const p=packet('payer');
  const rationale=draftRationale(p,now);
  for(const holdReason of [undefined,'','  ','\u200b']){
    const v={...complete,rationale,holdReason};
    assert.equal(readyToSign(v,'hold',p),false);
    assert.throws(()=>buildReports(p,v,'hold',now));
  }
  const holdReason='Missing independent evidence of origin.';
  const v={...initialFindings,rationale,holdReason};
  const held=buildReports(p,v,'hold',now)[2].text;
  assert.ok(held.includes(holdReason) && held.includes(rationale));
  assert.ok(!buildReports(p,{...complete,rationale,holdReason},'pass',now)[2].text.includes(holdReason));
});

test('wrong invoice, expired, missing, inconsistent or flagged receipts never generate reports',()=>{
  for(const stage of ['payer','transfer']){
    const p=packet(stage);
    assert.ok(matchesReceipt(p,now));
    assert.equal(matchesReceipt(p,receipt.receivedAt+86400000),false);
    assert.equal(draftRationale(p,receipt.receivedAt+86400000),'');
    const r=p.receipt;
    for(const bad of [null,undefined,{...r,units:'4999999'},{...r,tatumSender:'flagged'},
      {...r,tatumSender:'unavailable'},{...r,screenedAt:now+1},{...r,screenedAt:0},
      {...r,screeningEventId:undefined},{...r,transferKey:receipt.transferKey+'1'},
      {...r,reference:'live-'+'f'.repeat(32)},{...r,index:-1},{...r,address:p.facts.treasury}]){
      assert.equal(draftRationale({...p,receipt:bad},now),'');
      assert.throws(()=>buildReports({...p,receipt:bad},complete,'pass'));
    }
  }
  const p=packet('transfer');
  for(const patch of [{sender:'41'+'d'.repeat(40)},{txId:digest('other')},{index:1},{receivedAt:now-180000},
    {payerReports:undefined},{payerReports:{sanctions:digest('same'),source:digest('same')}}]){
    assert.equal(draftRationale({...p,receipt:{...p.receipt,...patch}},now),'');
    assert.throws(()=>buildReports({...p,receipt:{...p.receipt,...patch}},complete,'pass'));
  }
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
    new File(['secret'],'surf-receiving-keystore (1).json'),new File(['public'],'mandate.json'),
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
    const p=packet(transfer?'transfer':'payer');
    const draft=draftRationale(p,now);
    const findings={...initialFindings,rationale:draft};
    const render=v=>renderToStaticMarkup(createElement(ui.ReviewDocuments,
      {receipt:p.receipt,transfer,docs:buildReports(p,v,''),findings:v,draft,update:()=>{},busy:false}));
    const html=render(findings);
    const textarea=markup=>markup.match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)?.[1];
    assert.equal(textarea(html),draft);
    assert.doesNotMatch(html,/Восстановить черновик/);
    const edited=render({...findings,rationale:complete.rationale});
    assert.equal(textarea(edited),complete.rationale);
    assert.match(edited,/Восстановить черновик/);
    assert.equal(html.match(/Текст отчёта/g).length,3);
    const approved=buildReports(p,complete,'pass');
    for(const text of Object.values(api.reviewStatements(transfer))){
      assert.ok(html.includes(text) && approved[2].text.includes(text));
    }
    assert.ok(html.includes('https://tronscan.org/#/transaction/'+receipt.txId));
    assert.equal(html.match(/type="file"/g).length,2);
    assert.equal(html.match(/Уже есть номер записи в досье/g)?.length,2);
    assert.ok(html.includes(receipt.screeningEventId) && html.includes(receipt.transferKey));
    assert.doesNotMatch(html,/required=""|checked=""|Одобрить|<form/);
  }
});

test('pilot reviewer sees one source file picker and a recorded address screening without a name-screening claim',()=>{
  const {renderToStaticMarkup}=require('react-dom/server');
  const {createElement}=require('react');
  const ui={};
  Function('exports','require',compile('ReviewDocuments',true))(ui,name=>name==='./reviewReports'?api:require(name));
  for(const transfer of [false,true]){
    const p=pilotPacket(transfer?'transfer':'payer');
    const draft=draftRationale(p,now);
    const findings={...initialFindings,rationale:draft};
    const render=(sourceRef,sourceObservation)=>{
      const current={...findings,sourceRef,sourceObservation};
      return renderToStaticMarkup(createElement(ui.ReviewDocuments,{
        receipt:p.receipt,transfer,addressReview:true,docs:buildReports(p,current,'',now),
        findings:current,draft,update:()=>{},busy:false,
      }));
    };
    const html=render('');
    assert.equal(html.match(/id="surf-source-evidence"/g)?.length,1);
    assert.match(html,/id="surf-source-evidence"[^>]*tabindex="-1"[^>]*scroll-margin-top:96px/i);
    if(transfer){
      assert.match(html,/Подписанный отчёт об источнике средств уже привязан/);
      assert.ok(html.includes('SHA-256 '+p.receipt.payerReports.source));
      assert.doesNotMatch(html,/опишите проверку по досье|Описать проверку по досье/);
      assert.match(html,/<details><summary[^>]*>Дополнительный документ или номер записи \(необязательно\)/);
      assert.ok(html.includes(api.reviewStatements(true,true).source));
    }else{
      assert.match(html,/Описать проверку по досье/);
      assert.doesNotMatch(render(complete.sourceRef),/Описать проверку по досье/);
      const observation=render('',{record:'',ownership:'',origin:''});
      assert.match(observation,/Какую запись вы изучили/);
      assert.match(observation,/право плательщика распоряжаться/);
      assert.match(observation,/Какие операции подтверждают происхождение/);
      assert.equal(observation.match(/<textarea[^>]*><\/textarea>/g)?.length,3);
      assert.doesNotMatch(observation,/type="file"|type="text"|checked=""|Одобрить/);
      assert.doesNotMatch(html,/Повторно выбирать документ|Дополнительный документ/);
    }
    assert.match(html,/Заново подтвердите источник средств и оценку рисков/);
    assert.match(html,transfer ? /историю вывода с аккаунта плательщика/ : /именная выписка/);
    const visibleSection=html.split('id="surf-source-evidence"')[1].split('<details')[0];
    if(transfer) assert.doesNotMatch(visibleSection,/type="file"|type="text"/);
    else {
      assert.match(visibleSection,/type="file"/);
      assert.match(visibleSection,/номер существующей записи в досье[^<]*<input[^>]*type="text"/);
    }
    assert.match(render(complete.sourceRef),/Номер указан. Сверьте запись с досье/);
    const attached=render('SHA-256:'+digest('source document'));
    assert.match(attached,/Документ привязан/);
    assert.doesNotMatch(attached,/type="text"|type="file"|checked=""/);
    assert.equal(html.match(/type="file"/g)?.length,1);
    assert.match(html,/<input[^>]*type="file"[^>]*источника средств/);
    assert.equal(html.match(/type="checkbox"/g)?.length,3);
    assert.ok(html.includes(p.receipt.screeningEventId) && html.includes('Tatum'));
    assert.doesNotMatch(html,unsupportedNameCheck);
    assert.doesNotMatch(html,/checked=""|Одобрить|Документ для проверки санкционных рисков/);
  }
});
