import { adapterFor, defaultIssuer } from './issuers/registry';
import { readReport } from './issuers/reports';
import type { Resource, Resources } from './issuers/contract';
export type { Resource } from './issuers/contract';
const samples: Resources = {
  bins: [
    {
      id: '900001',
      network: 'visa',
      category: 'demo',
      applePay: true,
      googlePay: false,
      threeDS: true,
    },
    {
      id: '900002',
      network: 'mastercard',
      category: 'demo',
      applePay: false,
      googlePay: true,
      threeDS: true,
    },
  ],
  balance: {
    currency: 'USDT',
    balance: 2475,
    pending: 125,
    active: 2,
    cardBalance: 410,
  },
  cards: [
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
  transactions: [
    {
      id: 'demo-t2',
      date: '2026-12-02T14:20:00Z',
      merchant: 'Demo software',
      type: 'settlement',
      currency: 'USD',
      amount: 24,
    },
    {
      id: 'demo-t1',
      date: '2026-12-01T09:15:00Z',
      merchant: 'Demo hosting',
      type: 'refund',
      currency: 'USD',
      amount: 8.5,
    },
  ],
};

export async function readProvider(
  resource: Resource,
  preview = false,
  cardId?: string,
) {
  if (!Object.hasOwn(samples, resource))
    throw new Error('Unknown issuer resource');
  const mode = process.env.SURF_PROVIDER_MODE ?? 'demo';
  if (preview || mode === 'demo')
    return { source: 'demo', data: structuredClone(samples[resource]) };
  if (mode !== 'live' && mode !== 'sandbox')
    throw new Error('Unknown provider mode');
  const provider = defaultIssuer();
  const adapter = adapterFor(provider, mode);
  const source = mode === 'sandbox' ? 'sandbox' : 'provider';
  return { source, provider, ...(await readReport(adapter, resource, cardId)) };
}
