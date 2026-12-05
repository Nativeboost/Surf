import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import { ArrowDown, Briefcase, ChartBubble, List } from '@strapi/icons';
import { FinanceCharts, type ChartData } from './FinanceCharts';
import { IssuerConsole } from './IssuerConsole';
import { Custody } from './Custody';
import './finance.css';

const sections = {
  deposits: 'Crypto Inflows',
  conversions: 'Conversion (USDT/USD)',
  wallets: 'Treasury Wallets',
  transactions: 'Card Transactions',
  reconciliation: 'Reconciliation',
};
type Section = keyof typeof sections;
const collections = {
  'treasury-wallet': 'Treasury Wallets',
  'payment-address': 'Deposit Addresses',
  'crypto-payment': 'Deposits',
  conversion: 'Conversions',
  'card-funding': 'Card Funding',
  'card-transaction': 'Card Transactions',
};
const cm = (name: string) => '/content-manager/collection-types/api::' + name + '.' + name;
type Metrics = {
  inflow: string;
  converted: string;
  funded: string;
  fees: string;
  total: number;
  confirmed: number;
  assigned: number;
  exchanged: number;
  credited: number;
  unvalued: number;
};
type Report = ChartData & {
  columns: string[];
  rows: string[][];
  matches: number;
  statuses: string[];
  pageSize: number;
  wallets: string[][];
  metrics: Metrics;
  changes: (number | null)[];
  poolIds: Record<string, string>;
  asOf: string;
};
const icons = [ArrowDown, ChartBubble, Briefcase, List, ChartBubble];
const statusText: Record<string, string> = {
  confirmed: 'Подтверждено',
  confirming: 'Подтверждается',
  detected: 'Обнаружено',
  review: 'На проверке',
  rejected: 'Отклонено',
  pending: 'Ожидает',
  matched: 'Сверено',
  unvalued: 'Нет оценки',
  settled: 'Исполнено',
  failed: 'Ошибка',
  declined: 'Отклонено',
  paused: 'Приостановлен',
  active: 'Активен',
};
function Table({
  heads,
  rows,
  rotate,
}: {
  heads: string[];
  rows: string[][];
  rotate?: (pool: string, enabled: boolean) => void;
}) {
  return (
    <div className="sf-scroll">
      <table>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((v, j) => (
                <td key={j}>
                  {heads[j] === 'Ротация' && rotate ? (
                    <button
                      role="switch"
                      aria-label={'Ротация ' + row[0]}
                      aria-checked={v === 'Вкл'}
                      onClick={() => rotate(row[0], v !== 'Вкл')}
                    >
                      {v}
                    </button>
                  ) : ['Статус', 'Результат'].includes(heads[j]) ? (
                    <span className={'sf-tag s-' + v}>{statusText[v] ?? v}</span>
                  ) : (
                    v
                  )}
                </td>
              ))}
            </tr>
          ))}
          {!rows.length && (
            <tr>
              <td colSpan={heads.length} className="sf-empty">
                Нет записей по выбранным условиям.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
function dollars(value: string) {
  const [whole, cents] = value.split('.');
  return '$' + new Intl.NumberFormat('en-US').format(BigInt(whole)) + '.' + cents;
}
export default function FinancePage() {
  const { get, put } = useFetchClient();
  const [section, setSection] = useState<Section>('deposits'),
    [source, setSource] = useState('ledger');
  const [days, setDays] = useState('30'),
    [search, setSearch] = useState(''),
    [status, setStatus] = useState('');
  const [page, setPage] = useState(1),
    [revision, refresh] = useState(0),
    [data, setData] = useState<Report>();
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const params = new URLSearchParams({
    section,
    source,
    days,
    search,
    status,
    page: String(page),
  }).toString();
  const url = '/surf-finance/report?' + params;
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setError('');
    const timer = window.setTimeout(() => {
      get<Report>(url, { signal: controller.signal })
        .then((r) => {
          if (!controller.signal.aborted) setData(r.data);
        })
        .catch(() => {
          if (!controller.signal.aborted)
            setError('Не удалось загрузить отчёт. Проверьте доступ и обновите страницу.');
        });
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [get, url, revision]);
  function tab(s: Section) {
    setSection(s);
    setSearch('');
    setStatus('');
    setPage(1);
  }
  async function rotate(pool: string, enabled: boolean) {
    if (busy || !data || source !== 'ledger') return;
    setBusy(true);
    try {
      await put('/surf-finance/pools/' + data.poolIds[pool] + '/rotation', { enabled });
      refresh((n) => n + 1);
    } catch {
      setError('Не удалось сохранить настройку ротации.');
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    setError('');
    try {
      const { data: blob } = await get<Blob>(url + '&format=csv', { responseType: 'blob' });
      const link = document.createElement('a'),
        file = URL.createObjectURL(blob);
      link.href = file;
      link.download = 'surf-' + source + '-' + section + '.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(file), 1000);
    } catch {
      setError('Не удалось скачать CSV. Повторите экспорт.');
    } finally {
      setBusy(false);
    }
  }
  const m = data?.metrics;
  const kpis = m
    ? [
        dollars(m.inflow),
        dollars(m.converted),
        dollars(m.funded),
        dollars(m.fees),
        m.total ? ((100 * m.confirmed) / m.total).toFixed(1) + '%' : '—',
      ]
    : [];
  return (
    <main className="sf-page">
      <div className="sf-crumb">
        Surf Card <span>/</span> Finance
      </div>
      <header>
        <div>
          <h1>Finance · {sections[section]}</h1>
          <p>Поступления из блокчейнов, конвертация и зачисление на карты</p>
        </div>
        <div className="sf-tools">
          <select
            aria-label="Источник данных"
            value={source}
            onChange={(e) => {
              setSource(e.target.value);
              setPage(1);
              setStatus('');
            }}
          >
            <option value="ledger">Данные Strapi</option>
            <option value="demo">Демо-сценарий</option>
          </select>
          <select
            aria-label="Период"
            value={days}
            onChange={(e) => {
              setDays(e.target.value);
              setPage(1);
            }}
          >
            {[7, 30, 90].map((n) => (
              <option key={n} value={n}>
                Последние {n} дней
              </option>
            ))}
          </select>
          <button aria-label="Обновить" onClick={() => refresh((x) => x + 1)}>
            ↻
          </button>
          <button className="sf-primary" disabled={!data || busy} onClick={download}>
            Экспорт CSV
          </button>
        </div>
      </header>
      <nav aria-label="Finance">
        {(Object.keys(sections) as Section[]).map((s, i) => {
          const I = icons[i];
          return (
            <button key={s} aria-current={section === s ? 'page' : undefined} onClick={() => tab(s)}>
              <I aria-hidden />
              {sections[s]}
            </button>
          );
        })}
      </nav>
      {source === 'demo' && (
        <p className="sf-notice">Демо-сценарий · Все адреса, операции и суммы в этом режиме тестовые.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <section className="sf-metrics">
        {[
          'Подтверждённые поступления',
          'Конвертировано в USD',
          'Зачислено на карты',
          'Комиссии (FX + сеть)',
          'Подтверждено депозитов',
        ].map((label, i) => {
          const I = icons[i];
          return (
            <article key={label}>
              <I />
              <div>
                <small>{label}</small>
                <strong>{kpis[i] ?? '…'}</strong>
                {data && (
                  <small>
                    {i === 4
                      ? data.metrics.total + ' депозитов'
                      : data.changes[i] == null
                        ? 'Нет базы сравнения'
                        : (data.changes[i]! > 0 ? '+' : '') + data.changes[i] + '% за период'}
                  </small>
                )}
              </div>
            </article>
          );
        })}
      </section>
      {m && m.unvalued > 0 && (
        <p className="sf-notice">
          Подтверждённых поступлений без оценки USD: {m.unvalued}. Их стоимость исключена из суммы
          поступлений.
        </p>
      )}
      {data && section === 'deposits' && <FinanceCharts data={data} />}
      <div className="sf-layout">
        <aside className="sf-card">
          <h2>Поток данных</h2>
          <ol className="sf-flow">
            {[
              'Блокчейны',
              'Tatum · источник событий',
              'Surf Finance Service',
              'Strapi · журнал и сверка',
            ].map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          <p>Схема интеграции. Статус подключения Tatum доступен в виджете Ethereum Mainnet.</p>
        </aside>
        <div className="sf-center">
          {section === 'wallets' && source === 'ledger' && <Custody revision={revision} onImport={() => refresh((n) => n + 1)} />}
          {section === 'deposits' && (
            <section className="sf-card">
              <div className="sf-heading">
                <h2>Пулы приёма</h2>
                <button onClick={() => tab('wallets')}>Все пулы →</button>
              </div>
              <Table
                rotate={source === 'ledger' ? rotate : undefined}
                heads={['Пул', 'Актив', 'Сеть', 'Статус', 'Ротация', 'USD']}
                rows={(data?.wallets ?? []).map((r) => [r[0], r[1], r[2], r[4], r[5], r[6]])}
              />
            </section>
          )}
          <section className="sf-card">
            <div className="sf-heading">
              <h2>{section === 'deposits' ? 'Поступления (депозиты)' : sections[section]}</h2>
              {section === 'wallets' && source === 'ledger' && (
                <Link to={cm('treasury-wallet') + '/create'}>+ Добавить пул</Link>
              )}
            </div>
            <div className="sf-filters">
              <input
                aria-label="Поиск"
                placeholder="Поиск по журналу…"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
              <select
                aria-label="Статус"
                value={status}
                onChange={(e) => {
                  setStatus(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">Все статусы</option>
                {Array.from(new Set([...(data?.statuses ?? []), ...(status ? [status] : [])])).map(
                  (s) => (
                    <option key={s} value={s}>
                      {statusText[s] ?? s}
                    </option>
                  )
                )}
              </select>
            </div>
            {data ? (
              <>
                <Table
                  heads={data.columns}
                  rows={data.rows}
                  rotate={section === 'wallets' && source === 'ledger' ? rotate : undefined}
                />
                <div className="sf-pager">
                  <small>Найдено: {data.matches}</small>
                  <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                    ←
                  </button>
                  <small>
                    {page} / {Math.max(1, Math.ceil(data.matches / data.pageSize))}
                  </small>
                  <button
                    disabled={page * data.pageSize >= data.matches}
                    onClick={() => setPage(page + 1)}
                  >
                    →
                  </button>
                </div>
              </>
            ) : (
              <p aria-live="polite">{error ? 'Отчёт недоступен' : 'Загрузка…'}</p>
            )}
          </section>
        </div>
        <aside className="sf-card">
          <h2>Воронка поступлений</h2>
          <p>По дате регистрации депозита в Strapi за выбранный период.</p>
          <dl>
            {[
              ['Адресов с поступлениями', m?.assigned],
              ['Обнаружено депозитов', m?.total],
              ['Подтверждено', m?.confirmed],
              ['Есть конвертация', m?.exchanged],
              ['Есть зачисление', m?.credited],
            ].map(([label, count]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{count ?? '…'}</dd>
              </div>
            ))}
          </dl>
          <h2>Ротация адресов</h2>
          <p>
            Настройка хранится отдельно для каждого пула. Рабочие адреса управляются в Deposit Addresses.
          </p>
          <Link to={cm('payment-address')}>Открыть адреса →</Link>
        </aside>
      </div>
      <IssuerConsole demo={source==='demo'} revision={revision} />
      <section className="sf-card sf-model">
        <h2>Сущности в Content Manager</h2>
        <div>
          {Object.entries(collections).map(([key, label]) => (
            <Link key={key} to={cm(key)}>
              {label} ↗
            </Link>
          ))}
        </div>
        <ol className="sf-relations" aria-label="Связи финансовых записей">
          {[
            ['card-order','Card Order'],['crypto-payment','Deposit'],['conversion','Conversion'],
            ['card-funding','Card Funding'],['card-transaction','Card Transaction'],
          ].map(([key,label])=><li key={key}><Link to={cm(key)}>{label}</Link></li>)}
        </ol>
      </section>
    </main>
  );
}
