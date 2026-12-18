import {
  identifier,
  number,
  record,
  requestJson,
  requireValue,
  requisites,
  text as string,
  type IssuerAdapter,
  type Resource,
  type Resources,
} from './contract';

const paths = {
  bins: 'bins',
  balance: 'wallet/balance',
  cards: 'cards?page=1&per_page=5',
  transactions: 'transactions?page=1&per_page=5',
};

// Only return fields rendered by the dashboard. Never forward a raw issuer response.
export function project<K extends Resource>(
  resource: K,
  payload: unknown,
): Resources[K];
export function project(resource: Resource, payload: unknown) {
  const value = record(payload);
  if (resource === 'balance')
    return {
      currency: string(value.currency),
      balance: number(value.balance),
      pending: number(value.pending_deposits),
      active: number(value.cards_active),
      cardBalance: number(value.cards_total_balance),
    };
  if (!Array.isArray(value.data)) throw new Error('Invalid list');
  const items = resource === 'bins' ? value.data : value.data.slice(0, 5);
  return items.map((item: unknown) => {
    const row = record(item);
    if (resource === 'bins') {
      const id = string(row.id);
      if (
        !/^\d{6,8}$/.test(id) ||
        typeof row.apple_pay !== 'boolean' ||
        typeof row.google_pay !== 'boolean' ||
        typeof row['3ds'] !== 'boolean'
      )
        throw new Error('Invalid BIN');
      return {
        id,
        network: string(row.network),
        category: string(row.category),
        applePay: row.apple_pay,
        googlePay: row.google_pay,
        threeDS: row['3ds'],
      };
    }
    if (resource === 'cards') {
      const last4 = string(row.last4);
      if (!/^\d{4}$/.test(last4)) throw new Error('Invalid card suffix');
      return {
        id: string(row.id),
        network: string(row.network),
        last4,
        status: string(row.status),
        balance: number(row.balance),
      };
    }
    if (!Number.isFinite(Date.parse(string(row.created_at))))
      throw new Error('Invalid transaction date');
    return {
      id: string(row.id),
      merchant: string(record(row.merchant).name),
      type: string(row.type),
      date: string(row.created_at),
      currency: string(row.currency),
      amount: number(row.amount),
    };
  });
}

export function usdtCryptoCard(): IssuerAdapter {
  const get = (path: string, pilot = false) => {
    const token = pilot
      ? process.env.SURF_ISSUER_PILOT_TOKEN
      : process.env.SURF_PROVIDER_TOKEN;
    if (!token) throw new Error('Provider credential missing');
    return requestJson('https://usdtcryptocard.com/api/v1/' + path, {
      Authorization: 'Bearer ' + token,
    });
  };
  const read = async <K extends Resource>(resource: K): Promise<Resources[K]> =>
    project(resource, await get(paths[resource]));
  return {
    id: 'usdtcryptocard',
    mode: 'live',
    transactionsScope: 'account',
    reportingConfigured: () => Boolean(process.env.SURF_PROVIDER_TOKEN?.trim()),
    balance: () => read('balance'),
    cards: () => read('cards'),
    bins: () => read('bins'),
    transactions: () => read('transactions'),
    async inspect(binding) {
      const path = 'cards/' + identifier(binding.id);
      const card = await get(path, true);
      const status = card.status;
      requireValue(
        card.id === binding.id &&
          card.label === binding.reference &&
          binding.bin &&
          card.bin_id === binding.bin &&
          card.last4 === binding.last4 &&
          string(card.network).toLowerCase() === binding.network &&
          (status === 'active' ||
            status === 'frozen' ||
            status === 'terminated'),
      );
      return {
        status,
        async reveal() {
          requireValue(status === 'active');
          const details = await get(path + '/details', true);
          requireValue(details.id === binding.id);
          return requisites(
            binding,
            details.pan,
            details.cvv,
            details.exp_month,
            details.exp_year,
          );
        },
      };
    },
  };
}
