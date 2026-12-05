import { useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import { QRCodeSVG } from 'qrcode.react';
import { Link, useSearchParams } from 'react-router-dom';
import '../finance/finance.css';
import './sales.css';

type Product = {
  slug: string;
  name: string;
  priceUsd: number | string;
  availability: string;
  live: { buyers: number; purchases: number };
  test: { buyers: number; purchases: number };
};
type Sale = {
  reference: string;
  checkoutUrl: string;
  receiptRef?: string;
  expiresAt?: string;
  customerRef: string;
  productName: string;
  quantity: number;
  network: string;
  testDestination: string;
  totalCents: number;
  paidAt: string | null;
  badge: string;
  paymentStatus: 'paid' | 'unpaid';
};
type Overview = { products: Product[]; sales: Sale[]; networks: string[]; total: number };
const labels: Record<string, string> = {
  ETHEREUM: 'Ethereum · ERC-20',
  BNB: 'BNB Smart Chain · BEP-20',
  SOLANA: 'Solana · SPL',
  ARBITRUM: 'Arbitrum One · USDT0',
  TRON: 'TRON · TRC-20',
};
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
function errorText(e: unknown) {
  return (
    (e as { response?: { data?: { error?: { message?: string } } } })?.response?.data?.error
      ?.message || 'Запрос не выполнен. Повторите попытку.'
  );
}

export default function SalesPage() {
  const { get, post } = useFetchClient();
  const [data, setData] = useState<Overview>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0),
    [page, setPage] = useState(1);
  const [slug, select] = useState('virtual-card'),
    [quantity, setQuantity] = useState(1),
    [chain, chooseChain] = useState('ETHEREUM');
  const [customer, setCustomer] = useState(''),
    [invoice, setInvoice] = useState<Sale>();
  const retry = useRef<{ body: string; reference: string }>();
  const [params, setParams] = useSearchParams();
  const selectedRef = params.get('invoice');
  useEffect(() => {
    if (!selectedRef) return;
    const ctrl = new AbortController();
    get<Sale>('/surf-finance/sales/test/' + encodeURIComponent(selectedRef), {signal:ctrl.signal})
      .then(({data}) => { if (!ctrl.signal.aborted) setInvoice(data); })
      .catch(e => { if (!ctrl.signal.aborted) setError(errorText(e)); });
    return () => ctrl.abort();
  }, [get, selectedRef]);
  function selectInvoice(sale: Sale) {
    setInvoice(sale);
    setParams({invoice:sale.reference}, {replace:true});
  }
  useEffect(() => {
    const controller = new AbortController();
    get<Overview>('/surf-finance/sales?page=' + page, { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setData(data);
          setError('');
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(errorText(e));
      });
    return () => controller.abort();
  }, [get, revision, page]);
  const product = data?.products.find((p) => p.slug === slug),
    network = data?.networks.includes(chain) ? chain : (data?.networks[0] ?? '');
  async function order(e: React.FormEvent) {
    e.preventDefault();
    if (!product || !network || busy) return;
    const payload = { slug, quantity, network, customerRef: customer.trim() };
    const body = JSON.stringify(payload);
    if (retry.current?.body !== body) retry.current = { body, reference: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const { data } = await post<Sale>('/surf-finance/sales/test', {
        ...payload,
        reference: retry.current.reference,
      });
      selectInvoice(data);
      retry.current = undefined;
      setPage(1);
      refresh((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function confirm(sale: Sale) {
    setBusy(true);
    setError('');
    try {
      const { data } = await post<Sale>('/surf-finance/sales/test-receipts', {
        receiptRef: 'SIM-' + sale.reference,
        network: sale.network,
        testDestination: sale.testDestination,
        totalCents: sale.totalCents,
        asset: 'USDT',
      });
      setInvoice(data);
      refresh((n) => n + 1);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="sf-page sc-sales">
      <div className="sf-crumb">Surf Card / Cards</div>
      <header>
        <div>
          <h1>Продажи карт</h1>
          <p>Покупатели и заказы по продуктам Surf Card</p>
        </div>
        <Link to="/content-manager/collection-types/api::card-product.card-product">
          Каталог карт ↗
        </Link>
      </header>
      {error && <p role="alert">{error}</p>}
      {!data ? (
        <p role="status">{error ? 'Данные недоступны.' : 'Загрузка…'}</p>
      ) : (
        <>
          <section className="sc-products" aria-label="Продажи по продуктам">
            {data.products.map((p) => (
              <article className="sf-card" key={p.slug}>
                <h2>{p.name}</h2>
                <p className="sc-price">{dollars.format(Number(p.priceUsd))}</p>
                <small>
                  {p.availability === 'available'
                    ? 'Разовый выпуск'
                    : p.availability === 'coming_soon'
                      ? 'Coming Soon'
                      : 'Продажи приостановлены'}
                </small>
                <dl>
                  <dt>Оплатившие покупатели</dt>
                  <dd>{p.live.buyers}</dd>
                  <dt>Оплаченные заказы</dt>
                  <dd>{p.live.purchases}</dd>
                  <dt>Тестовые покупатели / заказы</dt>
                  <dd>
                    {p.test.buyers} / {p.test.purchases}
                  </dd>
                </dl>
              </article>
            ))}
          </section>
          <section className="sf-card sc-checkout">
            <div>
              <h2>Тестовая покупка</h2>
              <p>01 Карта → 02 Оплата → 03 Готово</p>
              <form onSubmit={order}>
                <label>
                  Продукт
                  <select value={slug} onChange={(e) => select(e.target.value)}>
                    {data.products.map((p) => (
                      <option key={p.slug} value={p.slug} disabled={p.availability !== 'available'}>
                        {p.name}
                        {p.availability === 'coming_soon' ? ' · Coming Soon' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Тестовый покупатель
                  <input
                    required
                    pattern="[A-Za-z0-9_\-]{1,64}"
                    maxLength={64}
                    placeholder="customer-01"
                    value={customer}
                    onChange={(e) => setCustomer(e.target.value)}
                  />
                </label>
                <label>
                  Количество
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={quantity || ''}
                    onChange={(e) => setQuantity(Number(e.target.value))}
                  />
                </label>
                <label>
                  Сеть USDT
                  <select value={network} onChange={(e) => chooseChain(e.target.value)}>
                    {data.networks.map((n) => (
                      <option key={n} value={n}>
                        {labels[n]}
                      </option>
                    ))}
                  </select>
                </label>
                {!network && <p>Для теста добавьте адрес USDT в Treasury Wallets.</p>}
                <button
                  type="submit"
                  disabled={busy || !network || product?.availability !== 'available'}
                >
                  Создать тестовый заказ
                </button>
              </form>
            </div>
            {invoice && (
              <article aria-label="Предпросмотр карточки покупателя" className="sc-invoice">
                <small>Предпросмотр покупателя · тест</small>
                <h2>{invoice.productName}</h2>
                <strong className={'sc-badge ' + invoice.paymentStatus}>{invoice.badge}</strong>
                <dl>
                  <dt>Статус оплаты</dt>
                  <dd>{invoice.paidAt ? 'Оплачен' : 'Не оплачен'}</dd>
                  <dt>Сумма · {invoice.quantity} шт.</dt>
                  <dd>{dollars.format(invoice.totalCents / 100)}</dd>
                  <dt>Сеть</dt>
                  <dd>{labels[invoice.network]}</dd>
                </dl>
                <a href={invoice.checkoutUrl} target="_blank" rel="noreferrer" className="sc-pay-link">Открыть шаг оплаты на surf.cards ↗</a>
                {invoice.paidAt ? (
                  <p>Оплачен {new Date(invoice.paidAt).toLocaleString('ru-RU')}</p>
                ) : invoice.expiresAt && Date.parse(invoice.expiresAt) <= Date.now() ? (
                  <p>Срок счёта истёк. Создайте новый тестовый заказ.</p>
                ) : (
                  <>
                    <p>Тестовый адрес заказа</p>
                    <QRCodeSVG value={invoice.testDestination} size={120} marginSize={4} level="M" className="sc-qr" title="QR тестового адреса"/>
                    <code>{invoice.testDestination}</code>
                    <button type="button" disabled={busy} onClick={() => confirm(invoice)}>
                      Подтвердить тестовое поступление
                    </button>
                  </>
                )}
                {invoice.receiptRef && <p>Событие <code>{invoice.receiptRef}</code></p>}

              </article>
            )}
          </section>
          <section className="sf-card">
            <div className="sf-heading">
              <h2>Тестовые заказы</h2>
              <span>{data.total}</span>
            </div>
            {data.sales.length ? (
              <div className="sf-scroll">
                <table>
                  <thead>
                    <tr>
                      {['Продукт', 'Покупатель', 'Сеть', 'Количество', 'Сумма', 'Оплата', ''].map(
                        (h, i) => (
                          <th key={i}>{h}</th>
                        )
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {data.sales.map((s) => (
                      <tr key={s.reference}>
                        <td>{s.productName}</td>
                        <td>{s.customerRef}</td>
                        <td>{labels[s.network]}</td>
                        <td>{s.quantity}</td>
                        <td>{dollars.format(s.totalCents / 100)}</td>
                        <td>
                          <span className={'sc-badge ' + s.paymentStatus}>
                            {s.paidAt ? 'Оплачен' : 'Не оплачен'}
                          </span>
                        </td>
                        <td>
                          <button disabled={busy} onClick={() => selectInvoice(s)}>
                            Открыть
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>Тестовых заказов пока нет.</p>
            )}
            {data.total > 20 && (
              <div className="sf-pager">
                <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                  ←
                </button>
                <span>
                  {page} / {Math.ceil(data.total / 20)}
                </span>
                <button disabled={page * 20 >= data.total} onClick={() => setPage(page + 1)}>
                  →
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
