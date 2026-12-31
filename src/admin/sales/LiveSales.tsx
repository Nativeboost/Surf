import { useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';

const labels:Record<string,string>={take:'Взято в работу',release:'Возвращено в очередь',opened:'Счёт создан',expired:'Срок истёк',accepted:'Платёж принят',review:'На сверке',
  business_rescreen_queued:'Перевод направлен на автоматическую проверку',business_received:'Платёж подтверждён на адресе Surf',
  issuer_request:'Попытка выпуска',issuer_denied:'Эмитент отклонил запрос',
  issuer_closure_attested:'Оператор подтвердил закрытие выпуска по журналу IZIPAY',
  issuer_check_deferred:'Сверка отложена. Повторный выпуск остановлен',
  issuer_review:'Сверка с эмитентом',issuer_reconciliation_needed:'Ответ о выпуске не подтверждён',
  issuer_reserved:'Начата сверка заказа',issuer_issued:'Карта выпущена',
  aml_queued:'В очереди на проверку AML',aml_pending:'Проверка AMLBot',aml_review:'Нужна проверка AML',aml_clear:'Проверка AML пройдена',
  tatum_sender_hold:'Проверка адреса отправителя в Tatum остановила обработку',
  tatum_sender_flagged:'Tatum обнаружил адрес отправителя в списке риска',
  tatum_sender_unavailable:'Не удалось подтвердить результат проверки адреса отправителя в Tatum',
  approved:'Переплата согласована',waiting_gas:'Ожидание ресурсов',signed:'Перевод подписан',attempt:'Попытка отправки',
  rpc_error:'Ошибка запроса к сети',signature_expired:'Подпись просрочена',collection_review:'Сбор на сверке',
  collected:'Казначейство получило перевод',test_activation:'Тестовая карта активирована'};
const lookupLabels:Record<string,string> = {
  absent:'В списке IZIPAY нет карты с номером этого заказа',unknown:'Не удалось проверить весь список карт',
  issued:'Выпуск подтверждён эмитентом',pending:'Эмитент готовит карту',failed:'Эмитент сообщил об ошибке выпуска',
};
const stageLabels:Record<string,string> = {
  lookup:'Поиск карты',terms:'Проверка условий',issue:'Выпуск',local:'Обработка в Surf',
};
const failureLabels:Record<string,string> = {
  timeout:'истекло время ожидания',network:'нет ответа по сети',http:'ошибка запроса',
  invalid_json:'не удалось прочитать ответ',unverified:'результат не подтверждён',
};
interface Receipt {
  amlProvider?:string; scorechainMinimum?:number;
  amlStatus?:string; amlDetails?:{uid?:string;score?:number;reason?:string;threshold?:number;
    scorechain?:{id?:string;score?:number;reason?:string}};
  owner?:string; mine?:boolean; sweepTxId?:string; openedAt:string;
  history?:{id:number;createdAt:string;eventKind:string;details:{
    issuerLookup?:string;issuerStage?:string;issuerFailure?:string;
    issuerHttpStatus?:number;issuerRequestId?:string;tatumSender?:'not_listed'|'flagged'|'unavailable';actor?:string;reviewer?:string;attemptTx?:string;sweepTxId?:string;treasuryTxId?:string;txId?:string;receivedUnits?:string;creditUnits?:string}}[];
  reference:string; productName:string; customerEmail:string; address:string; txId?:string; treasuryTxId?:string; sweepState?:string; treasuryAddress?:string; receivedUnits?:string;
  creditUnits?:string; reviewedBy?:string; reviewedAt?:string; checkoutKind?:string; paymentReviewReason?:string;
  productSlug?:string; issuerState:string; issuerReviewReason?:string; issuerFeeCents?:number; refundTxId?:string; refundedAt?:string;
  topupReceiptId?:string; topupCreditCents?:number; topupObservedCents?:number;
  paidAt?:string; totalCents:number; paymentState:string; activated:boolean; additionalPaymentReview?:boolean;
}
interface Result {
  screening?: {local:boolean; tatumConfigured:boolean; required:boolean; threshold:number|null;
    scorechain?:{state:'off'|'incomplete'|'required';minimum:number|null};
    lastCompletedAt:string|null; failed:boolean};
  receivedUnits:string; collectedUnits:string; pendingUnits:string; owedUnits:string;
  count:number; paidCount:number; paidCents:number; rows:Receipt[]; refundedUnits:string;
}
const states:Record<string,string> = {allocating:'Подготовка адреса',confirmed:'Оплачен',received:'Получено на адрес заказа',awaiting:'Ожидается перевод',expired:'Срок истёк',review:'На сверке'};
const issueReasons:Record<string,string> = {
  card_type_closed:'IZIPAY закрыл выпуск этого типа карт. Оплата сохранена. Повторный выпуск остановлен.',
  issuer_forbidden:'IZIPAY отклонил запрос. Проверьте ответ в журнале API. Повторный выпуск остановлен.',
  issuer_confirmation_unavailable:'Эмитент не подтвердил выпуск. Сверьте номер заказа с журналом IZIPAY. Не создавайте второй заказ.',
};
const issuerStates:Record<string,string> = {not_requested:'Ожидает подтверждения расчёта',issuing:'Запрос отправляется',
  issuer_pending:'Ожидает эмитента',issuer_review:'Сверка с эмитентом',issuer_failed:'Требуется сверка возврата',issued:'Карта выпущена'};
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
        </p>
        {data.screening.threshold != null && <p>Прежние счета · AMLBot · порог {data.screening.threshold}%</p>}
        {data.screening.scorechain && <p>Scorechain · новые счета IZIPAY · {
          data.screening.scorechain.state === 'off' ? 'отключён, новые счета недоступны' :
          data.screening.scorechain.state === 'incomplete' ? 'настройки неполные, новые счета недоступны' :
          'проверка обязательна, минимум ' + data.screening.scorechain.minimum + ' из 100'}</p>}
        {data.screening.local && <p>Последний завершённый цикл · {data.screening.lastCompletedAt ?
          new Date(data.screening.lastCompletedAt).toLocaleString('ru-RU') : 'ещё не выполнялся после запуска'}</p>}
        {data.screening.failed && <p role="alert">Сбой сверки. Повтор через две минуты.</p>}
      </div>}
      {reconciliation && <h3>Итого по всем заказам</h3>}
      <p>Выручка за выпуск <strong>{usdt(data.paidCents)}</strong> · Оплаченных заказов {data.paidCount}</p>
      <p>Получено по принятым платежам {units(data.receivedUnits)} USDT · В казначействе {units(data.collectedUnits)} USDT
        {' · '}Ожидает сбора {units(data.pendingUnits)} USDT · Долг клиентам {units(data.owedUnits)} USDT
        {' · '}Возвращено {units(data.refundedUnits)} USDT</p>
      {reconciliation && <h3>По фильтру · {data.count}</h3>}
      {data.rows.length ? <div className="sf-scroll"><table><thead><tr>
        {['Заказ','Кошелёк заказа','Оплата','Выпуск'].map(x=><th key={x}>{x}</th>)}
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
                {d.tatumSender==='not_listed' && <><br/>Tatum · адрес отправителя не найден в проверенных списках риска</>}
                {d.tatumSender==='flagged' && <><br/>{labels.tatum_sender_flagged}</>}
                {d.tatumSender==='unavailable' && <><br/>{labels.tatum_sender_unavailable}</>}
                {d.creditUnits && <> · Долг {units(d.creditUnits)} USDT</>}
                {eventKind==='approved' && <> · {d.reviewer}</>}{d.actor && <> · {d.actor}</>}
                {d.issuerLookup && <><br/>{lookupLabels[d.issuerLookup]}</>}
                {d.issuerStage && d.issuerFailure && <><br/>{stageLabels[d.issuerStage]} · {failureLabels[d.issuerFailure]}</>}
                {d.issuerHttpStatus && <> · HTTP {d.issuerHttpStatus}</>}{d.issuerRequestId && <> · IZIPAY №{d.issuerRequestId}</>}
                {tx && <a href={'https://tronscan.org/#/transaction/'+tx} target="_blank" rel="noreferrer"> TX ↗</a>}</p>;
            })}
          </details></td>
        <td><code>{r.address}</code>{r.txId && <div><a href={'https://tronscan.org/#/transaction/'+r.txId}
          target="_blank" rel="noreferrer">Перевод покупателя ↗</a></div>}{r.treasuryTxId && <div><a href={'https://tronscan.org/#/transaction/'+r.treasuryTxId} target="_blank" rel="noreferrer">Поступление в казначейство ↗</a></div>}
        {reconciliation && r.sweepTxId && !r.treasuryTxId && <div><a target="_blank" rel="noreferrer" href={'https://tronscan.org/#/transaction/'+r.sweepTxId}>Проверить отправку ↗</a></div>}
        {r.sweepState==='custody' && <div>USDT поступили на отдельный адрес этого заказа. Перевод в казначейство не подтверждён. Выпуск оплачивается с баланса Surf в IZIPAY.</div>}
        {r.sweepState==='waiting_gas' && <div>Нужны TRX или делегированные ресурсы на адресе заказа</div>}
        {r.amlStatus!=='review' && r.sweepState==='review' && <div>Проверьте перевод в казначейство</div>}</td>
        <td>{states[r.paymentState]} · {usdt(r.totalCents)}{r.receivedUnits && <div>Получено {units(r.receivedUnits)} USDT</div>}
          {r.amlStatus && r.amlStatus!=='required' && <div>
            {r.amlProvider==='manual_business_v1' && r.amlStatus==='pending'
              ? <a href="/admin/surf-risk">Ожидает ручной проверки · Risk &amp; Compliance</a>
              : labels['aml_'+r.amlStatus] || 'Проверка выполняется'}
            {r.scorechainMinimum != null && <div>Scorechain · {
              r.amlDetails?.scorechain?.score != null ? r.amlDetails.scorechain.score + ' из 100' : 'нет оценки'
            } · минимум {r.scorechainMinimum}
              {r.amlDetails?.scorechain?.id && <div><small>ID {r.amlDetails.scorechain.id}</small></div>}
            </div>}
            {r.amlDetails?.score != null && <div>AMLBot · риск {(100*r.amlDetails.score).toFixed(1)}% · порог {r.amlDetails.threshold}%</div>}
            {r.amlDetails?.reason && <div>Причина · {r.amlDetails.reason}</div>}
            {r.amlDetails?.uid && <small>UID {r.amlDetails.uid}</small>}
          </div>}
          {r.creditUnits && <div>Долг клиенту {units(r.creditUnits)} USDT<br/><small>{r.reviewedBy} · {r.reviewedAt}</small></div>}
          {r.paymentReviewReason && <small>{labels[r.paymentReviewReason] || r.paymentReviewReason}</small>}
          {r.additionalPaymentReview && <div>Дополнительное поступление требует сверки</div>}
          {!['paid_izipay','izipay_topup'].includes(r.checkoutKind ?? '') && r.paymentState==='review' && !r.sweepState && !r.creditUnits && r.txId && r.receivedUnits &&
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
        <td>{r.refundedAt ? 'Возврат подтверждён' : r.checkoutKind==='izipay_topup' ? (r.issuerState==='funded' ? 'Пополнение зачислено' : 'Пополнение · '+issuerStates[r.issuerState]) : r.checkoutKind==='paid_izipay' ? (r.sweepState==='custody' && r.issuerState==='not_requested' ? 'В очереди на выпуск' : issuerStates[r.issuerState]) : r.activated ? 'Демо-карта из истории' : '—'}
          {r.issuerFeeCents != null && <div>Эмитент · ${(r.issuerFeeCents/100).toFixed(2)}</div>}
          {r.issuerReviewReason && !r.refundedAt && <small>{issueReasons[r.issuerReviewReason] || r.issuerReviewReason}</small>}
          {r.mine && r.checkoutKind==='paid_izipay' && r.productSlug==='apple-google-pay' && r.sweepState==='custody' &&
            r.issuerState==='issuer_review' && r.issuerReviewReason==='issuer_confirmation_unavailable' &&
            !r.refundedAt && r.issuerFeeCents == null && r.history?.filter(e=>e.eventKind==='issuer_request').length===3 &&
            <form onSubmit={event=>{
              event.preventDefault();
              const requestId = String(new FormData(event.currentTarget).get('requestId') ?? '').trim();
              run(async()=>{ await post('/surf-finance/live-sales/'+r.reference+'/issuer-closure',{requestId,attested:true}); });
            }}>
              <label>Номер запроса IZIPAY<input name="requestId" required maxLength={16} pattern="[1-9][0-9]{0,15}" /></label>
              <label><input type="checkbox" required /> В журнале совпадает client_card_ref и указан отказ 403
                «This card type is closed for new cards» для mastercard_applepay.</label>
              <button type="submit" disabled={busy}>Проверить список карт и записать отказ</button>
            </form>}
          {r.topupReceiptId && <div>IZIPAY · {r.topupReceiptId}</div>}
          {r.topupCreditCents != null && <small>К зачислению ${(r.topupCreditCents/100).toFixed(2)}
            {r.topupObservedCents != null && ` · По данным IZIPAY $${(r.topupObservedCents/100).toFixed(2)}`}</small>}
          {r.checkoutKind==='izipay_topup' && ['topup_receipt_required','topup_amount_or_status','topup_receipt_unverified'].includes(r.issuerReviewReason ?? '') && r.mine && <form onSubmit={event=>{
            event.preventDefault();
            const receiptId = String(new FormData(event.currentTarget).get('receiptId') ?? '').trim();
            run(async()=>{ await post('/surf-finance/live-sales/'+r.reference+'/topup-proof',{receiptId}); });
          }}>
            <label>ID подтверждения IZIPAY<input name="receiptId" required maxLength={96} pattern="[A-Za-z0-9_\-]+" defaultValue={r.topupReceiptId} /></label>
            <button type="submit" disabled={busy}>Сверить пополнение</button>
          </form>}
          {r.refundTxId && <div><a href={'https://tronscan.org/#/transaction/'+r.refundTxId} target="_blank" rel="noreferrer">Перевод возврата ↗</a></div>}
          {r.issuerState==='issuer_failed' && r.sweepState==='custody' && <div>Для возврата сначала сверьте поступление в казначейство.</div>}
          {r.issuerState==='issuer_failed' && r.sweepState==='confirmed' && !r.refundedAt && r.mine && <form onSubmit={event=>{
            event.preventDefault();
            const proof = new FormData(event.currentTarget);
            run(async()=>{ await post('/surf-finance/live-sales/'+r.reference+'/refund-proof', {
              txId:String(proof.get('txId') ?? '').trim().toLowerCase(), recipient:String(proof.get('recipient') ?? '').trim(),
            }); });
          }}>
            <label>TXID выполненного возврата<input name="txId" required pattern="[0-9A-Fa-f]{64}" /></label>
            <label>Адрес отправителя исходной оплаты<input name="recipient" required pattern="T[1-9A-HJ-NP-Za-km-z]{33}" /></label>
            <button type="submit" disabled={busy}>Сверить возврат</button>
          </form>}
        </td></tr>)}</tbody></table></div> : <p>{reconciliation?'По фильтру нет заказов.':'Счетов на оплату пока нет.'}</p>}
      {data.count>20 && <div className="sf-pager"><button disabled={page===1} onClick={()=>setPage(p=>p-1)}>←</button>
        <span>{page} / {Math.ceil(data.count/20)}</span><button disabled={page*20>=data.count} onClick={()=>setPage(p=>p+1)}>→</button></div>}
    </>}
    {!data && !error && <p role="status">Загружаем поступления…</p>}
  </section>;
}
