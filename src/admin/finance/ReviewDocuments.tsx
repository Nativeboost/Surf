import {type Findings, type ReviewReceipt, type buildReports} from './reviewReports';

const field={display:'block',width:'100%',marginTop:6};
type Props={
  receipt:ReviewReceipt; transfer:boolean; docs:ReturnType<typeof buildReports>;
  findings:Findings; update:(next:Findings)=>void; busy:boolean;
};
export function ReviewDocuments({receipt:r,transfer,docs,findings:v,update,busy}:Props) {
  function evidence(key:'sanctionsRef'|'sourceRef',label:string) {
    return <label>{label}
      <input type="text" value={v[key]} autoComplete="off" maxLength={160} style={field}
        onChange={e=>update({...v,[key]:e.target.value,[key==='sanctionsRef'?'sanctionsChecked':'sourceChecked']:false})}/>
    </label>;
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
      <p>Отправитель (hex) · {r.sender}</p>
      <p>Адрес счёта · {r.address}</p>
      <strong>Tatum · адрес не найден в проверенных списках</strong>
      <p>Результат записан {new Date(r.screenedAt).toLocaleString('ru-RU')}. Транзакция и личность требуют отдельной проверки.</p>
      <small>Подписать оба решения до {new Date(r.receivedAt+86_400_000).toLocaleString('ru-RU')} по местному времени.</small>
    </div>
    <p>Документы собраны автоматически. Сверьте сведения с защищённым досье. Укажите номера записей без персональных данных. Собственный платёж одобрять нельзя.</p>
    {docs.map(({title,text},i)=><div className="sf-card" key={title} style={{display:'grid',gap:12,padding:14,minWidth:0}}>
      <strong>{i+1}. {title}</strong>
      {i===0 ? <>
        {evidence('sanctionsRef','Номер записи о санкционной проверке')}
        {check('sanctionsChecked',transfer ? 'Участники перевода проверены по санкционным спискам. Совпадения разобраны.' :
          'Плательщик проверен по санкционным спискам. Совпадения разобраны.')}
      </> : i===1 ? <>
        {evidence('sourceRef',transfer ? 'Номер подтверждения перевода в досье' : 'Номер записи о личности и происхождении средств')}
        {check('sourceChecked',transfer ? 'Связь отправителя с плательщиком и источник перевода подтверждены.' :
          'Личность, право распоряжения и происхождение средств подтверждены.')}
      </> : <>
        {check('riskChecked',transfer ? 'Оценены прямые и косвенные риски перевода. Нерешённых вопросов нет.' :
          'Риски плательщика оценены. Нерешённых вопросов нет.')}
        <label>Обоснование решения
          <textarea value={v.rationale} rows={3} maxLength={1500} autoComplete="off"
            style={{...field,padding:10,borderRadius:6,border:'1px solid var(--line)',font:'inherit',color:'inherit',background:'var(--panel)'}}
            onChange={e=>update({...v,rationale:e.target.value})}/>
        </label>
      </>}
      <details>
        <summary style={{cursor:'pointer',color:'var(--link)'}}>Текст отчёта</summary>
        <pre style={{whiteSpace:'pre-wrap',font:'inherit',lineHeight:1.55,marginTop:10}}>{text}</pre>
      </details>
    </div>)}
    <small>Три отчёта и подпись сохраняются одним файлом на устройстве. Сервер получает только решение с отпечатками документов и подписью.</small>
  </fieldset>;
}
