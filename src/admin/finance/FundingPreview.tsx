import { useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import type { fundingPreview } from '../../finance/funding-simulation';

const usd = new Intl.NumberFormat('en-US', {
  currency: 'USD',
  style: 'currency',
});
const money = (cents: number) => usd.format(cents / 100);
type History = ReturnType<typeof fundingPreview>;
export function FundingPreview() {
  const { post } = useFetchClient();
  const [rows, setRows] = useState<History>([]);
  const [day, setDay] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const result = rows[day];
  return (
    <details>
      <summary>Дневной лимит · симуляция Flex+ и Business</summary>
      <p>
        Демо на 10 дней без реальных переводов. Суммы после комиссий в USD при
        условном курсе 1 USDT = 1 USD. Общий лимит включает остатки у обоих
        эмитентов и неподтверждённые переводы.
      </p>
      <form
        onChange={() => setRows([])}
        onSubmit={async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.currentTarget));
          setBusy(true);
          setError('');
          setRows([]);
          try {
            const { data } = await post<History>(
              '/surf-finance/issuer/funding-preview',
              values,
            );
            setRows(data);
            setDay(0);
          } catch {
            setError('Проверьте суммы и повторите расчёт.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy} className="sf-tools">
          {Object.entries({
            flex: ['Flex+', 60000],
            business: ['Business', 40000],
            cap: ['Лимит', 10000],
            spend: ['Расход в день', 10000],
          }).map(([name, [label, value]]) => (
            <label key={name}>
              {label}
              <br />
              <input
                required
                type="number"
                name={name}
                min={name === 'cap' ? 0.01 : 0}
                max={9999999}
                step="0.01"
                defaultValue={value}
              />
            </label>
          ))}
          <label>
            Сценарий Business
            <br />
            <select name="scenario">
              <option value="normal">AML пройден</option>
              <option value="pending">Ожидание проверки AML</option>
              <option value="sanctions">Санкции при риске 0%</option>
              <option value="risk">Риск 60%</option>
              <option value="timeout">Нет подтверждения</option>
              <option value="declined">Отказ эмитента</option>
            </select>
          </label>
          <button>Рассчитать</button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          <label>
            День {result.day} из 10{' '}
            <input
              type="range"
              min="1"
              max="10"
              value={result.day}
              onChange={(event) => setDay(+event.target.value - 1)}
            />
          </label>
          <p>
            В общем кошельке после распределения {money(result.treasury)}.
            Балансы на конец дня.
          </p>
          <div className="sf-issuer-results">
            {result.balances.map((row) => (
              <dl key={row.card}>
                <div>
                  <dt>{row.provider}</dt>
                  <dd>{row.customer}</dd>
                </div>
                <div>
                  <dt>Общий баланс клиента</dt>
                  <dd>{money(row.total)}</dd>
                </div>
                <div>
                  <dt>Доступно на карте</dt>
                  <dd>{money(row.available)}</dd>
                </div>
                <div>
                  <dt>Резерв клиента</dt>
                  <dd>{money(row.reserve)}</dd>
                </div>
                <div>
                  <dt>В пути</dt>
                  <dd>{money(row.inTransit)}</dd>
                </div>
                <div>
                  <dt>Удержано AML</dt>
                  <dd>{money(row.held)}</dd>
                </div>
                <div>
                  <dt>Пополнение за день</dt>
                  <dd>
                    {row.operation.outcome === 'declined'
                      ? 'Отказ'
                      : row.operation.outcome === 'unknown'
                        ? 'Сверить вручную'
                        : money(row.operation.cents)}
                  </dd>
                </div>
                <div>
                  <dt>Потрачено за день</dt>
                  <dd>{money(row.today)}</dd>
                </div>
              </dl>
            ))}
          </div>
        </>
      )}
    </details>
  );
}
