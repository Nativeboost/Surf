import { useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { SurfPage } from '../theme';
import './finance.css';

type Report = {
  sandbox:boolean; source:'rpc'|'replay'; sender:string; signal:string; reason:string;
  amlStatus:string; paymentState:string; sweepState:string; passed:boolean;
  amlClearance:boolean; tatumConfirmed:boolean; amlBotScore:number;
};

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
  return <SurfPage className="sf-page">
    <h1>Risk &amp; Compliance</h1>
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
