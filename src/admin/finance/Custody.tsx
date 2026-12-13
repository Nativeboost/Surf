import { useEffect, useState } from 'react';
import { useFetchClient } from '@strapi/strapi/admin';

type AlertStatus = 'supported' | 'unsupported' | 'noToken' | 'unavailable';
type Row = { chain: string; asset: string; token: string; addresses: string[]; alerts: AlertStatus };
const networkLabels: Record<string, string> = { BNB: 'BNB Smart Chain', ARBITRUM: 'Arbitrum One' };
const tokenLabels: Record<string, string> = { BNB: 'USDT · Binance-Peg BSC-USD', ARBITRUM: 'USDT0', BASE:'Bridged USDT' };
const alerts = {
  supported: 'Поддерживаются',
  unsupported: 'Нет в каталоге',
  noToken: 'Нет подключения',
  unavailable: 'Ошибка запроса',
};
const importNetworks = ['BNB', 'ETHEREUM', 'SOLANA', 'ARBITRUM', 'TRON', 'BASE'] as const;

export function Custody({ revision, onImport }: { revision: number; onImport: () => void }) {
  const { get, post } = useFetchClient();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const addresses = Object.fromEntries(
      Object.entries(draft)
        .map(([chain, address]) => [chain, address.trim()])
        .filter(([, address]) => address)
    );
    if (saving || !Object.keys(addresses).length) return;
    setSaving(true);
    setMessage('');
    try {
      const { data } = await post<{ created: number; existing: number }>(
        '/surf-finance/custody/import',
        { addresses }
      );
      setMessage('Добавлено: ' + data.created + ' · Уже сохранено: ' + data.existing);
      setDraft({});
      onImport();
    } catch (error) {
      const reason = (error as { response?: { data?: { error?: { message?: string } } } }).response?.data
        ?.error?.message;
      setMessage(reason || 'Не удалось сохранить адреса. Проверьте поля и повторите попытку.');
    } finally {
      setSaving(false);
    }
  }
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
        Введите публичные адреса из раздела Receive в Trust Wallet. Столбец Tatum показывает поддержку
        уведомлений для выбранной сети.
      </p>
      <details className="sf-receive-import">
        <summary>Импорт адресов USDT</summary>
        <form onSubmit={save}>
          {importNetworks.map((network) => (
            <label key={network}>
              {networkLabels[network] ?? network}
              <input
                type="text"
                aria-label={'Адрес USDT ' + network}
                maxLength={100}
                autoComplete="off"
                spellCheck={false}
                value={draft[network] ?? ''}
                onChange={(event) => setDraft({ ...draft, [network]: event.target.value })}
              />
            </label>
          ))}
          <button type="submit" disabled={saving || !Object.values(draft).some((value) => value.trim())}>
            {saving ? 'Сохранение…' : 'Сохранить адреса'}
          </button>
        </form>
        <p role="status">{message}</p>
      </details>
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
                  <td>{networkLabels[r.chain] ?? r.chain}</td>
                  <td>{r.asset === 'USDT' ? (tokenLabels[r.chain] ?? r.asset) : r.asset}</td>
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
