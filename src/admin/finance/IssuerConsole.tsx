import { useState } from 'react';
import { Balance, Bins, Cards, IssuerPreview, Transactions } from './Widgets';

const reads = [
  { title: 'Баланс', path: '/wallet/balance', View: Balance },
  { title: 'Карты', path: '/cards', View: Cards },
  { title: 'Операции', path: '/transactions', View: Transactions },
  { title: 'BIN-каталог', path: '/bins', View: Bins },
];
export function IssuerConsole({ demo, revision }: { demo: boolean; revision: number }) {
  const [active, select] = useState(0);
  const { View, path } = reads[active];
  return (
    <section className="sf-card sf-issuer">
      <div className="sf-heading">
        <h2>API эмитента</h2>
        <a href="https://usdtcryptocard.com/en/api-docs" target="_blank" rel="noreferrer">
          Документация ↗
        </a>
      </div>
      <div className="sf-tools" role="group" aria-label="Запросы к API эмитента">
        {reads.map((r, i) => (
          <button key={r.path} aria-pressed={active === i} onClick={() => select(i)}>
            {r.title}
          </button>
        ))}
      </div>
      <p>
        <code>GET /api/v1{path}</code>
        {[1, 2].includes(active) && ' · первые 5 записей'}
      </p>
      <IssuerPreview.Provider value={demo}>
        <View key={revision + '-' + active + '-' + demo} />
      </IssuerPreview.Provider>
    </section>
  );
}
