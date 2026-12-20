import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import { ArrowClockwise, CheckCircle, Play } from '@strapi/icons';
import { SurfPage } from '../theme';
import type { GatewayBalance } from '../../finance/issuers/contract';
import type {
  webhookOverview,
  simulateWebhook,
  readJournal,
} from '../../finance/issuers/webhooks';
import { journalStates as states, journalStatuses } from '../../finance/issuers/journal-status';
import './issuers.css';
import './webhooks.css';

type Overview = Awaited<ReturnType<typeof webhookOverview>>;
type Journal = Awaited<ReturnType<typeof readJournal>>;
type Entry = Journal['rows'][number];
const emptyFilters = { search: '', event: '', customer: '', status: '', from: '', to: '' };
type Filters = typeof emptyFilters;
type Navigation = { page: number; cursors: (string | undefined)[] };
const firstPage = (): Navigation => ({ page: 1, cursors: [undefined] });
function money(value: string | null, code: string | null) {
  if (value === null || !code) return '—';
  const [whole, fraction = ''] = value.split('.');
  return (
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ') +
    ',' +
    fraction.padEnd(2, '0') +
    ' ' +
    code
  );
}
function JournalRow({ row }: { row: Entry }) {
  const key = row.type === 'card.transaction' ? row.status : row.type;
  const [tone, label] = (key && states[key]) || ['neutral', 'Нет статуса'];
  return (
    <div className="wh-event">
      <div>
        <strong>{row.type}</strong>
        <time dateTime={row.receivedAt}>
          {time.format(new Date(row.receivedAt))}
        </time>
      </div>
      <div>
        <strong>{row.customer ?? '—'}</strong>
        <small>{row.last4 ? '•••• ' + row.last4 : '—'}</small>
      </div>
      <div>{row.issuer}</div>
      <div className="wh-money">
        <strong>{money(row.amount, row.currency)}</strong>
        <small>Комиссия {money(row.fee, row.feeCurrency)}</small>
      </div>
      <div>
        <span className={'wh-state wh-' + tone}>{label}</span>
      </div>
      <code>{row.id}</code>
    </div>
  );
}
type Simulation = Awaited<ReturnType<typeof simulateWebhook>>;
const api = '/surf-finance/issuer-webhooks';
const channels = {
  gateway: 'Платёжный шлюз',
  sandbox: 'Карты · Sandbox',
  local: 'Локальный тест',
};
const usd = new Intl.NumberFormat('en-US', {
  currency: 'USD',
  style: 'currency',
});
const time = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZone: 'UTC',
});

function Balance({ value }: { value: GatewayBalance }) {
  return (
    <dl>
      <div>
        <dt>Баланс</dt>
        <dd>{usd.format(value.balanceCents / 100)}</dd>
      </div>
      <div>
        <dt>Ставка</dt>
        <dd>{value.feePercent}%</dd>
      </div>
      <div>
        <dt>Получено</dt>
        <dd>{usd.format(value.receivedCents / 100)}</dd>
      </div>
      <div>
        <dt>Комиссии</dt>
        <dd>{usd.format(value.feesCents / 100)}</dd>
      </div>
      <div>
        <dt>Выплачено</dt>
        <dd>{usd.format(value.paidOutCents / 100)}</dd>
      </div>
    </dl>
  );
}

export default function WebhooksPage() {
  const { get, post } = useFetchClient();
  const [info, setInfo] = useState<Overview>();
  const [tab, select] = useState<keyof typeof channels>('gateway');
  const [test, setTest] = useState<Simulation>();
  const [event, setEvent] = useState('payment.confirmed');
  const [balance, setBalance] = useState<GatewayBalance>();
  const [error, fail] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, refresh] = useState(0);
  const [journalVersion, invalidateJournal] = useState(0);
  const [draft, setDraft] = useState<Filters>(emptyFilters);
  const [filters, setFilters] = useState<Filters>(emptyFilters);
  const [navigation, setNavigation] = useState<Navigation>(firstPage);
  const { page, cursors } = navigation;
  const cursor = cursors[page - 1];
  const [pageSize, setPageSize] = useState(20);
  const [journal, setJournal] = useState<{ key: string; data?: Journal; error?: string }>();
  const query = new URLSearchParams({ channel: tab, page: String(page), pageSize: String(pageSize) });
  if (cursor) query.set('cursor', cursor);
  for (const [key, value] of Object.entries(filters)) if (value.trim()) query.set(key, value.trim());
  const journalUrl = api + '/journal?' + query.toString();
  const journalKey = journalUrl + ':' + journalVersion;
  const current = journal?.key === journalKey ? journal : undefined;
  const journalBusy = !current;
  const pageData = current?.data;
  const eventOptions = tab === 'sandbox' ? info?.sandbox.events : info?.gateway.events;

  function restartJournal() {
    setNavigation(firstPage());
    invalidateJournal((v) => v + 1);
  }

  function refreshAll() {
    restartJournal();
    refresh((v) => v + 1);
  }

  function changeTab(next: keyof typeof channels) {
    select(next);
    restartJournal();
    setDraft(emptyFilters);
    setFilters(emptyFilters);
  }

  function previousPage() {
    setNavigation((current) => current.page === page && page > 1
      ? { ...current, page: page - 1 } : current);
  }

  function nextPage() {
    const pagination = pageData?.pagination;
    if (!pagination?.nextCursor) return;
    const nextCursor = pagination.nextCursor;
    setNavigation((current) => {
      if (current.page !== page || current.cursors[page - 1] !== cursor) return current;
      // Save the returned first-page cursor too, so going back does not start
      // a new snapshot. Replace forward history if the boundary has changed.
      return { page: page + 1, cursors: [...current.cursors.slice(0, page - 1), pagination.cursor, nextCursor] };
    });
  }

  useEffect(() => {
    if (!info) return;
    const abort = new AbortController();
    get<Journal>(journalUrl, { signal: abort.signal })
      .then(({ data }) => {
        if (abort.signal.aborted) return;
        if (data.channel !== tab || data.pagination.page !== page || data.pagination.pageSize !== pageSize ||
            (cursor && data.pagination.cursor !== cursor))
          throw new Error('Unexpected journal page');
        setJournal({ key: journalKey, data });
      })
      .catch(() => {
        if (!abort.signal.aborted) setJournal({ key: journalKey, error: 'Не удалось загрузить журнал. Проверьте фильтры и повторите запрос.' });
      });
    return () => abort.abort();
  }, [get, !!info, journalUrl, journalKey, page, pageSize, cursor, tab]);

  useEffect(() => {
    const abort = new AbortController();
    fail('');
    setBusy(true);
    get<Overview>(api, { signal: abort.signal })
      .then(({ data }) => {
        if (!abort.signal.aborted) setInfo(data);
      })
      .catch((err) => {
        if (!abort.signal.aborted)
          fail(
            err?.status === 403
              ? 'Доступ только для суперадминистраторов.'
              : 'Не удалось загрузить журнал.',
          );
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false);
      });
    return () => abort.abort();
  }, [get, version]);

  async function simulate() {
    setBusy(true);
    setTest(undefined);
    fail('');
    try {
      const { data } = await post<Simulation & { overview: Overview }>(
        api + '/simulate',
        { type: event },
      );
      setTest(data);
      setInfo(data.overview);
      changeTab('local');
      refresh((v) => v + 1);
    } catch {
      fail('Не удалось проверить тестовую доставку.');
    } finally {
      setBusy(false);
    }
  }
  async function readBalance() {
    if (!info?.canReadBalance) return;
    setBusy(true);
    setBalance(undefined);
    fail('');
    try {
      const result = await get<{ data: GatewayBalance }>(
        '/surf-finance/v1/issuers/izipay/gatewayBalance',
      );
      setBalance(result.data.data);
    } catch {
      fail('Баланс шлюза недоступен.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <SurfPage className="im-page wh-page">
      <div className="im-content">
        <header className="im-row">
          <div>
            <Link to="/surf-issuers">Эмитенты</Link>
            <h1>Вебхуки эмитента</h1>
            <p>
              Входящие уведомления IZIPAY. Приём событий не меняет баланс и не
              запускает выплаты.
            </p>
          </div>
          <button disabled={busy} onClick={refreshAll} title="Загрузить новые события и вернуться на первую страницу">
            <ArrowClockwise /> Обновить журнал
          </button>
        </header>
        {error && <p role="alert">{error}</p>}
        {!info && busy && <p>Загрузка журнала…</p>}
        {info && (
          <>
            <div className="wh-channels">
              {(['gateway', 'sandbox'] as const).map((key) => (
                <section className="im-panel" key={key}>
                  <div className="im-row">
                    <h2>{channels[key]}</h2>
                    <span className={info[key].enabled ? 'im-mode' : 'wh-off'}>
                      {info[key].enabled ? 'Приём включён' : 'Приём выключен'}
                    </span>
                  </div>
                  <code>POST /api/issuer-webhooks/izipay/{key}</code>
                  <div className="im-tools">
                    {info[key].events.map((e) => (
                      <span className="im-tag" key={e}>
                        {e}
                      </span>
                    ))}
                  </div>
                  {key === 'gateway' ? (
                    <p>
                      Шлюз доступен только в боевой среде. Настройка на этой
                      странице не создаёт подписку у эмитента.
                    </p>
                  ) : (
                    <p>
                      Только события с тестовой меткой. Коды подтверждения не
                      сохраняются.
                    </p>
                  )}
                </section>
              ))}
            </div>
            <section className="im-panel">
              <h2>Проверка доставки</h2>
              <p>
                Strapi подпишет пример временным ключом и обработает его дважды
                без обращения к IZIPAY.
              </p>
              <div className="im-tools wh-test">
                <select
                  aria-label="Тестовое событие"
                  value={event}
                  disabled={busy}
                  onChange={(e) => {
                    setEvent(e.target.value);
                    setTest(undefined);
                  }}
                >
                  {info.gateway.events.map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
                <button
                  className="im-primary"
                  disabled={busy}
                  onClick={simulate}
                >
                  <Play />
                  Проверить локально
                </button>
              </div>
              {test && (
                <p role="status">
                  <CheckCircle />
                  Подпись верна. Две доставки, одна запись в тестовом журнале.
                </p>
              )}
            </section>
            <section className="im-panel">
              <div className="im-row">
                <h2>Баланс шлюза</h2>
                {info.canReadBalance ? (
                  <button disabled={busy} onClick={readBalance}>
                    Запросить у IZIPAY
                  </button>
                ) : (
                  <span className="wh-off">Запросы выключены</span>
                )}
              </div>
              <p>
                GET /gateway/balance возвращает баланс после комиссий. Он
                учитывается отдельно от средств на картах.
              </p>
              {balance ? (
                <Balance value={balance} />
              ) : (
                test && (
                  <div className="wh-sample">
                    <strong>Пример из документации · тестовые данные</strong>
                    <Balance value={test.example} />
                  </div>
                )
              )}
            </section>
            <section className="im-panel">
              <div className="im-row">
                <h2>Журнал событий</h2>
                <small>{pageData ? `Всего: ${pageData.pagination.total} · UTC` : 'UTC'}</small>
              </div>
              <div className="im-tools wh-tabs">
                {(Object.keys(channels) as (keyof typeof channels)[]).map(
                  (k) => (
                    <button
                      key={k}
                      aria-pressed={tab === k}
                      onClick={() => changeTab(k)}
                    >
                      {channels[k]}
                    </button>
                  ),
                )}
              </div>
              <form className="wh-filters" onSubmit={(e) => {
                e.preventDefault();
                setFilters({ ...draft });
                restartJournal();
              }}>
                <label>Поиск
                  <input value={draft.search} maxLength={128} placeholder="Event ID, тип, клиент" onChange={(e) => setDraft({ ...draft, search: e.target.value })} />
                </label>
                <label>Событие
                  <select value={draft.event} onChange={(e) => setDraft({ ...draft, event: e.target.value })}>
                    <option value="">Все события</option>
                    {eventOptions?.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <label>Клиент
                  <input value={draft.customer} maxLength={128} placeholder="Customer ID" onChange={(e) => setDraft({ ...draft, customer: e.target.value })} />
                </label>
                <label>Статус
                  <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
                    <option value="">Все статусы</option>
                    {journalStatuses.map((item) => <option key={item}>{item}</option>)}
                  </select>
                </label>
                <label>С даты (UTC)
                  <input type="date" value={draft.from} max={draft.to || undefined} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
                </label>
                <label>По дату (UTC)
                  <input type="date" value={draft.to} min={draft.from || undefined} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
                </label>
                <div className="im-tools wh-filter-actions">
                  <button className="im-primary" type="submit">Применить</button>
                  <button type="button" onClick={() => { setDraft(emptyFilters); setFilters(emptyFilters); restartJournal(); }}>Сбросить</button>
                </div>
              </form>
              {journalBusy ? (
                <p role="status">Загрузка журнала…</p>
              ) : current?.error ? (
                <p role="alert">{current.error}</p>
              ) : !pageData?.rows.length ? (
                <p>События не найдены.</p>
              ) : (
                <div className="wh-journal">
                  <div className="wh-head" aria-hidden="true">
                    <span>Операция · UTC</span>
                    <span>Клиент · Карта</span>
                    <span>Эмитент</span>
                    <span>Сумма</span>
                    <span>Статус</span>
                  </div>
                  {pageData.rows.map((row) => (
                    <JournalRow key={row.id} row={row} />
                  ))}
                </div>
              )}
              <div className="wh-pagination im-tools">
                <label>На странице
                  <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); restartJournal(); }}>
                    {[20, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}
                  </select>
                </label>
                <button disabled={journalBusy || page <= 1} onClick={previousPage}>Назад</button>
                <small aria-live="polite">{pageData ? `Страница ${pageData.pagination.pageCount ? page : 0} из ${pageData.pagination.pageCount}` : '—'}</small>
                <button disabled={journalBusy || !pageData?.pagination.nextCursor} onClick={nextPage}>Далее</button>
              </div>
            </section>
            <p>
              Стандартный раздел <Link to="/settings/webhooks">Webhooks</Link>{' '}
              управляет отправкой событий из Strapi.
            </p>
          </>
        )}
      </div>
    </SurfPage>
  );
}
