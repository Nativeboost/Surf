import {ReviewerEnrollment,saveMandate} from './ReviewerEnrollment';
import type {ReviewReceipt} from './reviewReports';
import {InlineBusinessReview,downloadReviewFile} from './InlineBusinessReview';
import {canReview,verifyMandate} from './reviewerMandate';
import {checkReviewerKey,prepareReplacement} from './reviewerDevice';
import {useEffect,useRef,useState} from 'react';
import {useFetchClient} from '@strapi/strapi/admin';

const labels = {
  unassigned:'Ожидаем подключения проверяющего.',
  wallet_unavailable:'Сервер не подтвердил кошелёк для приёма USDT.',
  payer:'Проверьте личность плательщика, санкционные риски и происхождение средств.',
  payer_verified:'Заключение по плательщику принято. Покупатель сможет открыть оплату после подтверждения котировки.',
  awaiting_transfer:'Ожидаем подтверждение перевода в TRON.',
  transfer:'Проверьте отправителя, его связь с плательщиком, происхождение средств и риск перевода.',
  transfer_verified:'Заключение по переводу принято. Статус выпуска смотрите в Live Sales.',
  hold:'Проверка остановлена. Передайте дело ответственному за AML.',
};
type Review = {receipt?:ReviewReceipt|null; request?:{reference:string;requestedAt:string}; state:keyof typeof labels; scope?:string; subject?:string; facts?:Record<string,unknown>};
const path = '/surf-finance/business-review';

const checkLabels = {
  assigned:'Проверяющий активен и имеет нужную роль',
  pinned:'Аккаунт привязан к Business',
  manual:'Ручная проверка разрешена',
  receiving:'Настроены приём USDT и доступ к Tatum',
  issue:'Выпуск разрешён, лимиты заданы',
  hook:'Секрет вебхука подключён',
  limits:'Лимиты пополнений заданы',
  enrolled:'Подпись проверяющего настроена',
};
type SigningIncident={id:string;reference:string;openedAt:string;keyId:string};
type Grant={pilot:string;owner:string;reviewer:number;spki:string;proof:string};
type Rotation={reference:string;incidentId:string;keyId:string;replacement:Grant;ready:boolean};
type Setup = {
  reviewComplete?:boolean;
  verificationPending?:boolean;
  issuePaused?:boolean;
  signingIncident?:SigningIncident;
  rotation?:Rotation; canRotate?:boolean;
  checks:Record<keyof typeof checkLabels,boolean>|null;
  signer?:string; enrollmentOwner?:string;
  proposal?:Grant;
  registration?:{checkedAt:string;role:'operator'|'operator_reviewer';keyId:string|null};
  conflict?:boolean; awaitingBinding?:boolean;
  canReserve?:boolean; canOpen?:boolean; canRenew?:boolean; quoteReady?:boolean; waitingForReceipt?:boolean;
  payment?:{state:string;expiresAt:string;qrReady:boolean};
  invoice?:{reference:string;amountCents:500;network:'TRON';asset:'USDT'};
  issuerTopUpBps?:number;
  collection?:'funded'|'inactive'|'low'|'unknown';
  collectionLimitSun?:number; collectionBalanceSun?:number; trxFundingAddress?:string;
  intake?:{facts:Record<string,unknown>;scope:string};
  device?:{owner:string;spki:string};
};

const rotationPath='/surf-finance/business-signing-rotation';
const recoveryButton={padding:10,borderRadius:8,border:'1px solid var(--line)',color:'var(--link)',cursor:'pointer'};
function KeyReplacement({current,grant,rotation,refresh,lock}:{
  current:SigningIncident;grant:Grant;rotation?:Rotation;refresh:()=>void;lock:(value:boolean)=>void;
}) {
  const {post}=useFetchClient();
  const first=useRef<HTMLInputElement>(null),second=useRef<HTMLInputElement>(null);
  const [message,tell]=useState('');
  const [busy,wait]=useState(false);
  const [show,expand]=useState(false);
  const {reference,id:incidentId}=current;
  async function copyAgain() {
    if (!rotation || busy) return;
    const secret=first.current?.value ?? '';
    if (first.current) first.current.value='';
    wait(true);lock(true);
    try {
      const result=await checkReviewerKey({owner:grant.owner,spki:rotation.replacement.spki},secret,downloadReviewFile);
      tell(result==='verified' ? 'Проверьте новую копию в загрузках браузера.' :
        'Проверьте новый пароль и используйте профиль, в котором создали замену.');
    } catch {tell('Не удалось скачать копию. Проверьте настройки браузера.');}
    finally {wait(false);lock(false);}
  }
  async function change() {
    if (busy || (rotation && !rotation.ready)) return;
    const secret=first.current?.value ?? '';
    if (!rotation && (secret.length<16 || secret!==second.current?.value))
      return tell('Введите дважды одинаковый новый пароль длиной от 16 символов.');
    if (rotation && !window.confirm('Включить ключ '+rotation.keyId+' для этого счёта? Старая подпись перестанет приниматься.')) return;
    wait(true); lock(true); tell('');
    if (first.current) first.current.value='';
    if (second.current) second.current.value='';
    let prepared=false;
    try {
      if (!rotation) {
        const {spki,proof,rotationProof,backup}=await prepareReplacement(
          grant.owner,grant.spki,secret,reference,incidentId);
        downloadReviewFile(backup);
        prepared=true;
        const {data}=await post<Rotation>(rotationPath,{action:'prepare',reference,incidentId,spki,proof,rotationProof});
        if (data.reference!==reference || data.incidentId!==incidentId ||
            (await verifyMandate(data.replacement,grant.owner)).spki!==spki) throw Error();
      } else {
        const {data}=await post<{activated:boolean;reference:string;keyId:string}>(rotationPath,
          {action:'activate',reference,incidentId,spki:rotation.replacement.spki});
        if (!data.activated || data.reference!==reference || data.keyId!==rotation.keyId) throw Error();
      }
    } catch {
      tell(rotation || prepared ? 'Сервер не подтвердил замену. Сохраните копию и нажмите «Проверить статус».' :
        'Браузер не смог создать и проверить ключ. Проверьте доступ к локальному хранилищу.');
      return;
    } finally {wait(false);lock(false);}
    refresh();
  }
  return <div style={{display:'grid',gap:10}}>
    {rotation ? <>
      <strong>Новый ключ · <code>{rotation.keyId}</code></strong>
      <details>
        <summary style={{cursor:'pointer'}}>Скачать зашифрованную копию повторно</summary>
        <label>Пароль нового ключа
          <input type="password" autoComplete="off" ref={first} disabled={busy} style={{width:'100%',padding:10}}/>
        </label>
        <button type="button" disabled={busy} style={recoveryButton} onClick={copyAgain}>Проверить и скачать копию</button>
      </details>
      {rotation.ready ? <>
        <p>Cloudflare подтвердил новый открытый ключ. Сверьте его метку с именем сохранённой копии.</p>
        <button type="button" disabled={busy} style={recoveryButton} onClick={change}>Завершить замену ключа</button>
      </> : <>
        <p>Копия создана на устройстве проверяющего. Для активации сверьте метку и обновите в Cloudflare
          привязку SURF_BUSINESS_AML_MANDATE для surf-strapi-cms. Затем нажмите «Проверить статус».</p>
        <button type="button" style={recoveryButton} onClick={async()=>{
          try {await navigator.clipboard.writeText(JSON.stringify(rotation.replacement));tell('Новый публичный мандат скопирован.');}
          catch {tell('Копирование недоступно. Скачайте публичный мандат.');}
        }}>Скопировать новый публичный мандат</button>
        <button type="button" onClick={()=>saveMandate(rotation.replacement)}>Скачать новый mandate.json</button>
      </>}
    </> : !show ?
      <button type="button" style={recoveryButton} onClick={()=>expand(true)}>Перевыпустить ключ подписи</button> :
      <>
        <p>На доверенном устройстве назначенного проверяющего задайте новый пароль. Браузер скачает зашифрованную копию. Сохраните её отдельно от пароля. Прежний ключ останется действующим до смены привязки.</p>
        <label>Новый пароль подписи · от 16 символов
          <input type="password" autoComplete="new-password" ref={first} disabled={busy} style={{width:'100%',padding:10}}/>
        </label>
        <label>Повторите новый пароль
          <input type="password" autoComplete="new-password" ref={second} disabled={busy} style={{width:'100%',padding:10}}/>
        </label>
        <button type="button" disabled={busy} style={recoveryButton} onClick={change}>
          {busy ? 'Проверяем новый ключ…' : 'Создать ключ и скачать копию'}
        </button>
      </>}
    {message && <p role="status">{message}</p>}
  </div>;
}

function SigningRecovery({reference,keyId,incident,canRequest,grant,rotation,refresh,lock}:{
  reference:string;keyId:string;incident?:SigningIncident;canRequest:boolean;
  grant?:Grant;rotation?:Rotation;refresh:()=>void;lock:(value:boolean)=>void;
}) {
  const {post}=useFetchClient();
  const [submitted,setSubmitted]=useState<SigningIncident>();
  const [busy,wait]=useState(false);
  const [failed,fail]=useState(false);
  const current=incident ?? submitted;
  async function request() {
    if (!canRequest || busy || current) return;
    wait(true);fail(false);
    try {
      const {data}=await post<SigningIncident>('/surf-finance/business-signing-recovery',{reference,keyId});
      if (data.reference!==reference || data.keyId!==keyId || !/^KR-[A-F0-9]{24}$/.test(data.id) ||
          !Number.isFinite(Date.parse(data.openedAt))) throw Error();
      setSubmitted(data);
    } catch {fail(true);}
    finally {wait(false);}
  }
  if (!current && !canRequest) return null;
  return <details open={!!current} style={{padding:14,background:'var(--soft)',borderRadius:10}}>
    <summary style={{cursor:'pointer',fontWeight:600}}>Восстановление доступа к подписи</summary>
    <div style={{display:'grid',gap:10,marginTop:10}}>
      {current ? <>
        <strong role="status">Обращение {current.id} зарегистрировано в Strapi</strong>
        <p>Счёт {current.reference} · {new Date(current.openedAt).toLocaleString('ru-RU')}</p>
        {current.keyId!==keyId ? <strong>Ключ заменён. Действующая метка · {keyId}</strong> :
          grant ? <KeyReplacement current={current} grant={grant} rotation={rotation} refresh={refresh} lock={lock}/> :
          submitted ? <p>Нажмите «Проверить статус», чтобы перейти к замене ключа.</p> :
          <p>Перевыпуск доступен назначенному оператору до первого решения в пределах срока проверки.</p>}
      </> : <>
        <p>Если копия не открывается, зарегистрируйте проблему в Strapi. Система свяжет обращение с этим счётом и действующим ключом.</p>
        <button type="button" disabled={busy} onClick={request}
          style={{padding:10,borderRadius:8,border:'1px solid var(--line)',color:'var(--link)',cursor:'pointer'}}>
          {busy ? 'Регистрируем…' : 'Зарегистрировать проблему с подписью'}
        </button>
        {failed && <p role="alert">Регистрация не подтверждена. Нажмите «Проверить статус».</p>}
      </>}
      <small>Замена ключа не меняет оплату и срок проверки. Решение по платежу подписывается отдельно.</small>
    </div>
  </details>;
}

function trx(sun:number) {
  return (sun/1_000_000).toLocaleString('ru-RU',{maximumFractionDigits:6})+' TRX';
}

function reserved(invoice:Setup['invoice']) {
  return invoice?.amountCents===500 && invoice.network==='TRON' && invoice.asset==='USDT' &&
    typeof invoice.reference==='string' && /^live-[a-f0-9]{32}$/.test(invoice.reference);
}

function saveSigner(source:string) {
  const link = document.createElement('a');
  link.download='Surf-Business-Reviewer.html';
  link.href=URL.createObjectURL(new Blob([source],{type:'application/octet-stream'}));
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),30000);
}

function TopupReview({grant,reference}:{grant:Grant;reference:string}) {
  const {get,post}=useFetchClient();
  const url='/surf-finance/business-topup-review';
  const [current,show]=useState<Review>();
  const [message,tell]=useState('');
  const [busy,wait]=useState(false);
  async function load() {
    wait(true);show(undefined);tell('');
    try {
      const {data}=await get<Review|{state:'idle'}>(url);
      if (data.state==='idle') tell('Нет пополнений, ожидающих подписи.');
      else if (data.facts && data.scope && data.subject) show(data);
      else throw Error();
    } catch {tell('Не удалось сверить платёж. Проверьте статус в Live Sales.');}
    finally {wait(false);}
  }
  return <section>
    <h3>Пополнение Business</h3>
    <button type="button" disabled={busy} style={recoveryButton} onClick={load}>
      {busy?'Проверяем…':'Проверить пополнение'}
    </button>
    {message && <p role="status">{message}</p>}
    {current?.facts && current.scope && <InlineBusinessReview owner={grant.owner} spki={grant.spki}
      subject={current.subject} reference={reference} facts={current.facts} scope={current.scope}
      onArchive={downloadReviewFile} submit={async ({spki,report})=>{
        if (spki!==grant.spki || report.scope!==current.scope) throw Error();
        const {data}=await post<{state:string}>(url,report);
        if (data.state==='payer_verified') return load();
        if (!['hold','transfer_verified'].includes(data.state)) throw Error();
        show(undefined);
        tell(data.state==='hold'?'Пополнение приостановлено.':'Проверка завершена. Подтверждение казначейства и зачисления смотрите в Live Sales.');
      }}/>}
  </section>;
}

export function BusinessReview() {
  const {get,post} = useFetchClient();
  const [setup,setSetup] = useState<Setup>();
  const [data,set] = useState<Review>();
  const [archives,keep]=useState<File[]>([]);
  const [busy,wait] = useState(false);
  const [error,fail] = useState(false);
  const [copyMessage,setCopyMessage] = useState('');
  const [trxCopyMessage,setTrxCopyMessage] = useState('');
  const [unconfirmed,setUnconfirmed] = useState(false);
  const reading=useRef(false);
  const enrolling=useRef(false);
  const [enrollmentBusy,setEnrollmentBusy]=useState(false);
  const reviewer=canReview(setup);
  const canOpen=reviewer && setup?.checks?.enrolled && !setup.payment && setup.canOpen &&
    setup.quoteReady;
  const canReserve = setup?.canReserve===true && !setup.invoice && !setup.conflict;
  async function read(file?:File, reserve=false, open=false, renew=false) {
    if (reading.current || enrolling.current || (reserve && (!canReserve || file)) ||
        (renew && (!setup?.canRenew || !reserved(setup.invoice) || file || reserve || open)) ||
        (open && (!canOpen || !reserved(setup?.invoice) || file || reserve))) return;
    if (open && !window.confirm('Открыть оплату 5 USDT для surf-account-6 на 30 минут? Списание и выпуск не выполняются.')) return;
    reading.current=true;
    wait(true); fail(false);
    setUnconfirmed(false);
    setCopyMessage('');
    setTrxCopyMessage('');
    try {
      if (file) {
        if (!reviewer || !data?.scope || file.size>4096) throw Error();
        const report = JSON.parse(await file.text());
        if (report.scope!==data.scope) throw Error();
        if (!['pass','hold'].includes(report.decision) ||
            !['payer','transfer'].includes(data.state)) throw Error();
        const action = report.decision === 'hold' ? 'Приостановить проверку' :
          data.state === 'payer' ? 'Подтвердить плательщика' : 'Разрешить обработку перевода и выпуск карты';
        if (!window.confirm(action + ' для ' + data.subject + ' · Business · 5 USDT?')) return;
        await post(path,report);
      }
      if (reserve || open || renew) {
        // A lost response can still mean the reservation committed. Read it back before showing a result.
        await post('/surf-finance/business-invoice',{slug:'apple-google-pay',quantity:1,quotedCents:500,
          ...(renew ? {renew:setup?.invoice?.reference} : open ? {reference:setup?.invoice?.reference} : {})}).catch(()=>null);
      }
      const current = await get<Setup>(path+'-setup');
      if (!current?.data?.checks) throw Error();
      const {proposal,registration}=current.data;
      if (proposal) await verifyMandate(proposal,proposal.owner);
      const {rotation,signingIncident}=current.data;
      if (rotation && (!proposal || !signingIncident || rotation.incidentId!==signingIncident.id ||
          rotation.reference!==current.data.invoice?.reference || rotation.reference!==signingIncident.reference ||
          (await verifyMandate(rotation.replacement,proposal.owner)).spki===proposal.spki)) throw Error();
      if ((current.data.awaitingBinding && !proposal) ||
          (registration && (!!registration.keyId!==!!proposal ||
            !Number.isFinite(Date.parse(registration.checkedAt))))) throw Error();
      setSetup(current.data);
      if (open) setUnconfirmed(!current?.data?.payment);
      if (renew) setUnconfirmed(!reserved(current?.data?.invoice) ||
        current?.data?.invoice?.reference===setup?.invoice?.reference);
      if (reserve) setUnconfirmed(!current?.data?.checks || !reserved(current.data.invoice));
      // Ordinary operators need only the setup response. An unpaid reservation
      // without a signing key has no decision to request from the reviewer API.
      if (!canReview(current.data) || current.data.awaitingBinding ||
          !(current.data.signer || current.data.intake)) {
        set(undefined);
        return;
      }
      const response = await get<Review>(path);
      if (!Object.hasOwn(labels,response.data.state)) throw Error();
      set(response.data);
    } catch {setSetup(undefined);set(undefined);fail(true);}
    finally {reading.current=false;wait(false);}
  }
  useEffect(()=>{void read();},[]);
  const intake = reviewer && setup?.enrollmentOwner && setup.intake && data?.state==='unassigned'
    ? {...setup.intake,owner:setup.enrollmentOwner,spki:setup.proposal?.spki} : null;
  const currentCase = intake || (reviewer && setup?.device && data?.facts && data.scope &&
    (data.state==='payer' || data.state==='transfer')
    ? {...setup.device,scope:data.scope,facts:data.facts} : null);
  useEffect(()=>{
    // Revalidate an idle registration when a tab returns, without unmounting
    // an assessment, interrupting a file picker or replaying any operation.
    if (busy || enrollmentBusy || currentCase || (setup?.checks?.enrolled && !setup.trxFundingAddress)) return;
    function resume() {
      if (document.visibilityState==='visible') void read();
    }
    window.addEventListener('pageshow',resume);
    document.addEventListener('visibilitychange',resume);
    return ()=>{
      window.removeEventListener('pageshow',resume);
      document.removeEventListener('visibilitychange',resume);
    };
  },[busy,enrollmentBusy,setup,data]);
  return <section style={{background:'var(--panel)',padding:24,borderRadius:14,maxWidth:760,
    display:'grid',gap:14,marginBottom:20,overflowWrap:'anywhere'}}>
    <h2>Business · 5 USDT{setup?.reviewComplete ? '' : ' · Ручная проверка'}</h2>
    <p>Один выпуск на основной сети TRON. Пополнения проверяются отдельно.</p>
    {data?.request && <strong>Заявка {data.request.reference} · {new Date(data.request.requestedAt).toLocaleString('ru-RU')}</strong>}
    {canReserve && <>
      <p>Покупатель surf-account-6 · USDT TRC-20. До проверки средства остаются на адресе счёта.</p>
      <button type="button" disabled={busy || enrollmentBusy} onClick={()=>read(undefined,true)}
        style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
        Выставить счёт Business · 5 USDT
      </button>
    </>}
    {reviewer && setup?.proposal && setup.checks?.enrolled && setup.invoice && !setup.rotation &&
      <TopupReview key={setup.proposal.spki} grant={setup.proposal} reference={setup.invoice.reference}/>}
    {setup?.invoice && reserved(setup.invoice) && <div role="status">
      <strong>Счёт Business · 5 USDT · TRON</strong>
      <p>{setup.invoice.reference}</p>
      {typeof setup.issuerTopUpBps==='number' && Number.isSafeInteger(setup.issuerTopUpBps) &&
        setup.issuerTopUpBps>=0 && setup.issuerTopUpBps<=10000 &&
        <p>Комиссия эмитента за пополнение · {(setup.issuerTopUpBps/100).toLocaleString('ru-RU')}%</p>}
      {setup.canRenew && <button type="button" disabled={busy} onClick={()=>read(undefined,false,false,true)}
        style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
        Подготовить новый счёт без запуска таймера
      </button>}
      {setup.payment?.state==='treasury_pending' && setup.collection && <p role="status">{{
        funded:'Резерв для исходящего перевода в казначейство есть. Сервер проверит его повторно.',
        inactive:'Для исходящего перевода в казначейство Surf нужно активировать адрес.',
        low:'Сервер проверяет делегированные ресурсы и баланс для перевода в казначейство Surf.',
        unknown:'Не удалось проверить ресурсы для исходящего перевода. Повторите проверку статуса.',
      }[setup.collection]}</p>}
      {!busy && reviewer && setup.checks?.enrolled && setup.payment?.state==='treasury_pending' &&
        setup.trxFundingAddress && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(setup.trxFundingAddress) &&
        typeof setup.collectionBalanceSun==='number' && typeof setup.collectionLimitSun==='number' &&
        <div style={{display:'grid',gap:10}}>
          <strong>Перевод в казначейство Surf ожидает сетевых ресурсов</strong>
          <p>Баланс адреса · {trx(setup.collectionBalanceSun)}. Лимит комиссии · {trx(setup.collectionLimitSun)}.</p>
          <p>Клиент уже оплатил. Ресурсы сети или TRX для исходящего перевода обеспечивает Surf. Повторно отправлять USDT не нужно.</p>
          <code style={{userSelect:'all'}}>{setup.trxFundingAddress}</code>
          <button type="button" onClick={async()=>{
            try { await navigator.clipboard.writeText(setup.trxFundingAddress!);setTrxCopyMessage('Адрес для TRX скопирован.'); }
            catch {setTrxCopyMessage('Выделите и скопируйте адрес вручную.');}
          }}>Скопировать адрес для TRX</button>
          <small role="status">{trxCopyMessage}</small>
          <small>После подготовки ресурсов нажмите «Проверить статус».</small>
        </div>}
      {canOpen && <p>Котировка 5 USDT доступна. Окно оплаты длится 30 минут.</p>}
      {canOpen && <button type="button" disabled={busy} onClick={()=>read(undefined,false,true)}
        style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
        Открыть оплату на 30 минут
      </button>}
      {setup.payment && !setup.reviewComplete && <p>{setup.payment.state==='expired' ? 'Срок счёта истёк. Не отправляйте деньги на старый адрес.' : 'Статус счёта · '+setup.payment.state}</p>}
      {setup.payment?.qrReady && <p>Адрес и QR проверены. Оплата до {new Date(setup.payment.expiresAt).toISOString()} ·{' '}
        <a href={'https://surf.cards/dashboard/cards?invoice='+setup.invoice.reference} target="_blank" rel="noreferrer">Страница оплаты</a></p>}
      {setup.waitingForReceipt && setup.payment?.state==='awaiting' &&
        <p>Нет подтверждённого поступления, доступного для проверки.</p>}
      {setup.reviewComplete ? <>
        <p>Оплата получена. Оба заключения приняты. Повторно платить и подписывать документы не нужно.</p>
        {setup.verificationPending && <p>Сервер сверяет поступление с сетью TRON и реестром Surf.</p>}
        {setup.issuePaused && <p>Поступление подтверждено. Автовыпуск выключен. Запрос эмитенту не отправлен.</p>}
        <a href="/admin/surf-sales" target="_blank" rel="noreferrer" style={{color:'var(--link)'}}>Проверить статус выпуска в «Продажах карт»</a>
      </> : <p>Расчёты и выпуск требуют проверки плательщика и поступившего перевода.</p>}
    </div>}
    {unconfirmed && <p role="alert">Сервер не подтвердил выставление счёта. Обновите статус Business.</p>}
    <button type="button" disabled={busy || enrollmentBusy} onClick={()=>read()}
      style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
      {busy ? 'Проверяем…' : 'Проверить статус'}
    </button>
    {!busy && setup?.registration && <>
      <small>{location.hostname} · {reviewer ? 'Оператор и проверяющий' : 'Оператор'} · Проверено сервером{' '}
        <time dateTime={setup.registration.checkedAt}>{new Date(setup.registration.checkedAt).toLocaleString('ru-RU')}</time>
      </small>
      {setup.registration.keyId ? <p>Метка ключа · <code>{setup.registration.keyId}</code></p> :
        !setup.checks?.enrolled && !reviewer && <p role="status">
          Подключить устройство может только назначенный проверяющий.
        </p>}
    </>}
    {setup?.checks && <details>
      <summary>Условия проверки Business</summary>
      <ul style={{listStyle:'none',padding:0,marginTop:12}}>
        {(Object.keys(checkLabels) as (keyof typeof checkLabels)[]).map(k=>
          <li key={k} style={{marginBottom:6}}>
            <strong>{setup.checks?.[k]===true ? '✓' : '—'}</strong> {checkLabels[k]}
          </li>)}
      </ul>
      <small>Галочки показывают настройки. Котировка, проверка плательщика и решение по переводу выполняются отдельно.</small>
    </details>}
    {setup?.conflict && <p role="alert">Настройки расходятся или уже есть заказ. Новый мандат не создаётся. Сверьте действующую привязку.</p>}
    {reviewer && archives.length>0 && <div style={{display:'grid',gap:8}}>
      <strong>Подписанные отчёты на этом устройстве</strong>
      <small>Сохраните пакет в защищённом досье до закрытия страницы. Статус принятия решения указан отдельно.</small>
      {archives.map((file,i)=><button type="button" key={i} onClick={()=>downloadReviewFile(file)}>
        Скачать · {file.name.endsWith('payer.json')?'Плательщик':'Перевод'} · {new Date(file.lastModified).toLocaleTimeString('ru-RU')}
      </button>)}
    </div>}
    {!busy && !setup?.reviewComplete && setup?.invoice && setup.registration?.keyId && <SigningRecovery
      key={setup.invoice.reference+setup.registration.keyId} reference={setup.invoice.reference}
      keyId={setup.registration.keyId} incident={setup.signingIncident}
      grant={reviewer && setup.canRotate ? setup.proposal : undefined} rotation={setup.rotation}
      lock={active=>{enrolling.current=active;setEnrollmentBusy(active);}} refresh={()=>{void read();}}
      canRequest={!!(reviewer && setup.checks?.enrolled && data?.state==='payer' &&
        data.receipt?.reference===setup.invoice.reference && setup.payment?.state==='aml_pending')}/>}
    {currentCase && !busy && !error && !setup?.rotation?.ready && <InlineBusinessReview key={currentCase.scope}
      {...currentCase} reference={setup?.invoice?.reference} subject={intake ? undefined : data?.subject}
      receipt={intake ? undefined : data?.receipt ?? (setup?.invoice ? null : undefined)}
      onArchive={file=>keep(previous=>[...previous,file])} submit={async ({spki,proof,report})=>{
        if (report.scope!==currentCase.scope || (currentCase.spki && currentCase.spki!==spki)) throw Error();
        if (intake) {
          const result = await post<NonNullable<Setup['proposal']>>('/surf-finance/business-mandate',{spki,proof,report});
          const grant=await verifyMandate(result.data,currentCase.owner);
          if (grant.spki!==spki) throw Error();
        } else await post(path,report);
        await read();
      }}/>}
    {reviewer && setup?.enrollmentOwner && !setup.proposal && !setup.checks?.enrolled &&
      <fieldset key={setup.enrollmentOwner} disabled={busy} style={{border:0,padding:0,minWidth:0}}>
        <legend style={{fontWeight:600,marginBottom:8}}>Подпись проверяющего</legend>
        <ReviewerEnrollment owner={setup.enrollmentOwner} onBusyChange={active=>{
          enrolling.current=active;
          setEnrollmentBusy(active);
        }} onEnrolled={()=>{void read();}} />
      </fieldset>}
    {!busy && !setup?.reviewComplete && setup?.proposal && !setup.rotation && <div style={{display:'grid',gap:10}}>
      <strong role="status">{setup.checks?.enrolled ? 'Подпись проверяющего настроена.' :
        'Strapi подтвердила подпись. Завершите привязку в Cloudflare.'}</strong>
      <details open={!setup.checks?.enrolled}>
        <summary>Данные для Cloudflare</summary>
        <div style={{display:'flex',gap:12,flexWrap:'wrap',marginTop:12}}>
          <button type="button" onClick={()=>saveMandate(setup.proposal)}>Скачать mandate.json</button>
          <button type="button" onClick={async()=>{
            try { await navigator.clipboard.writeText(JSON.stringify(setup.proposal));setCopyMessage('Публичный мандат скопирован.'); }
            catch {setCopyMessage('Не удалось скопировать. Скачайте файл.');}
          }}>Скопировать mandate.json</button>
        </div>
        <small role="status">{copyMessage}</small>
      </details>
      <small>Один выпуск Business на 5 USDT в TRON. Решения по плательщику и по переводу подписываются отдельно.</small>
    </div>}
    {reviewer && setup?.signer && data?.facts && <details>
      <summary>Автономная подпись на отдельном устройстве</summary>
      <button type="button" disabled={busy} onClick={()=>saveSigner(setup.signer!)}
        style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
        Скачать инструмент подписи
      </button>
      <p>Откройте файл локально на устройстве проверяющего.
      Закрытый ключ, пароль и материалы проверки должны остаться у вас.</p>
    </details>}
    <div role="status">{error ? 'Не удалось получить актуальный статус. Нажмите «Проверить статус».' :
      busy || (data?.state==='unassigned' && (setup?.registration || setup?.enrollmentOwner || setup?.proposal)) ||
        (data?.state==='awaiting_transfer' && setup?.invoice && setup.payment?.state!=='awaiting') ? null :
        data && labels[data.state]}</div>
    {(intake || data?.state==='payer') && <p>Решение действует до 24 часов. Подпишите проверку перевода в течение 24 часов после его получения.</p>}
    {reviewer && data?.facts && data.scope && <details open={!currentCase}>
      <summary>Импортировать заключение, подписанное автономно</summary>
      <strong>{data.subject}</strong>
      <details><summary>Данные для сверки</summary>
        <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify({facts:data.facts,scope:data.scope},null,2)}</pre>
      </details>
      <label>Подписанное заключение AML (.json)
        <input style={{display:'block',marginTop:8}} type="file" disabled={busy} accept=".json,application/json"
          onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void read(file);}}/>
      </label>
      <small>Загружайте только заключение по этому этапу. Документы клиента хранятся отдельно.</small>
    </details>}
  </section>;
}
