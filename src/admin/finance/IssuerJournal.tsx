import { useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';
import type { journalStatus } from '../../finance/issuers/journal';

type Report = Awaited<ReturnType<typeof journalStatus>>;
const path = '/surf-finance/issuer/journal';
const usd = new Intl.NumberFormat('en-US', {
  currency: 'USD',
  style: 'currency',
});
const money = (cents: number) => usd.format(cents / 100);

export function IssuerJournal() {
  const { get, post } = useFetchClient();
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [after, setAfter] = useState(0);

  async function refresh(cursor = 0, checkId?: number) {
    setBusy(true);
    setMessage('');
    try {
      if (checkId !== undefined) {
        const { data } = await post<{ state: string }>(
          path + '/' + checkId + '/reconcile',
          {},
        );
        const outcome =
          data.state === 'credited'
            ? 'Зачислено'
            : data.state === 'failed'
              ? 'Отклонено'
              : 'Ожидает подтверждения';
        setMessage('Операция №' + checkId + '. ' + outcome + '.');
      }
      const { data } = await get<Report>(path + '?after=' + cursor);
      setAfter(cursor);
      setReport(data);
    } catch {
      setReport(undefined);
      setMessage(
        'Статус не подтверждён. Обновите журнал. Повторное пополнение не отправлялось.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      onToggle={(event) => {
        if (event.currentTarget.open && !busy) void refresh();
      }}
    >
      <summary>Журнал тестовых пополнений</summary>
      <p>
        Только тестовая среда. Лимит общий для всех эмитентов. Сверка
        запрашивает статус перевода без повторного пополнения.
      </p>
      <div className="sf-tools">
        <button type="button" disabled={busy} onClick={() => refresh()}>
          Обновить
        </button>
        {report && <span>За {report.day} UTC</span>}
      </div>
      <p role="status">{busy ? 'Загрузка…' : message}</p>
      {report && (
        <>
          {report.legacyLocks > 0 && (
            <p role="alert">
              Новые пополнения приостановлены. Старых операций для сверки —{' '}
              {report.legacyLocks}.
            </p>
          )}
          <div className="sf-issuer-results">
            <dl>
              <div>
                <dt>Дневной лимит</dt>
                <dd>{money(report.limitCents)}</dd>
              </div>
              <div>
                <dt>В резерве со всех дат</dt>
                <dd>{money(report.reservedCents)}</dd>
              </div>
              <div>
                <dt>Доступно по лимиту</dt>
                <dd>{money(report.availableCents)}</dd>
              </div>
            </dl>
            <dl>
              <div>
                <dt>Сумма до комиссии</dt>
                <dd>{money(report.creditedGrossCents)}</dd>
              </div>
              <div>
                <dt>Комиссии эмитентов</dt>
                <dd>{money(report.feeCents)}</dd>
              </div>
              <div>
                <dt>Зачислено на карты</dt>
                <dd>{money(report.creditedNetCents)}</dd>
              </div>
              <div>
                <dt>Снято с резерва при отказе</dt>
                <dd>{money(report.releasedCents)}</dd>
              </div>
            </dl>
          </div>
          {report.pending.length > 0 && (
            <div className="sf-scroll">
              <table>
                <caption>Открытые резервы</caption>
                <thead>
                  <tr>
                    <th>Операция</th>
                    <th>Дата UTC</th>
                    <th>Эмитент</th>
                    <th>Сумма</th>
                    <th>Сверка</th>
                  </tr>
                </thead>
                <tbody>
                  {report.pending.map((row) => (
                    <tr key={row.id}>
                      <td>№{row.id}</td>
                      <td>{row.day ?? 'До запуска'}</td>
                      <td>{row.provider}</td>
                      <td>
                        {row.grossCents === null
                          ? 'Неизвестна'
                          : money(row.grossCents)}
                      </td>
                      <td>
                        {row.canCheck ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => refresh(after, row.id)}
                          >
                            Проверить статус
                          </button>
                        ) : (
                          'Ручная проверка'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {report.next !== null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => refresh(report.next!)}
            >
              Следующие резервы
            </button>
          )}
          {after > 0 && (
            <button type="button" disabled={busy} onClick={() => refresh()}>
              К началу
            </button>
          )}
        </>
      )}
    </details>
  );
}
