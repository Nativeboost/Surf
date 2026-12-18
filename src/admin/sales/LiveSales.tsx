import { useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';

const labels:Record<string,string>={take:'Взято в работу',release:'Возвращено в очередь',opened:'Счёт создан',expired:'Срок истёк',accepted:'Платёж принят',review:'На сверке',
  aml_queued:'Ожидание AMLBot',aml_pending:'Проверка AMLBot',aml_review:'Нужна проверка AML',aml_clear:'Проверка AML пройдена',
  approved:'Переплата согласована',waiting_gas:'Ожидание ресурсов',signed:'Перевод подписан',attempt:'Попытка отправки',
  rpc_error:'Ошибка запроса к сети',signature_expired:'Подпись просрочена',collection_review:'Сбор на сверке',
  collected:'Казначейство получило перевод',test_activation:'Тестовая карта активирована'};
interface Receipt {
  amlStatus?:string; amlDetails?:{uid?:string;score?:number;reason?:string;threshold?:number};
  owner?:string; mine?:boolean; sweepTxId?:string; openedAt:string;
  history?:{id:number;createdAt:string;eventKind:string;details:{actor?:string;reviewer?:string;attemptTx?:string;sweepTxId?:string;treasuryTxId?:string;txId?:string;receivedUnits?:string;creditUnits?:string}}[];
  reference:string; productName:string; customerEmail:string; address:string; txId?:string; treasuryTxId?:string; sweepState?:string; treasuryAddress?:string; receivedUnits?:string;
  creditUnits?:string; reviewedBy?:string; reviewedAt?:string;
  paidAt?:string; totalCents:number; paymentState:string; canActivate:boolean; activated:boolean;
}
interface Result {
  screening?: {local:boolean; tatumConfigured:boolean; required:boolean; threshold:number|null;
    lastCompletedAt:string|null; failed:boolean};
  receivedUnits:string; collectedUnits:string; pendingUnits:string; owedUnits:string;
  count:number; paidCount:number; paidCents:number; rows:Receipt[];
  gifts:{reference:string;customerRef:string;productName:string;activatedAt:string}[];
}
const states:Record<string,string> = {confirmed:'Оплачен',received:'Получено на адрес заказа',awaiting:'Ожидается перевод',expired:'Срок истёк',review:'На сверке'};
const usdt = (cents:number) => (cents/100).toFixed(2)+' USDT';
const units = (value:string) => (BigInt(value)/1000000n).toString()+'.'+(BigInt(value)%1000000n).toString().padStart(6,'0');

export default function LiveSales({reconciliation=false}:{reconciliation?:boolean}) {
  const [queue,setQueue]=useState(reconciliation?'open':'all');
  const [search,setSearch]=useState('');
  const [term,setTerm]=useState('');
  const {get,post} = useFetchClient();
  const [data,setData] = useState<Result>();
  const [page,setPage] = useState(1);
  const [revision,refresh] = useState(0);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [recipient,setRecipient] = useState('');
  const [slug,setSlug] = useState('virtual-card');
  const attempt = useRef<{key:string;nonce:string}>();
  const locked = useRef(false);
  useEffect(()=>{
    const ctrl = new AbortController();
    let reading = false;
    async function read() {
      if (reading || ctrl.signal.aborted) return;
      reading = true;
      try {
        const res = await get<Result>('/surf-finance/live-sales?page='+page+'&queue='+queue+'&search='+encodeURIComponent(search),{signal:ctrl.signal});
        if (!ctrl.signal.aborted) setData(res.data);
      } catch { if (!ctrl.signal.aborted) setError('Не удалось обновить поступления.'); }
      finally { reading = false; }
    }
    read();
    const timer = setInterval(read,20000);
    return ()=>{ctrl.abort();clearInterval(timer);};
  },[get,page,revision,queue,search]);
  async function run(work:()=>Promise<void>) {
    if (locked.current) return;
    locked.current=true;setBusy(true);setError('');
    try { await work();refresh(x=>x+1); }
    catch { setError('Не удалось выполнить действие. Обновите поступления и повторите попытку.'); }
    finally { locked.current=false;setBusy(false); }
  }
  return <section className="sf-card">
    <div className="sf-heading"><h2>Поступления USDT · TRON mainnet</h2>
      <button type="button" onClick={()=>{setError('');refresh(x=>x+1);}}>Обновить</button></div>
    {reconciliation && <form className="sc-filter" onSubmit={e=>{e.preventDefault();setPage(1);setSearch(term.trim());refresh(v=>v+1);}}>
      <select aria-label="Очередь" value={queue} onChange={e=>{setQueue(e.target.value);setPage(1);setData(undefined);}}>
        <option value="open">Требуют внимания</option><option value="review">На сверке</option>
        <option value="debt">Долг клиенту</option><option value="gas">Не хватает ресурсов</option>
        <option value="pending">Ожидают сбора</option><option value="collected">Собраны</option><option value="all">Все заказы</option>
      </select>
      <input aria-label="Поиск" placeholder="Email, заказ, адрес или TXID" maxLength={128} value={term} onChange={e=>setTerm(e.target.value)}/>
      <button>Найти</button>
    </form>}
    {error && <p role="alert">{error}</p>}
    {data && <>
      {data.screening && <div>
        <p>Запуск сверки · {data.screening.local ? 'Strapi каждые 2 минуты' : 'Внешний планировщик'}
          {' · '}Tatum · {data.screening.tatumConfigured ? 'ключ задан' : 'нет ключа'}
          {' · '}AMLBot · {!data.screening.required ? 'отключён для новых заказов' :
            data.screening.threshold === null ? 'не настроен' :
              'настройки заданы, порог ' + data.screening.threshold + '%, санкции при любом риске'}</p>
        {data.screening.local && <p>Последний завершённый цикл · {data.screening.lastCompletedAt ?
          new Date(data.screening.lastCompletedAt).toLocaleString('ru-RU') : 'ещё не выполнялся после запуска'}</p>}
        {data.screening.failed && <p role="alert">Сбой сверки. Повтор через две минуты.</p>}
      </div>}
      {reconciliation && <h3>Итого по всем заказам</h3>}
      <p>Выручка за выпуск <strong>{usdt(data.paidCents)}</strong> · Оплаченных заказов {data.paidCount}</p>
      <p>Получено по принятым платежам {units(data.receivedUnits)} USDT · В казначействе {units(data.collectedUnits)} USDT
        {' · '}Ожидает сбора {units(data.pendingUnits)} USDT · Долг клиентам {units(data.owedUnits)} USDT</p>
      {reconciliation && <h3>По фильтру · {data.count}</h3>}
      {data.rows.length ? <div className="sf-scroll"><table><thead><tr>
        {['Заказ','Кошелёк заказа','Оплата','Активация'].map(x=><th key={x}>{x}</th>)}
      </tr></thead><tbody>{data.rows.map(r=><tr key={r.reference}>
        <td>{r.productName}<br/>{r.customerEmail}<br/><small>{r.reference}</small>
          {reconciliation && <div className="sc-owner">
            <small>{new Date(r.openedAt).toLocaleString('ru-RU')}</small>
            <span>{r.owner?'В работе · '+r.owner:'Без исполнителя'}</span>
            {(!r.owner || r.mine) && <button disabled={busy} onClick={()=>run(async()=>{
              await post('/surf-finance/live-sales/'+r.reference+'/assignment',{action:r.mine?'release':'take'});
            })}>{r.mine?'Вернуть в очередь':'Взять в работу'}</button>}
          </div>}
          <details><summary>История операций</summary>
            {!r.history?.length && <small>Записей пока нет. Текущие данные указаны в заказе.</small>}
            {r.history?.map(({id,createdAt,eventKind,details:d})=>{
              const tx=d.attemptTx || d.treasuryTxId || (eventKind==='signed'?d.sweepTxId:undefined) || d.txId;
              return <p key={id}>{new Date(createdAt).toLocaleString('ru-RU')} · {labels[eventKind] || eventKind}
                {d.receivedUnits && <><br/>Получено по заказу {units(d.receivedUnits)} USDT</>}
                {d.creditUnits && <> · Долг {units(d.creditUnits)} USDT</>}
                {eventKind==='approved' && <> · {d.reviewer}</>}{d.actor && <> · {d.actor}</>}
                {tx && <a href={'https://tronscan.org/#/transaction/'+tx} target="_blank" rel="noreferrer"> TX ↗</a>}</p>;
            })}
          </details></td>
        <td><code>{r.address}</code>{r.txId && <div><a href={'https://tronscan.org/#/transaction/'+r.txId}
          target="_blank" rel="noreferrer">Перевод покупателя ↗</a></div>}{r.treasuryTxId && <div><a href={'https://tronscan.org/#/transaction/'+r.treasuryTxId} target="_blank" rel="noreferrer">Поступление в казначейство ↗</a></div>}
        {reconciliation && r.sweepTxId && !r.treasuryTxId && <div><a target="_blank" rel="noreferrer" href={'https://tronscan.org/#/transaction/'+r.sweepTxId}>Проверить отправку ↗</a></div>}
        {r.sweepState==='waiting_gas' && <div>Нужны TRX или делегированные ресурсы на адресе заказа</div>}
        {r.amlStatus!=='review' && r.sweepState==='review' && <div>Проверьте перевод в казначейство</div>}</td>
        <td>{states[r.paymentState]} · {usdt(r.totalCents)}{r.receivedUnits && <div>Получено {units(r.receivedUnits)} USDT</div>}
          {r.amlStatus && r.amlStatus!=='required' && <div>
            AMLBot · {labels['aml_'+r.amlStatus] || 'Проверка выполняется'}
            {r.amlDetails?.score != null && <div>Риск {(100*r.amlDetails.score).toFixed(1)}% · порог {r.amlDetails.threshold}%</div>}
            {r.amlDetails?.reason && <div>Причина · {r.amlDetails.reason}</div>}
            {r.amlDetails?.uid && <small>UID {r.amlDetails.uid}</small>}
          </div>}
          {r.creditUnits && <div>Долг клиенту {units(r.creditUnits)} USDT<br/><small>{r.reviewedBy} · {r.reviewedAt}</small></div>}
          {r.paymentState==='review' && !r.sweepState && !r.creditUnits && r.txId && r.receivedUnits &&
            BigInt(r.receivedUnits)>BigInt(r.totalCents)*10000n &&
            <button type="button" disabled={busy} onClick={()=>{
              const extra=units(String(BigInt(r.receivedUnits!)-BigInt(r.totalCents)*10000n));
              if (!window.confirm('Заказ '+r.reference+' · '+r.customerEmail+'\\nЗа выпуск '+usdt(r.totalCents)+
                '. Долг клиенту '+extra+' USDT. Запустить сбор всей суммы '+units(r.receivedUnits!)+
                ' USDT в казначейство с расходом сетевых ресурсов?')) return;
              run(async()=>{await post('/surf-finance/live-sales/'+r.reference+'/overpayment',
                {txId:r.txId,receivedUnits:r.receivedUnits,totalCents:r.totalCents});});
            }}>Проверить и принять переплату</button>}
          {r.paidAt && <small>{new Date(r.paidAt).toLocaleString('ru-RU')}</small>}</td>
        <td>{r.activated ? 'Активирована · тест' : r.canActivate ? <button disabled={busy} onClick={()=>run(async()=>{
          await post('/surf-finance/live-sales/'+r.reference+'/activate',{});
        })}>Activate</button> : '—'}</td></tr>)}</tbody></table></div> : <p>{reconciliation?'По фильтру нет заказов.':'Счетов на оплату пока нет.'}</p>}
      {data.count>20 && <div className="sf-pager"><button disabled={page===1} onClick={()=>setPage(p=>p-1)}>←</button>
        <span>{page} / {Math.ceil(data.count/20)}</span><button disabled={page*20>=data.count} onClick={()=>setPage(p=>p+1)}>→</button></div>}
      {!reconciliation && <details><summary>Подарочная карта</summary>
        <p>Активация тестовая. Подарок выдаётся указанному Customer ID без оплаты.</p>
        <form className="sc-gift" onSubmit={e=>{e.preventDefault();run(async()=>{
          const id=recipient.trim();const key=id+'/'+slug;
          if (attempt.current?.key!==key) attempt.current={key,nonce:crypto.randomUUID()};
          await post('/surf-finance/gift-activations',{customerRef:id,slug,nonce:attempt.current.nonce});
          attempt.current=undefined;setRecipient('');
        });}}>
          <label>Customer ID получателя<input value={recipient} onChange={e=>setRecipient(e.target.value)} required pattern="surf-account-[1-9][0-9]{0,14}" placeholder="surf-account-123"/></label>
          <label>Продукт<select value={slug} onChange={e=>setSlug(e.target.value)}>
            <option value="virtual-card">Virtual Card</option><option value="apple-google-pay">Apple &amp; Google Pay</option></select></label>
          <button type="submit" disabled={busy}>Активировать в подарок</button>
        </form>
        {data.gifts.map(g=><p key={g.reference}>{g.productName} · {g.customerRef} · {new Date(g.activatedAt).toLocaleString('ru-RU')} · Подарок</p>)}
      </details>}
    </>}
    {!data && !error && <p role="status">Загружаем поступления…</p>}
  </section>;
}
