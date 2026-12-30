import {useEffect,useRef,useState} from 'react';
import {ReviewDocuments} from './ReviewDocuments';
import {initialFindings,buildReports,matchesReceipt,readyToSign,reportFiles,evidenceSession,
  evidenceFingerprint,evidenceError,draftRationale,missingForApproval,usesPilotAddressScreening,
  type EvidenceKey,type Findings,type ReviewReceipt} from './reviewReports';
import {signOnDevice} from './reviewerDevice';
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

// Keep the exact field order of admissionFacts / transferFacts on the server.
function canonical({facts:f,owner,scope,spki}:Props) {
  if (!hash(owner) || !hash(scope) || !address(f.treasury) ||
      (spki!==undefined && !/^[A-Za-z0-9+/]{122}==$/.test(spki)) ||
      (f.stage!=='payer' && f.stage!=='transfer')) return null;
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
  const effect=decision==='hold' ? (transfer ? 'Остановить обработку перевода и выпуск карты' : 'Остановить обработку счёта') :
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
    if (busy || reading || !verified || !decision || !ready) return;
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
      transfer ? ' · '+facts.txId+' · событие '+facts.index : '');
    if (!window.confirm([action+'? '+effect+'.','surf-account-6 · Business · 5 USDT · TRON',stage,
      'Отпечаток данных '+scope,'Вы подпишете и отправите решение в Strapi.'].join('\n'))) return;
    let sent=false;
    wait(true); notify('');
    const keyFile=backup.current?.files?.[0];
    for (const ref of [password,repeat,backup]) if (ref.current) ref.current.value='';
    try {
      const signed=await signOnDevice({owner,spki,scope,decision,password:secret,files,backup:keyFile});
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
        docs ? 'Подписание не удалось. Проверьте пароль и ключ проверяющего.' :
        'Подписание не удалось. Проверьте пароль, ключ и три разных документа по этому этапу.');
    } finally {wait(false);}
  }

  return <div style={{display:'grid',gap:12,overflowWrap:'anywhere'}}>
    <strong>{transfer ? '2. Перевод' : '1. Плательщик'} · surf-account-6 · Business · 5 USDT</strong>
    <p>Оператор и проверяющий · Strapi ID {reviewerId}</p>
    <div>
      <p>TRON Mainnet · USDT TRC-20 · {String(facts.contract)}</p>
      <p>Кошелёк Surf · {String(facts.treasury)}</p>
      {transfer && !automatic && <>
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
      </div>}
    {decision && <p>{effect}.</p>}
    {spki ? <details><summary>На другом устройстве или после очистки браузера</summary>
      <label>Зашифрованная копия reviewer-private.json
        <input ref={backup} type="file" disabled={busy} style={field} accept=".json,application/json"/>
      </label>
    </details> : <p>При первой подписи браузер скачает зашифрованный ключ reviewer-private.json. Сохраните файл отдельно от пароля для проверки перевода.</p>}
    <label>Отдельный пароль ключа · минимум 16 символов
      <input ref={password} type="password" required minLength={16} autoComplete="off" disabled={busy} style={field}/>
    </label>
    {!spki && <label>Повторите пароль ключа
      <input ref={repeat} type="password" required minLength={16} autoComplete="off" disabled={busy} style={field}/>
    </label>}
    <button type="button" disabled={busy || reading || !ready} onClick={sign}
      style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
      {reading ? 'Читаем документ…' : busy ? 'Проверяем подпись…' : 'Подписать и отправить решение'}
    </button>
    <p role="status">{message}</p>
    </>}
  </div>;
}
