import {reviewStatements, type Findings, type ReviewReceipt, type buildReports, type EvidenceKey} from './reviewReports';

const field={display:'block',width:'100%',marginTop:6};
type Props={
  receipt:ReviewReceipt; transfer:boolean; addressReview?:boolean; docs:ReturnType<typeof buildReports>;
  findings:Findings; draft:string; update:(next:Findings)=>void; busy:boolean;
  linkEvidence:(key:EvidenceKey,input:File|string)=>void;
};
export function ReviewDocuments({receipt:r,transfer,addressReview=false,docs,findings:v,draft,update,busy,linkEvidence}:Props) {
  const labels=reviewStatements(transfer,addressReview);
  function observe(sourceObservation:Findings['sourceObservation']) {
    update({...v,sourceObservation,sourceChecked:false,riskChecked:false});
  }
  function evidence(key:EvidenceKey) {
    const screening=key==='sanctionsRef';
    const signed=r.payerReports?.[screening?'sanctions':'source'];
    const label=screening?'санкционной проверки':'источника средств';
    const linked=/^SHA-256:[a-f0-9]{64}$/.test(v[key]);
    const record=(
      <div style={{background:'var(--soft)',padding:12,borderRadius:8}}>
        <strong>{screening?'Запись Surf о проверке адреса в Tatum':'Запись Surf о поступлении TRON'}</strong>
        <p style={{fontFamily:'monospace'}}>{screening?r.screeningEventId:r.transferKey}</p>
        {signed && <p>Подписанный отчёт по плательщику · SHA-256 {signed}</p>}
      </div>
    );
    if (screening && addressReview) return <>
      {record}
      <p>Отчёт по адресу сформирован автоматически. Сверьте адрес с переводом и проверьте применимые ограничения. При сомнениях приостановите обработку.</p>
    </>;
    const signedSource=addressReview && transfer && !screening && !!signed;
    const canObserve=addressReview && !transfer && !screening && !v.sourceRef.trim();
    const note=v.sourceObservation;
    if (canObserve && note) return <>
      {record}
      <strong>Проверка по защищённому досье</strong>
      <p>Опишите только факты из проверенной записи. Заявления плательщика и данных сети недостаточно. Не вводите ФИО, реквизиты или пароли. Описание останется в подписанном отчёте на устройстве.</p>
      {([['record','Какую запись вы изучили и за какой период?'],
        ['ownership','Как запись подтверждает право плательщика распоряжаться средствами?'],
        ['origin','Какие операции подтверждают происхождение этих средств?']] as const).map(([fieldName,label])=>
        <label key={fieldName}>{label}
          <textarea rows={3} value={note[fieldName]} maxLength={600} autoComplete="off" spellCheck={false}
            style={field} onChange={e=>observe({...note,[fieldName]:e.target.value})}/>
        </label>)}
      <small>При исправлении описания подтвердите источник средств и риски заново.</small>
      <button type="button" onClick={()=>observe(undefined)}>Удалить описание и выбрать документ или номер записи</button>
    </>;
    const reference=<label>{addressReview ? 'Или укажите номер существующей записи в досье без персональных данных' :
      'Номер записи для '+label+' без персональных данных'}
      <input type="text" value={v[key]} autoComplete="off" maxLength={160} style={field}
        onChange={e=>linkEvidence(key,e.target.value)}/>
    </label>;
    const inputs=linked ? <>
        <p>Отпечаток документа · {v[key]}</p>
        <button type="button" onClick={()=>linkEvidence(key,'')}>Убрать привязку</button>
      </> : <>
        <label style={{position:'relative',display:'inline-block',border:'1px solid var(--line)',borderRadius:8,
          padding:10,textAlign:'center',color:'var(--link)',cursor:'pointer'}}>
          Выбрать документ из досье
          <input type="file" aria-label={'Документ для проверки '+(screening?'санкционных рисков':'источника средств')}
            style={{position:'absolute',inset:0,width:'100%',height:'100%',opacity:0,cursor:'pointer'}}
            onChange={e=>{
              const file=e.target.files?.[0];
              e.target.value='';
              if (file) linkEvidence(key,file);
            }}/>
        </label>
        {addressReview ? reference : <details>
          <summary style={{cursor:'pointer',color:'var(--link)'}}>Уже есть номер записи в досье</summary>
          {reference}
        </details>}
      </>;
    return <>
      {record}
      {addressReview ? <>
        <p>{transfer ? 'Сверьте выписку или историю вывода с аккаунта плательщика с отправителем, суммой и временем этого перевода.' :
          'Сверьте происхождение средств и право плательщика ими распоряжаться. Подойдёт, например, именная выписка с историей покупки и вывода USDT.'}</p>
        <strong role="status">{linked ? 'Документ привязан.' : v[key].trim() ? 'Номер указан. Сверьте запись с досье.' :
          signedSource ? 'Подписанный отчёт об источнике средств уже привязан к этому счёту. Повторно выбирать документ не нужно.' :
          'Выберите документ, укажите номер записи или опишите проверку по досье.'}</strong>
        <small>TXID и запись Tatum не подтверждают происхождение средств. При смене документа или номера две отметки сбрасываются. Заново подтвердите источник средств и оценку рисков.</small>
      </> : <p>{screening ? transfer ?
        'Сверьте отчёт о санкционной проверке участников этого перевода.' :
        'Сверьте датированный отчёт о проверке плательщика по санкционным спискам.' :
        transfer ? 'Сверьте подтверждение отправки с кошелька плательщика с этой транзакцией.' :
        'Сверьте досье плательщика с документами о происхождении денег, например с именной выпиской и историей операций.'}</p>}
      {signedSource ? <details open={linked || undefined}>
        <summary style={{cursor:'pointer',color:'var(--link)'}}>Дополнительный документ или номер записи (необязательно)</summary>
        {inputs}
      </details> : inputs}
      {canObserve && <button type="button" onClick={()=>observe({record:'',ownership:'',origin:''})}>
        Описать проверку по досье
      </button>}
    </>;
  }
  function check(key:'sanctionsChecked'|'sourceChecked'|'riskChecked',label:string) {
    return <label style={{display:'flex',gap:10,alignItems:'flex-start',lineHeight:1.45}}>
      <input type="checkbox" checked={v[key]} style={{flexShrink:0,marginTop:3}}
        onChange={e=>update({...v,[key]:e.target.checked})}/>{label}
    </label>;
  }
  return <fieldset disabled={busy} style={{display:'grid',gap:14,border:0,padding:0,minWidth:0}}>
    <div className="sf-card" style={{padding:16,background:'var(--soft)'}}>
      <strong>Отчёты по платежу · 5 USDT</strong>
      <p>Поступление · {new Date(r.receivedAt).toLocaleString('ru-RU')} · событие {r.index}</p>
      <a style={{color:'var(--link)',textDecoration:'underline'}}
        href={'https://tronscan.org/#/transaction/'+r.txId} target="_blank" rel="noreferrer">Сверить перевод в TRONSCAN ↗</a>
      <p>TXID · {r.txId}</p>
      <p>Отправитель (hex) · {r.sender}</p>
      <p>Адрес счёта · {r.address}</p>
      <strong>Tatum · адрес не найден в проверенных списках</strong>
      <p>Результат записан {new Date(r.screenedAt).toLocaleString('ru-RU')}. {addressReview ?
        'Tatum проверяет только адрес. Оценку плательщика и перевода выполняет проверяющий.' :
        'Транзакция и личность требуют отдельной проверки.'}</p>
      <small>Подписать оба решения до {new Date(r.receivedAt+86_400_000).toLocaleString('ru-RU')} по местному времени.</small>
    </div>
    <p>{addressReview ? 'Форма пилота не запрашивает отдельный отчёт по ФИО.' :
      'Записи Surf уже добавлены. Для каждой проверки выберите документ из защищённого досье.'} Браузер рассчитает отпечаток документа без загрузки на сервер. Собственный платёж одобрять нельзя.</p>
    {docs.map(({title,text},i)=><div className="sf-card" key={title}
      id={i===1?'surf-source-evidence':undefined} tabIndex={i===1?-1:undefined}
      aria-labelledby={i===1?'surf-source-title':undefined}
      style={{display:'grid',gap:12,padding:14,minWidth:0,scrollMarginTop:i===1?96:undefined}}>
      <strong id={i===1?'surf-source-title':undefined}>{i+1}. {title}</strong>
      {i===0 ? <>
        {evidence('sanctionsRef')}
        {check('sanctionsChecked',labels.sanctions)}
      </> : i===1 ? <>
        {evidence('sourceRef')}
        {check('sourceChecked',labels.source)}
      </> : <>
        {check('riskChecked',labels.risk)}
        <label>Обоснование решения
          <textarea value={v.rationale} rows={9} maxLength={1500} autoComplete="off"
            style={{...field,padding:10,borderRadius:6,border:'1px solid var(--line)',font:'inherit',
              lineHeight:1.5,color:'inherit',background:'var(--panel)',resize:'vertical'}}
            onChange={e=>update({...v,rationale:e.target.value})}/>
        </label>
        {v.rationale===draft ?
          <small>Черновик составлен по данным TRON и Tatum. Проверьте текст перед подписью и при необходимости дополните его.</small> :
          <button type="button" onClick={()=>update({...v,rationale:draft})}>Восстановить черновик по данным TRON и Tatum</button>}
      </>}
      <details>
        <summary style={{cursor:'pointer',color:'var(--link)'}}>Текст отчёта</summary>
        <pre style={{whiteSpace:'pre-wrap',font:'inherit',lineHeight:1.55,marginTop:10}}>{text}</pre>
      </details>
    </div>)}
    <small>Три отчёта и подпись сохраняются одним файлом на устройстве. Сервер получает только решение с отпечатками документов и подписью.</small>
  </fieldset>;
}
