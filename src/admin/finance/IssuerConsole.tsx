import { Link } from 'react-router-dom';
import { IssuerJournal } from './IssuerJournal';
import { FundingPreview } from './FundingPreview';
import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import type { issuerCatalog } from '../../finance/issuers/reports';
import { IssuerActions } from './IssuerActions';
import {
  Balance,
  Bins,
  Cards,
  SelectedIssuer,
  Terms,
  Transactions,
} from './Widgets';
import { issuerOperations, type IssuerOp } from '../../finance/issuer-sandbox';

type Catalog = ReturnType<typeof issuerCatalog>;
const statusLabels = {
  demo: 'Деморежим. Запросы эмитенту отключены.',
  configured: 'Ключ задан. Доступ к отчётам проверяется при запросе.',
  missing_credentials: 'Проверьте ключ доступа к отчётам.',
  unsupported_mode: 'Эмитент не поддерживает выбранную среду.',
  disabled: 'Отчёты этого эмитента отключены.',
};

const groups: { title: string; ops: IssuerOp[] }[] = [
  { title: 'Баланс', ops: ['balance', 'deposit'] },
  {
    title: 'Карты',
    ops: ['cards', 'card', 'details', 'issue', 'freeze', 'unfreeze', 'close'],
  },
  { title: 'Операции', ops: ['transactions'] },
  { title: 'BIN-каталог', ops: ['bins'] },
  { title: 'Пополнение и вывод', ops: ['fund', 'withdraw'] },
  { title: '3-D Secure', ops: ['threeDS'] },
  { title: 'Webhooks', ops: ['webhooks'] },
];
const widgets = {
  balance: Balance,
  bins: Bins,
  cards: Cards,
  transactions: Transactions,
};

export function IssuerConsole({
  demo,
  revision,
}: {
  demo: boolean;
  revision: number;
}) {
  const [group, setGroup] = useState(0),
    [op, choose] = useState<IssuerOp>('balance'),
    [preview, setPreview] = useState(false);
  const { get } = useFetchClient();
  const [catalog, setCatalog] = useState<Catalog>();
  const [failed, setFailed] = useState(false);
  const [issuerId, setIssuerId] = useState('');
  const [showTerms, setShowTerms] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setCatalog(undefined);
    setFailed(false);
    get<Catalog>('/surf-finance/v1/issuers', { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) setCatalog(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [get, revision]);
  const selected = catalog?.issuers.find(
    (i) => i.id === (issuerId || catalog.defaultIssuer),
  );
  const display = (id: string) =>
    catalog?.issuers.find((i) => i.id === id)?.name ?? id;
  const reporting = !demo && !preview && catalog?.mode !== 'demo';
  const hasWidget = Object.hasOwn(widgets, op);
  const liveWidget = reporting && hasWidget;
  const View = widgets[op as keyof typeof widgets];
  return (
    <section
      className="sf-card sf-issuer"
      id="issuer-api"
      aria-label="API эмитента"
    >
      <div className="sf-heading">
        <h2>API эмитента</h2>
        {selected && (
          <a href={selected.documentation} target="_blank" rel="noreferrer">
            Документация {selected.name} ↗
          </a>
        )}
      </div>
      <p>
        <Link to="/surf-issuers">
          Эмитенты · тестовые назначения, комиссии и лимиты →
        </Link>
      </p>
      {!catalog && (
        <p role="status">
          {failed
            ? 'Не удалось загрузить каталог эмитентов.'
            : 'Загрузка эмитентов…'}
        </p>
      )}
      {catalog && (
        <>
          <label className="sf-issuer-method">
            Эмитент для отчётов
            <select
              value={issuerId || catalog.defaultIssuer}
              onChange={(e) => {
                setIssuerId(e.target.value);
                setShowTerms(false);
                setPreview(false);
              }}
            >
              {catalog.issuers.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          </label>
          <p>
            Настройки сервера · Flex+ ·{' '}
            {display(catalog.routes['virtual-card'])} · Business ·{' '}
            {display(catalog.routes['apple-google-pay'])}
          </p>
          {selected && (
            <p>
              {catalog.mode} · {statusLabels[selected.reporting]} Реальные
              списания отключены.
            </p>
          )}
          {reporting &&
            selected?.reporting === 'configured' &&
            selected.reports.includes('terms') && (
              <SelectedIssuer.Provider value={selected}>
                <button
                  type="button"
                  aria-expanded={showTerms}
                  onClick={() => setShowTerms((v) => !v)}
                >
                  {showTerms
                    ? 'Скрыть тарифы и лимиты'
                    : 'Показать тарифы и лимиты'}
                </button>
                {showTerms && <Terms key={selected.id} />}
              </SelectedIssuer.Provider>
            )}
        </>
      )}
      <div className="sf-tools" role="group" aria-label="Разделы API эмитента">
        {groups.map(({ title, ops }, i) => (
          <button
            key={title}
            aria-pressed={i === group}
            onClick={() => {
              setGroup(i);
              choose(ops[0]);
              setPreview(false);
            }}
          >
            {title}
          </button>
        ))}
      </div>
      {groups[group].ops.length > 1 && (
        <label className="sf-issuer-method">
          Метод API
          <select
            value={op}
            onChange={(e) => {
              choose(e.target.value as IssuerOp);
              setPreview(false);
            }}
          >
            {groups[group].ops.map((id) => (
              <option key={id} value={id}>
                {issuerOperations.find(([key]) => key === id)![1]}
              </option>
            ))}
          </select>
        </label>
      )}
      {!liveWidget && (
        <p>Локальная симуляция. Данные эмитента не используются.</p>
      )}
      {liveWidget &&
        selected?.reporting === 'configured' &&
        (selected.reports.some((r) => r === op) ? (
          <SelectedIssuer.Provider value={selected}>
            <View key={selected.id + '-' + revision + '-' + op} />
          </SelectedIssuer.Provider>
        ) : (
          <p>Этот отчёт недоступен у выбранного эмитента.</p>
        ))}
      {hasWidget && !demo && catalog && catalog.mode !== 'demo' && (
        <button type="button" onClick={() => setPreview((v) => !v)}>
          {preview ? 'Вернуться к отчёту' : 'Проверить запрос в демо'}
        </button>
      )}
      <IssuerActions op={op} visible={!liveWidget} revision={revision} />
      <FundingPreview />
      <IssuerJournal />
      <a
        href="https://surf.cards/dashboard?issuer=demo"
        target="_blank"
        rel="noreferrer"
      >
        Демокабинет клиента ↗
      </a>
    </section>
  );
}
