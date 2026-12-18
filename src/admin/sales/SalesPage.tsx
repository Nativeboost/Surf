import { SurfPage } from '../theme';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import ReceivingWallet from './ReceivingWallet';
import LiveSales from './LiveSales';
import { NileWalletSetup } from './NileWalletSetup';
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
export type Sale = {
  checkoutMode?: string;
  lastScanAt?: string;
  scanFinished?: boolean;
  reference: string;
  checkoutUrl: string;
  receiptRef?: string;
  expiresAt?: string;
  customerRef: string;
  accountSubject?: string;
  sweepState?:string; sweepTxId?:string; sweepAddress?:string; sweepReason?:string; gasTxId?:string;
  cardholderEmail: string | null;
  productName: string;
  quantity: number;
  network: string;
  testDestination: string;
  totalCents: number;
  paidAt: string | null;
  badge: string;
  paymentStatus: 'paid' | 'unpaid';
};
type Overview = { simulatedTotals?: Record<"issuance"|"gross"|"credited"|"surf"|"issuer",number>; nile: { available:number; collectionAddress?:string; automatic:boolean; keyConfigured:boolean; contract:string }; products: Product[]; sales: Sale[]; networks: string[]; total: number };
const labels: Record<string, string> = {
  ETHEREUM: 'Ethereum · ERC-20',
  BNB: 'BNB Smart Chain · BEP-20',
  SOLANA: 'Solana · SPL',
  ARBITRUM: 'Arbitrum One · USDT0',
  TRON: 'TRON · TRC-20',
};
const sweepLabels:Record<string,string>={queued:'В очереди',waiting_gas:'Нужны тестовые TRX в казначействе',funding:'Ожидаем подтверждения комиссии',broadcast:'Ожидание подтверждения перевода',confirmed:'Зачислено в казначейство',external:'Нужна внешняя подпись',review:'Требуется сверка',simulated:'Тестовое зачисление'};
const sweepLabel=(s:Sale)=>s.sweepState?sweepLabels[s.sweepState]:s.paidAt?'Архив · требуется сверка':'После оплаты';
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
  const [legacyEmail, setLegacyEmail] = useState('');
  const [params, setParams] = useSearchParams();
  const [walletSetup, setWalletSetup] = useState(false);
  const [walletCheck, setWalletCheck] = useState<{reference: string; message: string}>();
  const [nile,setNile] = useState(params.get('wallet') === 'nile'), [receiver,setReceiver] = useState('');
  const [account,setAccount] = useState(''), [firstAddress,setFirstAddress] = useState('');
  async function connectAccount(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await post('/surf-finance/sales/nile-account',{account:account.trim(),firstAddress:firstAddress.trim()});
      setAccount(''); setFirstAddress(''); refresh(n=>n+1);
    } catch (e) {setError(errorText(e));} finally {setBusy(false);}
  }
  const [poolMessage,setPoolMessage] = useState(''), [rpcMessage,setRpcMessage] = useState('');
  async function verifyNile() {
    setBusy(true); setError(''); setRpcMessage('');
    try {
      const {data} = await post<{block:number; decimals:number}>('/surf-finance/sales/nile-rpc-check',{});
      setRpcMessage('Tatum подтвердил блок Nile №'+data.block+' и доступ к переводам USDT ('+data.decimals+' десятичных знаков).');
    } catch (e) {setError(errorText(e));} finally {setBusy(false);}
  }
  const retry = useRef<{ body: string; reference: string }>();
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
    setLegacyEmail('');
    setInvoice(sale);
    setParams({invoice:sale.reference}, {replace:true});
  }
  const onWalletInvoice = useCallback((sale: Sale, message: string) => {
    setWalletCheck({reference: sale.reference, message});
    setWalletSetup(false);
    setInvoice(sale);
    setParams({invoice: sale.reference}, {replace: true});
    setPage(1);
    refresh(n => n + 1);
  }, [setParams]);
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
    network = nile ? 'TRON' : data?.networks.includes(chain) ? chain : (data?.networks[0] ?? '');
  async function order(e: React.FormEvent) {
    e.preventDefault();
    if (!product || !network || busy) return;
    const payload = { slug, quantity, network, cardholderEmail: customer.trim() };
    const body = JSON.stringify([nile,payload]);
    if (retry.current?.body !== body) retry.current = { body, reference: crypto.randomUUID() };
    setBusy(true);
    setError('');
    try {
      const { data } = await post<Sale>(nile ? '/surf-finance/sales/nile' : '/surf-finance/sales/test', {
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
  async function saveLegacyEmail(event: React.FormEvent) {
    event.preventDefault();
    if (!invoice || busy) return;
    setBusy(true); setError('');
    try {
      const {data} = await post<Sale>('/surf-finance/sales/test/' + invoice.reference + '/cardholder', {cardholderEmail: legacyEmail.trim()});
      selectInvoice(data);
      refresh(n => n + 1);
    } catch (e) {setError(errorText(e));} finally {setBusy(false);}
  }
  async function addReceiver(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setPoolMessage('');
    try {
      await post('/surf-finance/sales/nile-receivers',{address:receiver.trim()});
      setReceiver(''); setPoolMessage('Адрес сохранён в тестовом пуле Nile.'); refresh(n=>n+1);
    } catch (e) {setError(errorText(e));} finally {setBusy(false);}
  }
  useEffect(() => {
    if (!invoice || invoice.checkoutMode !== 'tron_nile') return;
    const collecting=['queued','waiting_gas','funding','broadcast'].includes(invoice.sweepState ?? '');
    if ((invoice.paidAt || invoice.scanFinished) && !collecting) return;
    const ctrl = new AbortController();
    const id = setInterval(() => {
      get<Sale>('/surf-finance/sales/test/'+invoice.reference,{signal:ctrl.signal}).then(({data})=>{
        if (!ctrl.signal.aborted) {setInvoice(data); if(data.paidAt!==invoice.paidAt || data.sweepState!==invoice.sweepState) refresh(n=>n+1);}
      }).catch(()=>{});
    },10000);
    return () => {ctrl.abort(); clearInterval(id);};
  },[get,invoice?.reference,invoice?.paidAt,invoice?.scanFinished,invoice?.checkoutMode,invoice?.sweepState]);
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
    <SurfPage className="sf-page sc-sales">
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
      <ReceivingWallet />
      <LiveSales />
      {!data ? (
        <p role="status">{error ? 'Данные недоступны.' : 'Загрузка…'}</p>
      ) : (
        <>
          {data.simulatedTotals && <section className="sf-card">
            <h2>Выпуск и пополнения · песочница</h2>
            <dl>
              {([['issuance','Выручка Surf от выпуска карт'],['gross','Сумма пополнений'],['credited','Зачислено на карты'],
                ['surf','Доля Surf от пополнений'],['issuer','Доля эмитента с учётом зачислений']] as const).map(([key,label]) =>
                <div key={key}><dt>{label}</dt><dd>{dollars.format(data.simulatedTotals![key] / 100)}</dd></div>)}
            </dl>
          </section>}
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
              <p>01 Карта → 02 Сеть → 03 Оплата</p>
              <form onSubmit={order}>
                <label>Режим проверки
                  <select value={nile ? 'nile' : 'sim'} onChange={e=>setNile(e.target.value==='nile')}>
                    <option value="sim">Симуляция поступления</option>
                    <option value="nile">TRON Nile · тестовый USDT через Tatum</option>
                  </select>
                </label>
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
                  Email владельца карт в заказе
                  <input
                    required
                    type="email"
                    autoComplete="off"
                    maxLength={254}
                    placeholder="client@example.com"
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
                  <select disabled={nile} value={network} onChange={(e) => chooseChain(e.target.value)}>
                    {(nile ? ['TRON'] : data.networks).map((n) => (
                      <option key={n} value={n}>
                        {nile ? 'TRON Nile · TRC-20' : labels[n]}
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
              {nile && <section>
                <h3>Адреса для TRON Nile</h3>
                {data.nile.collectionAddress && <p>Казначейство TRON Nile <code>{data.nile.collectionAddress}</code>. Тестовые TRX на этом адресе покрывают расходы на сбор.</p>}
                <p role="status">Каждый заказ получает свой адрес USDT. Первый заказ автоматически создаёт защищённый тестовый кошелёк Surf.</p>
                <details open={walletSetup || undefined}><summary>Настройки тестового кошелька</summary>
                {walletSetup
                  ? <NileWalletSetup connected={data.nile.automatic} onInvoice={onWalletInvoice}/>
                  : <button type="button" onClick={() => setWalletSetup(true)}>
                    {data.nile.automatic ? 'Открыть счёт из резервной копии' : 'Создать кошелёк на этом устройстве'}
                  </button>}
                {data.nile.automatic ? <p role="status">Автовыдача включена. Каждый новый счёт получает отдельный адрес вашего тестового кошелька.</p> :
                  !walletSetup && <form onSubmit={connectAccount}>
                    <p>Подключите отдельный тестовый аккаунт один раз, чтобы выдавать адреса и QR автоматически.</p>
                    <label>Расширенный публичный ключ аккаунта (xpub / tpub)
                      <input type="password" autoComplete="off" spellCheck={false} required maxLength={111}
                        pattern="(xpub|tpub)[1-9A-HJ-NP-Za-km-z]{107}" value={account}
                        onChange={e=>setAccount(e.target.value)} />
                    </label>
                    <label>Первый адрес получения этого аккаунта (индекс 0)
                      <input autoComplete="off" spellCheck={false} required maxLength={34}
                        value={firstAddress} onChange={e=>setFirstAddress(e.target.value)} />
                    </label>
                    <small>Путь аккаунта TRON — m/44′/195′/account′. Скопируйте первый адрес из того же кошелька для сверки.</small>
                    <button type="submit" disabled={busy || !account || !firstAddress}>Включить автовыдачу</button>
                  </form>}
                <p>{data.nile.keyConfigured ? 'Доступ к Tatum проверяется при создании счёта.' : 'Для подтверждений используется публичный узел TRON Nile.'}</p>
                <button type="button" onClick={verifyNile} disabled={busy || !data.nile.keyConfigured}>Проверить Tatum RPC</button>
                {rpcMessage && <p role="status">{rpcMessage}</p>}
                {!data.nile.automatic && <details>
                  <summary>Ручной пул · свободно адресов: {data.nile.available}</summary>
                  <form onSubmit={addReceiver}>
                    <label>Публичный адрес отдельного тестового кошелька Nile
                      <input value={receiver} required maxLength={34} autoComplete="off" onChange={e=>setReceiver(e.target.value)}/>
                    </label>
                    <button type="submit" disabled={busy || !receiver.trim()}>Добавить тестовый адрес</button>
                    {poolMessage && <p role="status">{poolMessage}</p>}
                  </form>
                </details>}
                </details>
                <small>Контракт тестового USDT: <code>{data.nile.contract}</code></small>
              </section>}
            </div>
            {invoice && (
              <article aria-label="Предпросмотр карточки покупателя" className="sc-invoice">
                <small>Предпросмотр покупателя · тест</small>
                {walletCheck?.reference === invoice.reference && <p role="status">{walletCheck.message}</p>}
                <h2>{invoice.productName}</h2>
                <strong className={'sc-badge ' + invoice.paymentStatus}>{invoice.badge}</strong>
                <dl>
                  <dt>Email владельца карты</dt>
                  <dd>{invoice.cardholderEmail || 'Не указан'}</dd>
                  <dt>Статус оплаты</dt>
                  <dd>{invoice.paidAt ? 'Оплачен' : 'Не оплачен'}</dd>
                  <dt>Сумма · {invoice.quantity} шт.</dt>
                  <dd>{dollars.format(invoice.totalCents / 100)}</dd>
                  <dt>Сеть</dt>
                  <dd>{invoice.checkoutMode === 'tron_nile' ? 'TRON Nile · тестовый USDT' : labels[invoice.network]}</dd>
                </dl>
                {!invoice.cardholderEmail && <form onSubmit={saveLegacyEmail}>
                  <label>Указать email для этого заказа<input type="email" autoComplete="off" maxLength={254} required value={legacyEmail} onChange={e => setLegacyEmail(e.target.value)}/></label>
                  <button type="submit" disabled={busy}>Сохранить email</button>
                </form>}
                <a href={invoice.checkoutUrl} target="_blank" rel="noreferrer" className="sc-pay-link">Открыть шаг оплаты на surf.cards ↗</a>
                {invoice.paidAt ? (
                  <p>Оплачен {new Date(invoice.paidAt).toLocaleString('ru-RU')}</p>
                ) : invoice.expiresAt && Date.parse(invoice.expiresAt) <= Date.now() ? (
                  <p>{invoice.checkoutMode==='tron_nile' && !invoice.scanFinished ? 'Окно оплаты закрыто. Проверяем финальные блоки Nile.' : 'Срок счёта истёк. Создайте новый тестовый заказ.'}</p>
                ) : (
                  <>
                    <p>Тестовый адрес заказа</p>
                    <QRCodeSVG value={invoice.testDestination} size={120} marginSize={4} level="M" className="sc-qr" title="QR тестового адреса"/>
                    <code>{invoice.testDestination}</code>
                    {invoice.checkoutMode==='tron_nile' ? <p>Tatum проверяет подтверждённые блоки TRON Nile. Последняя проверка: {invoice.lastScanAt ? new Date(invoice.lastScanAt).toLocaleString('ru-RU') : 'ожидается'}.</p> : <button type="button" disabled={busy} onClick={() => confirm(invoice)}>
                      Подтвердить тестовое поступление
                    </button>}
                  </>
                )}
                {invoice.paidAt && <div><p>Сбор в казначейство · {sweepLabel(invoice)}</p>
                  {invoice.sweepAddress && <p>Адрес сбора <code>{invoice.sweepAddress}</code></p>}
                  {invoice.gasTxId && <p>Тестовые TRX для комиссии <code>{invoice.gasTxId}</code></p>}
                  {invoice.sweepTxId && <p>Перевод в казначейство <code>{invoice.sweepTxId}</code></p>}
                  {invoice.sweepReason && <p>Причина <code>{invoice.sweepReason}</code></p>}</div>}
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
                      {['Продукт', 'Покупатель · email', 'Сеть', 'Количество', 'Сумма', 'Оплата', 'Казначейство', ''].map(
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
                        <td>{s.cardholderEmail || 'Не указан'}{s.accountSubject && <div><code>{s.accountSubject}</code></div>}</td>
                        <td>{s.checkoutMode === 'tron_nile' ? 'TRON Nile' : labels[s.network]}</td>
                        <td>{s.quantity}</td>
                        <td>{dollars.format(s.totalCents / 100)}</td>
                        <td>
                          <span className={'sc-badge ' + s.paymentStatus}>
                            {s.paidAt ? 'Оплачен' : 'Не оплачен'}
                          </span>
                        </td>
                        <td>
                          <span>{sweepLabel(s)}</span>
                        </td><td>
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
    </SurfPage>
  );
}
