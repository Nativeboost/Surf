import { useState, useRef, useEffect } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import {
  issuerOperations,
  writes,
  type IssuerOp,
  type runIssuerSandbox,
} from '../../finance/issuer-sandbox';

type Preview = ReturnType<typeof runIssuerSandbox>;
type Command = {
  op: IssuerOp;
  cardId?: string;
  product?: string;
  amount?: string;
  page?: number;
  type?: string;
};
const labels: Record<string, string> = {
  balance: 'Баланс',
  currency: 'Валюта',
  pending_deposits: 'Ожидаемые поступления',
  cards_active: 'Активные карты',
  cards_total_balance: 'Сумма на картах',
  status: 'Статус',
  last4: 'Последние 4 цифры',
  label: 'Название',
  network: 'Сеть',
  card_id: 'Карта',
  card_balance: 'Баланс карты',
  wallet_balance: 'Баланс эмитента',
  returned_to_wallet: 'Возврат эмитенту',
  amount: 'Сумма',
  merchant: 'Продавец',
  type: 'Тип',
  pan: 'Номер карты',
  cvv: 'CVV',
  expiry: 'Срок',
  address: 'Адрес',
  otp: 'Код 3DS',
};
function Result({ value }: { value: unknown }) {
  const record = value as Record<string, unknown>,
    rows = Array.isArray(record.data) ? record.data : [record];
  if (!rows.length) return <p>По этим параметрам записей нет.</p>;
  return (
    <div className="sf-issuer-results">
      {rows.map((row, i) => (
        <dl key={i}>
          {Object.entries(row).map(([key, val]) => (
            <div key={key}>
              <dt>{labels[key] || key}</dt>
              <dd>
                {typeof val === 'boolean'
                  ? val
                    ? 'Да'
                    : 'Нет'
                  : Array.isArray(val)
                    ? val.join(', ')
                    : typeof val === 'object' && val !== null
                      ? String(
                          (val as { name?: string }).name ?? JSON.stringify(val)
                        )
                      : String(val ?? '—')}
              </dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}
export function IssuerActions({
  op,
  visible,
  revision,
}: {
  op: IssuerOp;
  visible: boolean;
  revision: number;
}) {
  const { post } = useFetchClient();
  const [card, select] = useState('demo-6048'),
    [amount, setAmount] = useState('1000'),
    [product, setProduct] = useState('virtual');
  const [page, setPage] = useState(1),
    [type, setType] = useState(''),
    [history, setHistory] = useState<Command[]>([]);
  const [packet, setPacket] = useState<Preview>(),
    [snapshot, setSnapshot] = useState<Preview>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const sequence = useRef(0),
    pending = useRef(false);
  const spec = issuerOperations.find(([id]) => id === op)!;
  const needsCard = spec[3].includes('{card_id}') || op === 'transactions';
  const picked = card || (op === 'transactions' ? '' : 'demo-6048');
  const action: Command = {
    op,
    ...(needsCard && picked ? { cardId: picked } : {}),
    ...(['issue', 'fund'].includes(op) ? { amount } : {}),
    ...(op === 'issue' ? { product } : {}),
    ...(['cards', 'transactions'].includes(op) ? { page } : {}),
    ...(op === 'transactions' && type ? { type } : {}),
  };
  const serialized = JSON.stringify(
    writes.includes(op) ? { op: 'cards' } : action
  );
  useEffect(() => {
    const id = ++sequence.current;
    pending.current = false;
    setBusy(false);
    setError('');
    setPacket(undefined);
    if (!visible) return;
    const controller = new AbortController(),
      read = !writes.includes(op);
    setBusy(true);
    post<Preview>(
      '/surf-finance/issuer/preview',
      { history, action: read ? JSON.parse(serialized) : { op: 'cards' } },
      { signal: controller.signal }
    )
      .then(({ data }) => {
        if (id === sequence.current) {
          setSnapshot(data);
          if (read) setPacket(data);
        }
      })
      .catch(() => {
        if (id === sequence.current && !controller.signal.aborted)
          setError('Не удалось загрузить сценарий. Повторите запрос.');
      })
      .finally(() => {
        if (id === sequence.current) setBusy(false);
      });
    return () => {
      controller.abort();
      sequence.current++;
    };
  }, [op, visible, serialized, post, revision]); // An explicit write returns its new snapshot and response together.
  async function run(reset = false) {
    if (pending.current || busy) return;
    const id = ++sequence.current;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const { data } = await post<Preview>('/surf-finance/issuer/preview', {
        history: reset ? [] : history,
        action: reset ? { op: 'cards' } : action,
      });
      if (id !== sequence.current) return;
      setSnapshot(data);
      setPacket(reset ? undefined : data);
      if (reset) {
        setHistory([]);
        select('demo-6048');
      } else if (writes.includes(op)) setHistory([...history, action]);
    } catch (e) {
      if (id === sequence.current) {
        setError(
          (e as { response?: { data?: { error?: { message?: string } } } })
            .response?.data?.error?.message || 'Запрос не выполнен.'
        );
        setPacket(undefined);
      }
    } finally {
      if (id === sequence.current) {
        pending.current = false;
        setBusy(false);
      }
    }
  }
  if (!visible) return null;
  return (
    <div className="sf-issuer-actions">
      <p>Демо эмитента · операции выполняются на тестовых данных.</p>
      <form
        onChange={() => {
          if (writes.includes(op)) setPacket(undefined);
        }}
        onSubmit={(e) => {
          e.preventDefault();
          run();
        }}
      >
        <fieldset disabled={busy}>
          {needsCard && (
            <label>
              Карта
              <select value={picked} onChange={(e) => select(e.target.value)}>
                {op === 'transactions' && <option value="">Все карты</option>}
                {snapshot?.cards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.last4} · {c.status}
                  </option>
                ))}
              </select>
            </label>
          )}
          {op === 'issue' && (
            <label>
              Продукт
              <select
                value={product}
                onChange={(e) => setProduct(e.target.value)}
              >
                <option value="virtual">Virtual Card</option>
                <option value="apple">Apple &amp; Google Pay</option>
              </select>
            </label>
          )}
          {['fund', 'issue'].includes(op) && (
            <label>
              {op === 'fund'
                ? 'Входящий Top up, USDT'
                : 'Первичное зачисление, USD'}
              <input
                value={amount}
                type="number"
                min={op === 'fund' ? '0.01' : '50'}
                step="0.01"
                required
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          )}
          {['cards', 'transactions'].includes(op) && (
            <label>
              Страница
              <input
                type="number"
                min="1"
                max="100"
                value={page}
                onChange={(e) => setPage(Number(e.target.value))}
              />
            </label>
          )}
          {op === 'transactions' && (
            <label>
              Тип операции
              <select value={type} onChange={(e) => setType(e.target.value)}>
                {['', 'authorization', 'settlement', 'refund', 'decline'].map(
                  (t) => (
                    <option key={t} value={t}>
                      {t || 'Все'}
                    </option>
                  )
                )}
              </select>
            </label>
          )}
          <button type="submit">Выполнить в демо</button>
          {history.length > 0 && (
            <button type="button" onClick={() => run(true)}>
              Сбросить демо
            </button>
          )}
        </fieldset>
      </form>
      {op === 'issue' && (
        <p>
          Минимум первой загрузки у эмитента — $50. Сбор за выпуск — $1.
          Розничная продажа карты Surf учитывается отдельно.
        </p>
      )}
      {op === 'withdraw' && (
        <p>Весь остаток карты возвращается на баланс аккаунта эмитента.</p>
      )}
      {op === 'deposit' && (
        <p>
          Это адрес аккаунта эмитента. Персональный QR заказа Surf выдаёт в TRON
          Nile.
        </p>
      )}
      {op === 'threeDS' && (
        <p>
          3DS подтверждает покупку. Выдача кода для добавления карты в Apple
          Wallet или Google Wallet требует отдельной интеграции эмитента.
        </p>
      )}
      {op === 'webhooks' && (
        <p>
          Демо собирает запрос подписки на события выпуска, пополнения, операций
          и 3DS. Приём событий требует проверки подписи HMAC-SHA256.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {packet && (
        <div aria-live="polite">
          {packet.quote && (
            <p>
              Top up ${packet.quote.gross} · на карту ${packet.quote.card} ·
              комиссия ${packet.quote.fee} · эмитенту ${packet.quote.cost} ·
              Surf ${packet.quote.margin}
            </p>
          )}
          <Result value={packet.response} />
          <details>
            <summary>Запрос и демоответ · HTTP {packet.status}</summary>
            <div className="sf-issuer-packets">
              <div>
                <h4>Запрос</h4>
                <pre>
                  {[
                    packet.request.method + ' ' + packet.request.path,
                    packet.request.body
                      ? JSON.stringify(packet.request.body, null, 2)
                      : '',
                  ]
                    .filter(Boolean)
                    .join('\n')}
                </pre>
              </div>
              <div>
                <h4>Ответ</h4>
                <pre>{JSON.stringify(packet.response, null, 2)}</pre>
              </div>
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
