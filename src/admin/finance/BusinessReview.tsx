import {useEffect,useState} from 'react';
import {useFetchClient} from '@strapi/strapi/admin';

const labels = {
  unassigned:'Ответственный за проверку и регламент ещё не назначены.',
  wallet_unavailable:'Сервер не подтвердил кошелёк для приёма USDT.',
  payer:'Проверьте личность плательщика, санкционные риски и происхождение средств.',
  payer_verified:'Заключение по плательщику принято. Счёт создаёт покупатель при доступной оплате.',
  awaiting_transfer:'Ожидаем подтверждение перевода в TRON.',
  transfer:'Проверьте отправителя, его связь с плательщиком, происхождение средств и риск перевода.',
  transfer_verified:'Заключение по переводу принято. Статус выпуска смотрите в Live Sales.',
  hold:'Проверка остановлена. Передайте дело ответственному за AML.',
};
type Review = {request?:{reference:string;requestedAt:string}; state:keyof typeof labels; scope?:string; subject?:string; facts?:Record<string,unknown>};
const path = '/surf-finance/business-review';

export function BusinessReview() {
  const {get,post} = useFetchClient();
  const [data,set] = useState<Review>();
  const [busy,wait] = useState(false);
  const [error,fail] = useState(false);
  async function read(file?:File) {
    if (busy) return;
    wait(true); fail(false);
    try {
      if (file) {
        if (!data?.scope || file.size>4096) throw Error();
        const report = JSON.parse(await file.text());
        if (report.scope!==data.scope) throw Error();
        if (!['pass','hold'].includes(report.decision) ||
            !['payer','transfer'].includes(data.state)) throw Error();
        const action = report.decision === 'hold' ? 'Приостановить проверку' :
          data.state === 'payer' ? 'Разрешить создание счёта' : 'Разрешить обработку перевода и выпуск карты';
        if (!window.confirm(action + ' для ' + data.subject + ' · Business · 5 USDT?')) return;
        await post(path,report);
      }
      const response = await get<Review>(path);
      if (!Object.hasOwn(labels,response.data.state)) throw Error();
      set(response.data);
    } catch {set(undefined);fail(true);} finally {wait(false);}
  }
  useEffect(()=>{void read();},[]);
  return <section style={{background:'var(--panel)',padding:24,borderRadius:14,maxWidth:760,
    display:'grid',gap:14,marginBottom:20,overflowWrap:'anywhere'}}>
    <h2>Business · 5 USDT · Ручная проверка</h2>
    <p>Один выпуск на основной сети TRON. Пополнения проверяются отдельно.</p>
    {data?.request && <strong>Заявка {data.request.reference} · {new Date(data.request.requestedAt).toLocaleString('ru-RU')}</strong>}
    <button type="button"  disabled={busy} onClick={()=>read()}
      style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
      {busy ? 'Проверяем…' : 'Проверить статус'}
    </button>
    <div role="status">{error ? 'Не удалось подтвердить статус. Проверьте права и обновите данные.' :
      data && labels[data.state]}</div>
    {data?.facts && data.scope && <>
      <strong>{data.subject}</strong>
      <details><summary>Данные для сверки</summary>
        <pre style={{whiteSpace:'pre-wrap'}}>{JSON.stringify({facts:data.facts,scope:data.scope},null,2)}</pre>
      </details>
      <label>Подписанное заключение AML (.json)
        <input style={{display:'block',marginTop:8}} type="file" disabled={busy} accept=".json,application/json"
          onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void read(file);}}/>
      </label>
      <small>Загружайте только заключение по этому этапу. Документы клиента хранятся отдельно.</small>
    </>}
  </section>;
}
