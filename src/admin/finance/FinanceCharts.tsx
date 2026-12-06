import { useState } from 'react';

const series = { sale: 'Оплата карт', topUp: 'Поступления Top up', funded: 'Зачисления на карты', margin: 'Доля Surf' };
type Series = keyof typeof series;
type Day = Record<Series, string> & { day: string };
export type ChartData = { daily: Day[]; networks: { name: string; count: number }[] };
const tickLabel = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumFractionDigits: 1 });
const shortDate = (d: string) => d.slice(8) + '.' + d.slice(5, 7);

export function FinanceCharts({ data }: { data: ChartData }) {
  const [metric, setMetric] = useState<Series>('topUp');
  const [focus, setFocus] = useState<number | null>(null);
  const { daily, networks } = data;
  const total = networks.reduce((n, r) => n + r.count, 0);
  const values = daily.map((d) => Number(d[metric]));
  const peak = Math.max(1, ...values);
  const posX = (i: number) => 45 + (610 * i) / Math.max(1, daily.length - 1);
  const posY = (n: number) => 132 - (112 * n) / peak;
  const points = values.map((v, i) => posX(i) + ',' + posY(v)).join(' ');
  const selected = Math.min(focus ?? Math.max(0, values.indexOf(Math.max(...values))), daily.length - 1);
  const point = daily[selected];
  return (
    <section className="sf-charts" aria-label="Аналитика поступлений">
      <article className="sf-card">
        <div className="sf-heading">
          <h2>Динамика по дням</h2>
          <select
            aria-label="Показатель графика"
            value={metric}
            onChange={(e) => setMetric(e.target.value as Series)}
          >
            {(Object.keys(series) as Series[]).map((k) => (
              <option value={k} key={k}>
                {series[k]}
              </option>
            ))}
          </select>
        </div>
        <small>USD · по дате регистрации депозита, UTC</small>
        {total && point ? (
          <>
            <svg
              className="sf-plot"
              viewBox="0 0 672 150"
              role="img"
              aria-label={series[metric] + ' по дням в USD'}
              onPointerMove={(e) => {
                const box = e.currentTarget.getBoundingClientRect();
                const x = ((e.clientX - box.left) * 672) / box.width;
                setFocus(
                  Math.max(
                    0,
                    Math.min(daily.length - 1, Math.round(((x - 45) / 610) * (daily.length - 1)))
                  )
                );
              }}
            >
              {[0, 0.5, 1].map((f) => (
                <g key={f}>
                  <line
                    x1={45}
                    x2={655}
                    y1={posY(peak * f)}
                    y2={posY(peak * f)}
                    stroke="#ddddea"
                    strokeDasharray="3 4"
                  />
                  <text x="39" y={posY(peak * f) + 4} textAnchor="end">
                    {tickLabel.format(peak * f)}
                  </text>
                </g>
              ))}
              <polygon points={'45,132 ' + points + ' 655,132'} fill="#6857dc" opacity=".12" />
              <polyline
                points={points}
                fill="none"
                stroke="#6151cf"
                strokeWidth="2.8"
                strokeLinejoin="round"
              />
              <circle cx={posX(selected)} cy={posY(values[selected])} r="4" fill="#5544ca" />
            </svg>
            <div className="sf-chart-readout">
              <small>{shortDate(daily[0].day)}</small>
              <label>
                <select
                  aria-label="Дата на графике"
                  value={selected}
                  onChange={(e) => setFocus(Number(e.target.value))}
                >
                  {daily.map((d, i) => (
                    <option value={i} key={d.day}>
                      {shortDate(d.day)}
                    </option>
                  ))}
                </select>{' '}
                <strong>{point[metric]} USD</strong>
              </label>
              <small>{shortDate(daily[daily.length - 1].day)}</small>
            </div>
          </>
        ) : (
          <p className="sf-chart-empty">За выбранный период поступлений нет.</p>
        )}
      </article>
      <article className="sf-card">
        <h2>Депозиты по сетям</h2>
        <small>Количество · все статусы</small>
        {total ? (
          <ul className="sf-networks">
            {networks.map((n) => (
              <li key={n.name}>
                <div>
                  <strong>{n.name}</strong>
                  <span>
                    {n.count} · {Math.round((n.count * 100) / total)}%
                  </span>
                </div>
                <progress value={n.count} max={total} aria-label={n.name} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="sf-chart-empty">За выбранный период поступлений нет.</p>
        )}
      </article>
    </section>
  );
}
