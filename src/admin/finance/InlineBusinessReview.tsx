import {useEffect,useRef,useState} from 'react';
import {ReviewDocuments} from './ReviewDocuments';
import {initialFindings,buildReports,matchesReceipt,readyToSign,reportFiles,evidenceSession,
  evidenceFingerprint,evidenceError,draftRationale,missingForApproval,usesPilotAddressScreening,
  type EvidenceKey,type Findings,type ReviewReceipt} from './reviewReports';
import {checkReviewerKey,inspectReviewerKey,signOnDevice} from './reviewerDevice';
import {pilot,reviewerId} from './reviewerKey';

type Props = {
  owner:string;
  subject?:string;
  spki?:string;
  facts:Record<string,unknown>;
  scope:string;
  receipt?:ReviewReceipt|null;
  reference?:string;
  onArchive:(file:File)=>void;
  submit:(signed:{spki:string;proof:string;report:Record<string,unknown>})=>Promise<void>;
};
const hash = (v:unknown) => typeof v==='string' && /^[a-f0-9]{64}$/.test(v);
const address = (v:unknown) => typeof v==='string' && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v);
const field = {display:'block',width:'100%',padding:10,borderRadius:8,border:'1px solid #8b93a5',marginTop:6};
const keyStatus={
  device:'В этом браузере найден ключ с нужной меткой. Проверьте пароль подписи.',
  backup:'Открытый ключ в файле совпадает. Проверьте пароль этой копии.',
  missing:'Ключа в этом профиле браузера нет. Откройте исходный профиль или выберите reviewer-private.json.',
  storage:'Хранилище браузера недоступно. Можно использовать reviewer-private.json для каждого этапа.',
  invalid:'Формат ключа не распознан. Выберите исходный reviewer-private.json.',
  mismatch:'Ключ относится к другой регистрации. Нужна копия reviewer-private.json для этого счёта.',
  public:'В mandate.json нет закрытого ключа. Выберите reviewer-private.json.',
  wallet:'Это копия кошелька приёма средств. Не вводите пароль кошелька. Выберите reviewer-private.json.',
  insecure:'Откройте админку по HTTPS в доверенном браузере.',
  short:'Введите не менее 16 символов.',
  locked:'Не удалось расшифровать ключ. Проверьте исходный пароль подписи, раскладку и пробелы. Возможна порча копии. Если пароль утрачен, сообщите о проблеме в разделе восстановления.',
  browser:'Браузер не смог выполнить операцию с ключом. Проверьте копию на доверенном устройстве в обновлённом браузере.',
  importFailed:'Браузер не смог прочитать расшифрованный ключ. Используйте исходный профиль или другую сохранённую копию.',
  proofFailed:'Ключ открылся, но проверка подписи не прошла. Сохраните копию и передайте дело ответственному за проверку.',
  verified:'Ключ и пароль подходят. Решение не отправлено. Для подписи введите пароль ещё раз.',
};

// Keep the exact field order of admissionFacts / transferFacts on the server.
function canonical({facts:f,owner,scope,spki,subject,reference:card}:Props) {
  if (!hash(owner) || !hash(scope) || !address(f.treasury) ||
      (spki!==undefined && !/^[A-Za-z0-9+/]{122}==$/.test(spki)) ||
      (f.stage!=='payer' && f.stage!=='transfer')) return null;
  if (f.provider==='manual_business_topup_v1') {
    const {reference,cardReference,cardHash,customerCents,issuerCents,creditCents,sender,address:deposit,txId,index,
      receivedAt,screeningEventId,prior}=f;
    if (!subject || !spki || typeof reference!=='string' || !/^live-[a-f0-9]{32}$/.test(reference) ||
        typeof cardReference!=='string' || !/^live-[a-f0-9]{32}$/.test(cardReference) || cardReference!==card ||
        reference===card || !hash(cardHash) || !hash(txId) || !address(deposit) || deposit===f.treasury ||
        typeof customerCents!=='number' || !Number.isSafeInteger(customerCents) || customerCents<500 || customerCents>50000 ||
        creditCents!==customerCents-Math.floor((customerCents*350+5000)/10000) || typeof issuerCents!=='number' ||
        !Number.isSafeInteger(issuerCents) || issuerCents<500 || issuerCents<Number(creditCents) ||
        typeof sender!=='string' || !/^41(?!0{40}$)[a-f0-9]{40}$/.test(sender) ||
        typeof index!=='number' || !Number.isSafeInteger(index) || index<0 ||
        typeof receivedAt!=='number' || !Number.isSafeInteger(receivedAt) ||
        receivedAt>Date.now() || Date.now()-receivedAt>=86_400_000 ||
        typeof screeningEventId!=='string' || !/^[0-9a-f]{32}$/.test(screeningEventId) ||
        (f.stage==='transfer' && !hash(prior))) return null;
    const text=JSON.stringify({provider:f.provider,stage:f.stage,owner,reviewer:reviewerId,product:'apple-google-pay',
      network:'TRON-mainnet',contract:'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',units:String(customerCents*10000),
      treasury:f.treasury,reference,cardReference,cardHash,customerCents,issuerCents,creditCents,
      sender,address:deposit,txId,index,receivedAt,screeningEventId,...(f.stage==='transfer'?{prior}:{})});
    return text===JSON.stringify(f) ? text : null;
  }
  const expected = {provider:'manual_business_v1',stage:f.stage,owner,pilot,reviewer:reviewerId,
    product:'apple-google-pay',quantity:1,network:'TRON-mainnet',
    contract:'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',units:'5000000',treasury:f.treasury};
  if (f.stage==='transfer') {
    const {prior,reference,sender,address:deposit,txId,index,receivedAt}=f;
    if (!spki || !hash(prior) || !hash(txId) || !address(deposit) || deposit===f.treasury ||
        typeof reference!=='string' || !/^live-[a-f0-9]{32}$/.test(reference) ||
        typeof sender!=='string' || !/^41[a-f0-9]{40}$/.test(sender) || /^410{40}$/.test(sender) ||
        typeof index!=='number' || !Number.isSafeInteger(index) || index<0 ||
        typeof receivedAt!=='number' || !Number.isSafeInteger(receivedAt) ||
        receivedAt>Date.now() || Date.now()-receivedAt>=86_400_000) return null;
    Object.assign(expected,{prior,reference,sender,address:deposit,txId,index,receivedAt});
  }
  const text=JSON.stringify(expected);
  return text===JSON.stringify(f) ? text : null;
}

async function digest(text:string) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

export function downloadReviewFile(file:File) {
  const link=document.createElement('a');
  link.download=file.name;
  link.href=URL.createObjectURL(file);
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

export function InlineBusinessReview(props:Props) {
  const text=canonical(props);
  if (!text) return <p role="alert">Данные не соответствуют условиям пилота или срок перевода истёк. Обновите статус.</p>;
  // Never carry evidence, a password or a decision over to the next case.
  return <ReviewStage key={JSON.stringify([props.scope,props.spki,text,props.subject,props.reference,props.receipt])} {...props} text={text}/>;
}

function ReviewStage(props:Props & {text:string}) {
  const {facts,scope,owner,spki,submit,text}=props;
  const transfer=facts.stage==='transfer';
  const topup=facts.provider==='manual_business_topup_v1';
  const title=topup ? props.subject+' · Пополнение Business · '+(Number(facts.customerCents)/100).toFixed(2)+' USDT' :
    'surf-account-6 · Business · 5 USDT';
  const password=useRef<HTMLInputElement>(null);
  const repeat=useRef<HTMLInputElement>(null);
  const backup=useRef<HTMLInputElement>(null);
  const sanctions=useRef<HTMLInputElement>(null);
  const source=useRef<HTMLInputElement>(null);
  const assessment=useRef<HTMLInputElement>(null);
  const [decision,choose]=useState<''|'pass'|'hold'>('');
  const [generatedAt]=useState(()=>Date.now());
  const reserved=props.receipt!==undefined;
  const packet=props.receipt && props.reference ?
    {subject:props.subject,receipt:props.receipt,reference:props.reference,scope,facts,generatedAt} : null;
  const addressReview=usesPilotAddressScreening(packet??undefined,generatedAt);
  const [session]=useState(()=>packet ? evidenceSession(packet,spki,generatedAt) : null);
  // ReviewStage is keyed by the receipt, stage, scope and reviewer key. Seed
  // once so later field changes and file reads never overwrite reviewer edits.
  const [draft]=useState(()=>packet ? draftRationale(packet,generatedAt) : '');
  const [findings,update]=useState<Findings>(()=>({...initialFindings,rationale:draft,
    sanctionsRef:addressReview ? '' : session?.read('sanctionsRef')||'',sourceRef:session?.read('sourceRef')||''}));
  const [reading,setReading]=useState(false);
  const [verified,verify]=useState<boolean>();
  const [busy,wait]=useState(false);
  const [message,notify]=useState('');
  const [backupFile,selectBackup]=useState<File>();
  const [sourceStatus,setSourceStatus]=useState<Awaited<ReturnType<typeof inspectReviewerKey>>>();
  const [checking,setChecking]=useState(false);
  const [checkResult,setCheckResult]=useState('');
  const [caps,setCaps]=useState(false);
  const [edgeSpace,setEdgeSpace]=useState(false);
  function clearPassword() {
    if (password.current) password.current.value='';
    setCaps(false);setEdgeSpace(false);
  }
  useEffect(()=>{
    if (!spki) return;
    let active=true;
    setSourceStatus(undefined);
    void inspectReviewerKey({owner,spki,backup:backupFile}).then(status=>{
      if (active) setSourceStatus(status);
    });
    return ()=>{active=false;};
  },[owner,spki,backupFile]);
  const mounted=useRef(false);
  useEffect(()=>{
    mounted.current=true;
    void digest(text).then(value=>{if(mounted.current)verify(value===scope);},
      ()=>{if(mounted.current)verify(false);});
    return ()=>{mounted.current=false;};
  },[text,scope]);
  if (!verified) return verified===false
    ? <p role="alert">Не удалось сверить данные с сервером. Обновите статус перед подписью.</p>
    : <p role="status">Сверяем данные с сервером…</p>;

  const now=Date.now();
  const automatic=packet && matchesReceipt(packet,now) ? packet : null;
  const confirmed=readyToSign(findings,decision,automatic??undefined,now);
  const canApprove=readyToSign(findings,'pass',automatic??undefined,now);
  const issue=automatic && evidenceError(findings,automatic);
  const docs=automatic ? buildReports(automatic,findings,confirmed?decision:'',now) : null;
  // A missing event cannot become a pass, but the original document
  // workflow must still allow the reviewer to record a signed hold.
  const holdOnly=props.receipt===null;
  const ready=holdOnly ? decision==='hold' : reserved ? !!docs && confirmed : !!decision;
  const sourceReady=!spki || sourceStatus==='device' || sourceStatus==='backup';
  function changeBackup(value?:File) {
    clearPassword();
    if (!value && backup.current) backup.current.value='';
    if (value!==backupFile) setSourceStatus(undefined);
    selectBackup(value);setCheckResult('');notify('');
  }
  async function checkKey(save=false) {
    if (!spki || !sourceReady || checking || busy || reading) return;
    const secret=password.current?.value ?? '';
    clearPassword();
    setChecking(true);setCheckResult('');notify('');
    try {
      const status=await checkReviewerKey({owner,spki,backup:backupFile},secret,
        save ? file=>{if (mounted.current) downloadReviewFile(file);} : undefined);
      if (mounted.current) setCheckResult(keyStatus[status]);
    } catch {
      if (mounted.current) setCheckResult('Не удалось проверить или сохранить копию. Проверьте настройки браузера.');
    } finally {if (mounted.current) setChecking(false);}
  }
  const effect=topup && decision==='hold' ? 'Остановить пополнение' :
    topup && transfer ? 'Разрешить перевод в казначейство и пополнение после остальных проверок' :
    decision==='hold' ? (transfer ? 'Остановить обработку перевода и выпуск карты' : 'Остановить обработку счёта') :
    transfer ? 'Разрешить расчёты и выпуск карты после остальных проверок' :
      'Подтвердить плательщика. Перевод потребуется проверить отдельно';
  async function linkEvidence(key:EvidenceKey,input:File|string) {
    if (!automatic || busy || reading || (addressReview && key==='sanctionsRef')) return;
    const changed={...findings,[key]:'',[key==='sanctionsRef'?'sanctionsChecked':'sourceChecked']:false,
      riskChecked:false,holdReason:''};
    session?.save(key,'');
    choose(''); notify('');
    if (typeof input==='string') {
      if (/^sha-256:/i.test(input.trim())) {
        update(changed);
        return notify('Для расчёта отпечатка выберите исходный файл. Вручную можно указать номер записи в досье.');
      }
      return update({...changed,[key]:input});
    }
    update(changed);
    setReading(true);
    try {
      const value=await evidenceFingerprint(input);
      if (!mounted.current || !matchesReceipt(automatic,Date.now())) return;
      session?.save(key,value);
      update({...changed,[key]:value});
    } catch {
      if (mounted.current) notify('Не удалось прочитать документ. Выберите исходный файл до 50 МБ.');
    } finally {if (mounted.current) setReading(false);}
  }
  async function sign() {
    if (busy || checking || !sourceReady || reading || !verified || !decision || !ready) return;
    const fresh=()=>canonical(props)===text && (!reserved || (holdOnly && decision==='hold') || (!!automatic && matchesReceipt(automatic,Date.now())));
    let files:[File,File,File];
    if (docs) files=reportFiles(docs);
    else {
      const a=sanctions.current?.files?.[0], b=source.current?.files?.[0], c=assessment.current?.files?.[0];
      if ((reserved && !holdOnly) || !a || !b || !c || [a,b,c].some(f=>!f.size || f.size>52428800))
        return notify('Выберите три разных документа по этому этапу, каждый до 50 МБ.');
      files=[a,b,c];
    }
    const secret=password.current?.value ?? '';
    if (secret.length<16) return notify('Введите минимум 16 символов для пароля ключа.');
    if (!spki && secret!==repeat.current?.value) return notify('Пароли не совпадают.');
    if (!fresh()) return notify('Данные устарели. Обновите статус.');
    const action=decision==='pass' ? 'Одобрить' : 'Приостановить';
    const stage=(transfer ? 'Перевод' : 'Плательщик')+(automatic ?
      ' · '+automatic.receipt.reference+' · TXID '+automatic.receipt.txId+' · событие '+automatic.receipt.index :
      transfer || topup ? ' · '+facts.txId+' · событие '+facts.index : '');
    if (!window.confirm([action+'? '+effect+'.',title+' · TRON',stage,
      ...(topup ? ['Счёт '+facts.reference+' · карта '+facts.cardReference+' · к зачислению '+(Number(facts.creditCents)/100).toFixed(2)+' USD'] : []),
      'Отпечаток данных '+scope,'Вы подпишете и отправите решение в Strapi.'].join('\n'))) return;
    let sent=false;
    wait(true); notify('');
    const keyFile=backupFile;
    setCheckResult('');
    clearPassword();
    if (repeat.current) repeat.current.value='';
    try {
      const signed=await signOnDevice({owner,spki,scope,decision,password:secret,files,backup:keyFile,
        domain:topup?'manual_business_topup_v1':undefined});
      if (!mounted.current) return;
      const {report,proof,newBackup}=signed;
      if (report.scope!==scope || report.decision!==decision || (spki && signed.spki!==spki)) throw Error();
      if (newBackup) downloadReviewFile(newBackup);
      if (!fresh()) return notify('Данные устарели. Обновите статус.');
      if (docs && automatic) {
        // Keep the exact signed documents available even if the request times out.
        const archive=new File([JSON.stringify({format:'surf-business-review-v1',facts,
          documents:docs,report,spki:signed.spki},null,2)],
          'Surf-'+automatic.reference+'-'+facts.stage+'.json',{type:'application/json'});
        props.onArchive(archive);
        downloadReviewFile(archive);
      }
      sent=true;
      await submit({spki:signed.spki,proof,report});
      session?.save('sanctionsRef','');
      session?.save('sourceRef','');
      for (const ref of [sanctions,source,assessment]) if (ref.current) ref.current.value='';
      choose('');
      notify('Решение отправлено. Проверьте статус в Strapi.');
    } catch {
      notify(sent ? 'Не удалось подтвердить приём решения. Обновите статус перед повтором.' :
        docs ? 'Подписание не удалось. Нажмите «Проверить ключ и пароль» для диагностики.' :
        'Подписание не удалось. Проверьте пароль, ключ и три разных документа по этому этапу.');
    } finally {wait(false);}
  }

  return <div style={{display:'grid',gap:12,overflowWrap:'anywhere'}}>
    <strong>{transfer ? '2. Перевод' : '1. Плательщик'} · {title}</strong>
    <p>Оператор и проверяющий · Strapi ID {reviewerId}</p>
    <div>
      <p>TRON Mainnet · USDT TRC-20 · {String(facts.contract)}</p>
      <p>Кошелёк Surf · {String(facts.treasury)}</p>
      {topup && <>
        <p>Заказ карты · {String(facts.cardReference)}</p>
        <p>С баланса эмитента · {(Number(facts.issuerCents)/100).toFixed(2)} USD · На карту · {(Number(facts.creditCents)/100).toFixed(2)} USD</p>
        <p>Адрес отправителя не найден в списке Tatum · {String(facts.screeningEventId)}</p>
      </>}
      {(transfer || topup) && !automatic && <>
        <p>Счёт · {String(facts.reference)}</p>
        <p>Адрес счёта · {String(facts.address)}</p>
        <p>Отправитель (hex) · {String(facts.sender)}</p>
        <p>TXID · {String(facts.txId)} · событие {String(facts.index)}</p>
        <p>Поступление · {new Date(Number(facts.receivedAt)).toISOString()}</p>
      </>}
    </div>
    <details><summary>Данные для сверки и SHA-256</summary>
      <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify({facts,scope},null,2)}</pre>
    </details>
    {reserved && (!automatic || !docs) &&
      <p role="alert">Не удалось сверить платёж и результат Tatum или срок проверки истёк. Нажмите «Проверить статус». При повторной ошибке передайте дело ответственному за AML.</p>}
    {(!reserved || docs || holdOnly) && <>
    {automatic && docs ? <ReviewDocuments receipt={automatic.receipt} transfer={transfer} docs={docs}
      addressReview={addressReview} draft={draft} findings={findings} linkEvidence={linkEvidence} busy={busy || reading}
      update={next=>{update(next);if(decision==='pass')choose('');notify('');}}/> : <>
    {holdOnly && <strong>Доступна только приостановка с документами из досье.</strong>}
    <p>{transfer ? 'Сверьте отправителя с плательщиком и оцените именно этот перевод.' :
      'Проверьте личность плательщика и происхождение средств.'} Сохраните три документа у себя. В Strapi поступят только их отпечатки, подписанное решение и подтверждение ключа.</p>
    <label>Санкционный отчёт<input ref={sanctions} type="file" required disabled={busy} style={field}/></label>
    <label>Подтверждение источника средств<input ref={source} type="file" required disabled={busy} style={field}/></label>
    <label>Оценка рисков и решение по этому этапу<input ref={assessment} type="file" required disabled={busy} style={field}/></label>
    </>}
    <label>Решение
      <select value={decision} disabled={busy || reading} style={field} required onChange={e=>{
        const value=e.target.value;
        if (decision==='hold') update({...findings,holdReason:''});
        choose(value==='pass'||value==='hold' ? value : '');
      }}>
        <option value="">Выберите решение</option>
        <option value="hold">Приостановить</option>
        <option value="pass" disabled={holdOnly || (reserved && !canApprove)}>Одобрить</option>
      </select>
    </label>
    {automatic && decision==='hold' ? <label>Причина приостановки
      <textarea rows={3} value={findings.holdReason||''} required disabled={busy || reading}
        maxLength={1500} autoComplete="off" style={field}
        onChange={e=>update({...findings,holdReason:e.target.value})}/>
    </label> : issue ? <p role="alert">{issue}</p> :
      automatic && !canApprove && <div role="status" style={{lineHeight:1.55}}>
        <strong>Что ещё нужно для одобрения</strong>
        <ul style={{listStyle:'disc',paddingLeft:20}}>
          {missingForApproval(findings,automatic,now).map(item=><li key={item}>{item}</li>)}
        </ul>
        {addressReview && !findings.sourceRef.trim() && ((!transfer && !findings.sourceObservation) || !findings.sourceChecked) && <button type="button" disabled={busy || reading}
          style={{padding:10,borderRadius:8,border:'1px solid var(--line)',color:'var(--link)',cursor:'pointer'}}
          onClick={()=>{
            const target=document.getElementById('surf-source-evidence');
            target?.focus({preventScroll:true});
            target?.scrollIntoView({block:'start'});
          }}>Перейти к подтверждению источника средств</button>}
      </div>}
    {decision && <p>{effect}.</p>}
    {spki ? <div style={{display:'grid',gap:8}}>
      <strong>Ключ подписи</strong>
      <p role="status">{sourceStatus ? keyStatus[sourceStatus] : 'Проверяем наличие ключа…'}</p>
      <details open={!!backupFile || (!!sourceStatus && !sourceReady)}>
        <summary>Использовать резервную копию</summary>
        <label>Зашифрованная копия reviewer-private.json
          <input ref={backup} type="file" disabled={busy || checking} style={field} accept=".json,application/json"
            onChange={e=>changeBackup(e.target.files?.[0])}/>
        </label>
        {backupFile && <button type="button" disabled={busy || checking} onClick={()=>changeBackup()}>Убрать файл</button>}
        <p>При подписи файл сохранится в браузере, если хранилище доступно и место для этого ключа свободно. Существующий ключ останется без изменений.</p>
      </details>
      <small>Используйте пароль, заданный при подключении устройства. Файл и пароль остаются в браузере.</small>
    </div> : <p>При первой подписи браузер скачает зашифрованный ключ reviewer-private.json. Сохраните файл отдельно от пароля для проверки перевода.</p>}
    <label>Отдельный пароль ключа · минимум 16 символов
      <input ref={password} type="password" required minLength={16} autoComplete="off" disabled={busy || checking || !sourceReady}
        autoCapitalize="none" spellCheck={false}
        onKeyUp={e=>setCaps(e.getModifierState('CapsLock'))} onBlur={()=>setCaps(false)}
        onChange={e=>{setCheckResult('');setEdgeSpace(/^\s|\s$/.test(e.currentTarget.value));}} style={field}/>
    </label>
    {caps && <small role="status">Включён Caps Lock.</small>}
    {edgeSpace && <small role="status">Есть пробел в начале или конце пароля. Он учитывается при проверке.</small>}
    {spki && <>
      <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
        <button type="button" disabled={busy || reading || checking || !sourceReady} onClick={()=>checkKey()}
          style={{padding:10,border:'1px solid #8b93a5',borderRadius:8}}>
          {checking ? 'Проверяем ключ…' : 'Проверить ключ и пароль'}
        </button>
        {sourceStatus==='device' && <button type="button" disabled={busy || reading || checking}
          onClick={()=>checkKey(true)}>Скачать зашифрованную копию</button>}
      </div>
      <small>Проверка проходит на устройстве без отправки решения. Пароль нужен и для скачивания копии.</small>
      {checkResult && <p role="status">{checkResult}</p>}
    </>}
    {!spki && <label>Повторите пароль ключа
      <input ref={repeat} type="password" required minLength={16} autoComplete="off" disabled={busy} style={field}/>
    </label>}
    <button type="button" disabled={busy || checking || !sourceReady || reading || !ready} onClick={sign}
      style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
      {reading ? 'Читаем документ…' : busy ? 'Проверяем подпись…' : 'Подписать и отправить решение'}
    </button>
    <p role="status">{message}</p>
    </>}
  </div>;
}
