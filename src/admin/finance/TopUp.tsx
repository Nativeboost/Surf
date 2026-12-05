import { useState } from 'react';
import { Link } from 'react-router-dom';
import { paymentLabels, quoteTopUp, usdtCents, type tariffs } from '../../finance/top-up';

export type AdminTariff = {
  purpose: keyof typeof tariffs;
  documentId?: string;
  retailBps: number;
  costBps: number;
};
const money = (cents: bigint) =>
  '$' + (cents / 100n).toLocaleString('en-US') + '.' + String(cents % 100n).padStart(2, '0');

export function TopUp({ rates }: { rates: AdminTariff[] }) {
  const [selection, setSelection] = useState('virtual_top_up_v1');
  const [amount, setAmount] = useState('1000');
  const rate = rates.find((t) => t.purpose === selection) ?? rates[0];
  const gross = /^\d{1,12}(?:[.,]\d{1,6})?$/.test(amount) ? usdtCents(amount.replace(',', '.')) : null;
  const quote = rate && gross !== null && gross > 0n ? quoteTopUp(gross, rate.retailBps, rate.costBps) : null;
  return (
    <section className="sf-card sf-topup">
      <h2>Расчёт Top up</h2>
      {rate ? (
        <>
          <div className="sf-filters">
            <label>
              Продукт{' '}
              <select value={rate.purpose} onChange={(e) => setSelection(e.target.value)}>
                {rates.map((t) => (
                  <option key={t.purpose} value={t.purpose}>
                    {paymentLabels[t.purpose]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Сумма в USDT{' '}
              <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
          </div>
          <p>
            Комиссия клиента {rate.retailBps / 100}% · Себестоимость {rate.costBps / 100}% · Доля Surf{' '}
            {(rate.retailBps - rate.costBps) / 100}%
          </p>
          {quote ? (
            <dl>
              {(
                [
                  ['Комиссия клиента', quote.fee],
                  ['На карту · amount для API', quote.card],
                  ['Себестоимость провайдера', quote.cost],
                  ['Всего требуется у провайдера', quote.issuer],
                  ['Доля Surf для Trust Wallet', quote.margin],
                ] as const
              ).map(([label, cents]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{money(cents)}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p>Введите положительную сумму, до шести знаков после запятой.</p>
          )}
          <small>Расчёт по тарифу. Фактические зачисления отражаются в журнале.</small>
          {rate.documentId && (
            <p>
              <Link
                to={'/content-manager/collection-types/api::card-product.card-product/' + rate.documentId}
              >
                Изменить комиссию продукта ↗
              </Link>{' '}
              · поле topUpFeePercent
            </p>
          )}
        </>
      ) : (
        <p>Добавьте в каталог Virtual Card или Apple &amp; Google Pay.</p>
      )}
    </section>
  );
}
