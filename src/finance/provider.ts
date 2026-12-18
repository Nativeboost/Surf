import { adapterFor, providerId } from './issuers/registry';
import { project } from './issuers/usdtcryptocard';
import type { Resource } from './issuers/contract';
export type { Resource } from './issuers/contract';
const samples = {
  bins: {
    data: [
      {
        id: '900001',
        network: 'visa',
        category: 'demo',
        apple_pay: true,
        google_pay: false,
        '3ds': true,
      },
      {
        id: '900002',
        network: 'mastercard',
        category: 'demo',
        apple_pay: false,
        google_pay: true,
        '3ds': true,
      },
    ],
  },
  balance: {
    currency: 'USDT',
    balance: 2475,
    pending_deposits: 125,
    cards_active: 2,
    cards_total_balance: 410,
  },
  cards: {
    data: [
      {
        id: 'demo-1',
        network: 'visa',
        last4: '0041',
        status: 'active',
        balance: 260,
      },
      {
        id: 'demo-2',
        network: 'mastercard',
        last4: '0042',
        status: 'active',
        balance: 150,
      },
    ],
  },
  transactions: {
    data: [
      {
        id: 'demo-t2',
        created_at: '2026-12-02T14:20:00Z',
        merchant: { name: 'Demo software' },
        type: 'settlement',
        currency: 'USD',
        amount: 24,
      },
      {
        id: 'demo-t1',
        created_at: '2026-12-01T09:15:00Z',
        merchant: { name: 'Demo hosting' },
        type: 'refund',
        currency: 'USD',
        amount: 8.5,
      },
    ],
  },
};

export async function readProvider(
  resource: Resource,
  preview = false,
  cardId?: string,
) {
  const mode = process.env.SURF_PROVIDER_MODE ?? 'demo';
  if (preview || mode === 'demo')
    return { source: 'demo', data: project(resource, samples[resource]) };
  if (mode !== 'live' && mode !== 'sandbox')
    throw new Error('Unknown provider mode');
  const provider = providerId(process.env.SURF_PROVIDER ?? 'usdtcryptocard');
  const adapter = adapterFor(provider, mode);
  const source = mode === 'sandbox' ? 'sandbox' : 'provider';
  const packet = { source, provider };
  switch (resource) {
    case 'balance':
      return { ...packet, data: await adapter.balance() };
    case 'cards':
      return { ...packet, data: await adapter.cards() };
    case 'bins':
      return adapter.bins
        ? { ...packet, data: await adapter.bins() }
        : { ...packet, unsupported: true, data: [] };
    case 'transactions':
      if (adapter.transactionsScope === 'card' && !cardId)
        return { ...packet, selectCard: true, data: [] };
      return {
        ...packet,
        selectCard: adapter.transactionsScope === 'card',
        data: await adapter.transactions(cardId),
      };
    default:
      throw new Error('Unknown issuer resource');
  }
}
