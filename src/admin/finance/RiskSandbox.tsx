import { useState } from 'react';
import { useAuth, useFetchClient } from '@strapi/strapi/admin';
import { SurfPage } from '../theme';
import { BusinessReview } from './BusinessReview';
import './finance.css';

type Report = {
  sandbox:boolean; source:'rpc'|'replay'; sender:string; signal:string; reason:string;
  amlStatus:string; paymentState:string; sweepState:string; passed:boolean;
  amlClearance:boolean; tatumConfirmed:boolean; amlBotScore:number;
};

const coverageLabels = {
  missing_key:'Ключ Scorechain не задан.',
  denied:'Scorechain отклонил запрос. Проверьте доступ ключа.',
  unavailable:'Не удалось подтвердить поддержку TRON.',
  minimal:'TRON · MINIMAL. Анализ источника средств недоступен.',
  full:'TRON · FULL. Scorechain подтвердил поддержку сети.',
};
type Coverage = { coverage:keyof typeof coverageLabels; policy:{state:'off'|'incomplete'|'required';minimum:number|null} };

function ScorechainStatus() {
  const {post} = useFetchClient();
  const [busy,setBusy] = useState(false);
  const [result,setResult] = useState<Coverage>();
  const [failed,setFailed] = useState(false);
  async function check() {
    if (busy) return;
    setBusy(true); setFailed(false); setResult(undefined);
    try {
      const {data} = await post<Coverage>('/surf-finance/scorechain-coverage',{});
      if (!data?.policy || !Object.hasOwn(coverageLabels,data.coverage)) throw Error();
      setResult(data);
    } catch { setFailed(true); } finally { setBusy(false); }
  }
  return <section style={{background:'var(--panel)',padding:24,borderRadius:14,maxWidth:760,display:'grid',gap:14,marginBottom:20}}>
    <h2>Scorechain · TRON mainnet</h2>
    <p>Запрос списка сетей через рабочий API. Данные клиентов не передаются. Операции с деньгами не выполняются.</p>
    <button type="button" disabled={busy} onClick={check} style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
      {busy ? 'Запрос…' : 'Проверить подключение'}
    </button>
    <div role="status">
      {failed && 'Не удалось получить статус подключения.'}
      {result && <>
        <strong>{coverageLabels[result.coverage]}</strong>
        <p>Счета с проверкой Scorechain · {result.policy.state==='off' ? 'Scorechain отключён, счета недоступны' :
          result.policy.state==='required' ? 'обязательная проверка, минимум ' + result.policy.minimum + ' из 100' :
          'настройки неполные, счета недоступны'}</p>
        <small>Поддержка сети не подтверждает доступ к платному анализу транзакций или одобрение AML.</small>
      </>}
    </div>
  </section>;
}

export default function RiskSandbox() {
  const {post} = useFetchClient();
  const [busy,setBusy] = useState(false);
  const [report,set] = useState<Report>();
  const [error,fail] = useState(false);
  async function run() {
    if (busy) return;
    setBusy(true); set(undefined); fail(false);
    try {
      const {data} = await post<Report>('/surf-finance/risk-sandbox',{});
      if (!data?.sandbox || data.amlClearance !== false || data.amlStatus !== 'review'
        || data.sweepState !== 'review' || data.paymentState !== 'review') throw Error();
      set(data);
    } catch { fail(true); } finally { setBusy(false); }
  }
  const user = useAuth('SurfRisk', state => state.user);
  const loading = useAuth('SurfRisk', state => state.isLoading);
  const logout = useAuth('SurfRisk', state => state.logout);
  const [leaving,setLeaving] = useState(false);
  const [logoutFailed,setLogoutFailed] = useState(false);
  if (loading) return <SurfPage className="sf-page"><p role="status">Проверяем профиль Strapi…</p></SurfPage>;
  const identity = user && <p style={{overflowWrap:'anywhere'}}>
    Strapi · {user.email} · {user.roles?.map(role=>role.name || role.code).join(', ') || 'Роль не назначена'}
  </p>;
  if (!user?.roles?.some(r => r.code === 'strapi-super-admin')) {
    return <SurfPage className="sf-page">
      <h1>Risk &amp; Compliance</h1>
      <section style={{background:'var(--panel)',padding:24,borderRadius:14,maxWidth:760,display:'grid',gap:14}}>
        {identity}
        <p role="alert">{user ? 'У этого профиля нет роли Super Admin. Войдите в Strapi под назначенным администратором Business.' :
          'Не удалось загрузить профиль Strapi. Обновите страницу или войдите заново.'}</p>
        <div style={{display:'flex',gap:12,flexWrap:'wrap'}}>
          <button type="button" disabled={leaving} onClick={async()=>{
            setLeaving(true); setLogoutFailed(false);
            try { await logout(); } catch { setLogoutFailed(true); } finally { setLeaving(false); }
          }} style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
            {leaving ? 'Выходим…' : 'Сменить аккаунт Strapi'}
          </button>
          <button type="button" disabled={leaving} onClick={()=>window.location.reload()}>Обновить профиль</button>
        </div>
        {logoutFailed && <p role="alert">Не удалось выйти. Откройте меню профиля и выберите Log out.</p>}
      </section>
    </SurfPage>;
  }
  return <SurfPage className="sf-page">
    <h1>Risk &amp; Compliance</h1>
    {identity}
    <BusinessReview key={user.id} />
    <ScorechainStatus />
    <section style={{background:'var(--panel)',padding:24,borderRadius:14,maxWidth:760,display:'grid',gap:18,lineHeight:1.5,overflowWrap:'anywhere'}}>
      <h2>Sandbox · USDT TRC-20 · $5</h2>
      <p>Проверяем только фиксированный адрес OFAC. Tatum и AMLBot имитируются.
        При подключённом RPC выполняется один запрос Scorechain, иначе используется запись ответа.</p>
      <button type="button" disabled={busy} onClick={run} style={{padding:12,borderRadius:8,background:'var(--primary)',color:'white',cursor:'pointer'}}>
        {busy ? 'Проверка…' : 'Проверить AML Hold'}
      </button>
      <div role="status">
        {error && 'Нет результата. Проверьте доступ к тестовому маршруту.'}
        {report && <>
          <strong>{report.source === 'rpc' ? 'Scorechain · RPC' : 'Запись ответа · 19.12.2026'} · {report.signal}</strong>
          <p><a style={{color:'var(--link)'}} href="https://ofac.treasury.gov/recent-actions/20260130">{report.sender}</a></p>
          <p>Tatum · {report.tatumConfirmed ? 'confirmed' : 'pending'} (mock) · AMLBot · {report.amlBotScore}% (mock)</p>
          <p style={{color:'var(--bad)'}}>AML Hold · {report.reason}</p>
          <p>{report.passed ? 'Совпадение подтверждено в сценарии' : 'Контроль не пройден'} · Зачисление и сбор в Treasury заблокированы в симуляции.</p>
        </>}
      </div>
    </section>
  </SurfPage>;
}
