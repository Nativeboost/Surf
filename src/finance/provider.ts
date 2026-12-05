const samples = {
  balance: { currency: 'USDT', balance: 2475, pending_deposits: 125, cards_active: 2, cards_total_balance: 410 },
  cards: { data: [
    { id: 'demo-1', network: 'visa', last4: '0041', status: 'active', balance: 260 },
    { id: 'demo-2', network: 'mastercard', last4: '0042', status: 'active', balance: 150 },
  ] },
  transactions: { data: [
    { id: 'demo-t2', created_at: '2026-12-02T14:20:00Z', merchant: { name: 'Demo software' }, type: 'settlement', currency: 'USD', amount: 24 },
    { id: 'demo-t1', created_at: '2026-12-01T09:15:00Z', merchant: { name: 'Demo hosting' }, type: 'refund', currency: 'USD', amount: 8.5 },
  ] },
};

const paths = {
  balance: 'wallet/balance',
  cards: 'cards?page=1&per_page=5',
  transactions: 'transactions?page=1&per_page=5',
};
export type Resource = keyof typeof paths;

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid object');
  return value as Record<string, unknown>;
}
function string(value: unknown) {
  if (typeof value !== 'string' || !value.trim()) throw new Error('Invalid text');
  return value;
}
function number(value: unknown) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Invalid number');
  return value;
}

// Only return fields rendered by the dashboard. Never forward a raw issuer response.
function project(resource: Resource, payload: unknown) {
  const value = record(payload);
  if (resource === 'balance') return {
    currency: string(value.currency), balance: number(value.balance),
    pending: number(value.pending_deposits), active: number(value.cards_active),
    cardBalance: number(value.cards_total_balance),
  };
  if (!Array.isArray(value.data)) throw new Error('Invalid list');
  return value.data.slice(0, 5).map((item: unknown) => {
    const row = record(item);
    if (resource === 'cards') {
      const last4 = string(row.last4);
      if (!/^\d{4}$/.test(last4)) throw new Error('Invalid card suffix');
      return { id: string(row.id), network: string(row.network), last4,
        status: string(row.status), balance: number(row.balance) };
    }
    if (!Number.isFinite(Date.parse(string(row.created_at)))) throw new Error('Invalid transaction date');
    return { id: string(row.id), merchant: string(record(row.merchant).name),
      type: string(row.type), date: string(row.created_at), currency: string(row.currency),
      amount: number(row.amount) };
  });
}

export async function readProvider(resource: Resource) {
  if (process.env.SURF_PROVIDER_MODE !== 'live') {
    return { source: 'demo', data: project(resource, samples[resource]) };
  }
  const token = process.env.SURF_PROVIDER_TOKEN;
  if (!token) throw new Error('Provider credential missing');
  const response = await fetch('https://usdtcryptocard.com/api/v1/' + paths[resource], {
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
    redirect: 'error', signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error('Provider returned ' + response.status);
  return { source: 'provider', data: project(resource, await response.json()) };
}
