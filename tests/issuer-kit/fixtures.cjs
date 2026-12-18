const { candidate } = require('../../dist/tests/issuer-kit/candidate');
const { adapterFor } = require('../../dist/src/finance/issuers/registry');

// The same USD scenario in three wire formats. These markers must never
// appear in dashboard projections or diagnostics.
const privateFields = {
  pan: 'private-pan',
  cvv: 'private-cvv',
  email: 'private-email',
};
const at = '2026-03-04T05:06:07Z';

function sample() {
  return {
    account: { currency: 'USD', available_minor: 12345, ...privateFields },
    cards: [
      {
        ref: 'card_A',
        currency: 'USD',
        scheme: 'mastercard',
        suffix: '0042',
        state: 'locked',
        available_minor: 701,
        ...privateFields,
      },
    ],
    activity: {
      card: 'card_A',
      entries: [
        {
          ref: 'tx_1',
          description: 'Cafe',
          signed_minor: -109,
          currency: 'USD',
          at,
          kind: 'purchase',
          ...privateFields,
        },
      ],
    },
  };
}

const fixtures = [
  {
    id: 'candidate',
    mode: 'sandbox',
    scope: 'card',
    create: () => candidate(sample()),
    routes: {},
    totals: { active: null, pending: null, cardBalance: null },
  },
  {
    id: 'izipay',
    mode: 'live',
    scope: 'card',
    create: () => adapterFor('izipay', 'live'),
    totals: { active: null, pending: null, cardBalance: null, issued: 1 },
    transaction: { status: 'approved' },
    routes: {
      'https://izipay.me/api/v1/balance': {
        success: true,
        data: {
          sandbox: false,
          account_balance: { balance_usd: 123.45 },
          cards_stats: { issued: 1 },
          ...privateFields,
        },
      },
      'https://izipay.me/api/v1/cards?status=issued&page=1&limit=5': {
        success: true,
        data: {
          cards: [
            {
              card_id: 'card_A',
              brand: 'mastercard',
              last4: '0042',
              issue_status: 'issued',
              is_frozen: true,
              balance: 7.01,
              ...privateFields,
            },
          ],
        },
      },
      'https://izipay.me/api/v1/cards/card_A/transactions?limit=5&offset=0': {
        success: true,
        data: {
          card_id: 'card_A',
          transactions: [
            {
              id: 'tx_1',
              merchant: 'Cafe',
              amount: -1.09,
              currency: 'USD',
              date: '2026-03-04 05:06:07',
              type: 'purchase',
              status: 'approved',
              ...privateFields,
            },
          ],
        },
      },
    },
  },
  {
    id: 'usdtcryptocard',
    mode: 'live',
    scope: 'account',
    create: () => adapterFor('usdtcryptocard', 'live'),
    totals: { pending: 0, active: 0, cardBalance: 7.01 },
    routes: {
      'https://usdtcryptocard.com/api/v1/wallet/balance': {
        balance: 123.45,
        currency: 'USD',
        pending_deposits: 0,
        cards_active: 0,
        cards_total_balance: 7.01,
        ...privateFields,
      },
      'https://usdtcryptocard.com/api/v1/cards?page=1&per_page=5': {
        data: [
          {
            id: 'card_A',
            network: 'mastercard',
            last4: '0042',
            status: 'frozen',
            balance: 7.01,
            ...privateFields,
          },
        ],
      },
      'https://usdtcryptocard.com/api/v1/transactions?page=1&per_page=5': {
        data: [
          {
            id: 'tx_1',
            merchant: { name: 'Cafe' },
            amount: -1.09,
            currency: 'USD',
            created_at: at,
            type: 'purchase',
            ...privateFields,
          },
        ],
      },
    },
  },
];

module.exports = { fixtures, sample };
