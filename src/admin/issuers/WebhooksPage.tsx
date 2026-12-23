import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFetchClient } from '@strapi/strapi/admin';
import { ArrowClockwise, CheckCircle, Play } from '@strapi/icons';
import { SurfPage } from '../theme';
import type { GatewayBalance } from '../../finance/issuers/contract';
import type {
  webhookOverview,
  simulateWebhook,
} from '../../finance/issuers/webhooks';
import './issuers.css';
import './webhooks.css';

type Overview = Awaited<ReturnType<typeof webhookOverview>>;
type Entry = Overview['local']['rows'][number];
const states: Record<string, [string, string]> = {
  'payment.confirmed': ['ok', 'Подтверждён'],
  'payout.pending': ['wait', 'В обработке'],
  'payout.completed': ['ok', 'Выполнена'],
  'payout.failed': ['fail', 'Отклонена'],
  'card.paid': ['wait', 'Выпускается'],
  'card.issued': ['ok', 'Выпущена'],
  'card.returned': ['ok', 'Возврат'],
  'card.failed': ['fail', 'Ошибка'],
  'topup.paid': ['wait', 'В обработке'],
  'topup.completed': ['ok', 'Зачислено'],
  'topup.failed': ['fail', 'Ошибка'],
  'balance.credited': ['ok', 'Зачислено'],
  pending: ['wait', 'В обработке'],
  success: ['ok', 'Выполнена'],
  failed: ['fail', 'Отклонена'],
  reversed: ['neutral', 'Отменена'],
};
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
  live: 'Карты · Live',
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
      select('local');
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
          <button disabled={busy} onClick={() => refresh((v) => v + 1)}>
            <ArrowClockwise /> Обновить журнал
          </button>
        </header>
        {error && <p role="alert">{error}</p>}
        {!info && busy && <p>Загрузка журнала…</p>}
        {info && (
          <>
            <div className="wh-channels">
              {(['gateway', 'sandbox', 'live'] as const).map((key) => (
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
                  ) : key === 'sandbox' ? (
                    <p>
                      Только события с тестовой меткой. Коды подтверждения не
                      сохраняются.
                    </p>
                  ) : (
                    <p>Подписанные события по боевым картам для сверки.</p>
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
                <small>Последние 20 записей · UTC</small>
              </div>
              <div className="im-tools wh-tabs">
                {(Object.keys(channels) as (keyof typeof channels)[]).map(
                  (k) => (
                    <button
                      key={k}
                      aria-pressed={tab === k}
                      onClick={() => select(k)}
                    >
                      {channels[k]}
                    </button>
                  ),
                )}
              </div>
              {!info[tab].rows.length ? (
                <p>В этом журнале пока нет событий.</p>
              ) : (
                <div className="wh-journal">
                  <div className="wh-head" aria-hidden="true">
                    <span>Операция · UTC</span>
                    <span>Клиент · Карта</span>
                    <span>Эмитент</span>
                    <span>Сумма</span>
                    <span>Статус</span>
                  </div>
                  {info[tab].rows.map((row) => (
                    <JournalRow key={row.id} row={row} />
                  ))}
                </div>
              )}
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
