import { IssuerJournal } from './IssuerJournal';
import { FundingPreview } from './FundingPreview';
import { useState } from 'react';
import { IssuerActions } from './IssuerActions';
import { Balance, Bins, Cards, IssuerPreview, Transactions } from './Widgets';
import { issuerOperations, type IssuerOp } from '../../finance/issuer-sandbox';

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
  const legacy = Object.prototype.hasOwnProperty.call(widgets, op);
  const liveWidget = !demo && !preview && legacy;
  const View = widgets[op as keyof typeof widgets];
  const info = issuerOperations.find(([id]) => id === op)!;
  return (
    <section
      className="sf-card sf-issuer"
      id="issuer-api"
      aria-label="API эмитента"
    >
      <div className="sf-heading">
        <h2>API эмитента</h2>
        <a
          href="https://usdtcryptocard.com/en/api-docs"
          target="_blank"
          rel="noreferrer"
        >
          USDT Crypto Card ↗
        </a>
        <a href="https://izipay.me/api-docs/" target="_blank" rel="noreferrer">IZIPAY Business ↗</a>
      </div>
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
      {!liveWidget && <p>
        Демо · <code>
          {info[2]} /api/v1{info[3]}
        </code>
      </p>}
      {liveWidget && (
        <IssuerPreview.Provider value={false}>
          <View key={revision + '-' + op} />
        </IssuerPreview.Provider>
      )}
      {legacy && !demo && (
        <button type="button" onClick={() => setPreview((v) => !v)}>
          {preview ? 'Вернуться к данным виджета' : 'Проверить запрос в демо'}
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
