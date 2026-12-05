import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';

type AlertStatus = 'supported' | 'unsupported' | 'noToken' | 'unavailable';
type Row = { chain: string; asset: string; token: string; addresses: string[]; alerts: AlertStatus };
const alerts = {
  supported: 'Поддерживаются',
  unsupported: 'Нет в каталоге',
  noToken: 'Нет подключения',
  unavailable: 'Ошибка запроса',
};
export function Custody({ revision }: { revision: number }) {
  const { get } = useFetchClient();
  const [rows, setRows] = useState<Row[]>(),
    [failed, setFailed] = useState(false);
  useEffect(() => {
    const ctrl = new AbortController();
    setRows(undefined);
    setFailed(false);
    get<Row[]>('/surf-finance/custody', { signal: ctrl.signal })
      .then(({ data }) => {
        if (!ctrl.signal.aborted) setRows(data);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => ctrl.abort();
  }, [get, revision]);
  return (
    <section className="sf-card">
      <h2>Trust Wallet · адреса приёма</h2>
      <p>
        Добавьте пул с источником trust_wallet и публичным адресом из раздела Receive. В колонке Tatum
        показана доступность типа уведомления, а не наличие подписки.
      </p>
      {rows ? (
        <div className="sf-scroll">
          <table>
            <thead>
              <tr>
                {['Сеть', 'Актив', 'Адрес приёма', 'Контракт / Mint', 'Tatum'].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.chain + r.asset}>
                  <td>{r.chain}</td>
                  <td>{r.asset}</td>
                  <td title={r.addresses.join(', ')}>{r.addresses.join(', ') || 'Ожидает адрес'}</td>
                  <td title={r.token}>{r.token}</td>
                  <td>{alerts[r.alerts]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status">{failed ? 'Не удалось загрузить настройки.' : 'Загрузка…'}</p>
      )}
    </section>
  );
}
