import { tariffs, quoteTopUp } from './top-up';

// Requests are assembled locally. This sandbox has no issuer transport or credentials.
export class IssuerDemoError extends Error {}

export const issuerOperations = [
  ['bins', 'BIN-каталог и поддержка кошельков', 'GET', '/bins'],
  ['issue', 'Выпуск карты', 'POST', '/cards'],
  ['cards', 'Список карт', 'GET', '/cards'],
  ['card', 'Баланс и статус карты', 'GET', '/cards/{card_id}'],
  ['details', 'Реквизиты карты', 'GET', '/cards/{card_id}/details'],
  ['freeze', 'Заморозить', 'POST', '/cards/{card_id}/freeze'],
  ['unfreeze', 'Разморозить', 'POST', '/cards/{card_id}/unfreeze'],
  ['close', 'Закрыть карту', 'DELETE', '/cards/{card_id}'],
  ['fund', 'Пополнить карту', 'POST', '/cards/{card_id}/fund'],
  ['withdraw', 'Вернуть остаток эмитенту', 'POST', '/cards/{card_id}/withdraw'],
  ['transactions', 'История по карте', 'GET', '/transactions'],
  ['balance', 'Баланс аккаунта эмитента', 'GET', '/wallet/balance'],
  ['deposit', 'Депозитный адрес эмитента', 'GET', '/wallet/deposit-address'],
  ['threeDS', 'Проверки покупок 3DS', 'GET', '/3ds'],
  ['webhooks', 'Подписка на события', 'POST', '/webhooks'],
] as const;
export type IssuerOp = (typeof issuerOperations)[number][0];
type Card = {
  id: string;
  name: string;
  last4: string;
  status: string;
  cents: number;
  product: 'virtual' | 'apple';
};
type State = {
  cards: Card[];
  wallet: number;
  subscribed: boolean;
  activity: {
    card_id: string;
    type: string;
    amount: number;
    merchant: string;
  }[];
};
type Command = {
  op: IssuerOp;
  cardId?: string;
  amount?: string;
  product?: 'virtual' | 'apple';
  type?: string;
  page?: number;
};
export const issuerEvents = [
  'card.created',
  'card.frozen',
  'card.unfrozen',
  'card.terminated',
  'card.funded',
  'transaction.authorized',
  'transaction.settled',
  'transaction.declined',
  'transaction.refunded',
  '3ds.challenge',
  'deposit.pending',
  'deposit.confirmed',
];
export const writes = [
  'issue',
  'freeze',
  'unfreeze',
  'close',
  'fund',
  'withdraw',
  'webhooks',
];
const types = ['authorization', 'settlement', 'refund', 'decline'];
export const sandboxBins = [
  {
    id: '900001',
    network: 'visa',
    category: 'virtual',
    apple_pay: false,
    google_pay: false,
    '3ds': true,
  },
  {
    id: '900002',
    network: 'visa',
    category: 'wallet',
    apple_pay: true,
    google_pay: true,
    '3ds': true,
  },
];
function initial(): State {
  const cards: Card[] = [
    {
      id: 'demo-3721',
      name: 'Online purchases',
      last4: '3721',
      status: 'active',
      cents: 21856,
      product: 'virtual',
    },
    {
      id: 'demo-6048',
      name: 'Subscriptions',
      last4: '6048',
      status: 'active',
      cents: 124000,
      product: 'apple',
    },
    {
      id: 'demo-8152',
      name: 'Advertising',
      last4: '8152',
      status: 'active',
      cents: 350000,
      product: 'virtual',
    },
    {
      id: 'demo-2963',
      name: 'Travel',
      last4: '2963',
      status: 'active',
      cents: 89042,
      product: 'apple',
    },
  ];
  return {
    cards,
    wallet: 1000000,
    subscribed: false,
    activity: cards.map((c) => ({
      card_id: c.id,
      type: 'settlement',
      amount: 24,
      merchant: 'Demo software',
    })),
  };
}
function dollars(cents: number) {
  return cents / 100;
}
function summary(c: Card) {
  return {
    id: c.id,
    label: c.name,
    last4: c.last4,
    status: c.status,
    balance: dollars(c.cents),
    bin_id: sandboxBins[c.product === 'apple' ? 1 : 0].id,
    network: 'visa',
  };
}
function command(value: unknown): Command {
  const c = value as Command | null;
  if (
    !c ||
    typeof c !== 'object' ||
    Array.isArray(c) ||
    !issuerOperations.some(([op]) => op === c.op)
  )
    throw new IssuerDemoError('Unknown demo operation');
  if (
    c.cardId !== undefined &&
    (typeof c.cardId !== 'string' || !/^demo-\d{4,6}$/.test(c.cardId))
  )
    throw new IssuerDemoError('Invalid demo card');
  if (c.product !== undefined && !['virtual', 'apple'].includes(c.product))
    throw new IssuerDemoError('Invalid card product');
  if (c.type !== undefined && !types.includes(c.type))
    throw new IssuerDemoError('Invalid transaction type');
  if (
    c.page !== undefined &&
    (!Number.isInteger(c.page) || c.page < 1 || c.page > 100)
  )
    throw new IssuerDemoError('Invalid page');
  return c;
}
function cents(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/.test(value)
  )
    throw new IssuerDemoError('Enter an amount in USD with up to two decimals');
  const [major, minor = ''] = value.split('.');
  const result = Number(major) * 100 + Number(minor.padEnd(2, '0'));
  if (!result) throw new IssuerDemoError('Amount must be positive');
  return result;
}
function apply(
  state: State,
  c: Command,
  rates: { virtual: number; apple: number }
) {
  const [, , method, pattern] = issuerOperations.find(([op]) => op === c.op)!;
  const card = state.cards.find((row) => row.id === c.cardId);
  if (pattern.includes('{card_id}') && !card)
    throw new IssuerDemoError('Choose a demo card');
  let path: string = pattern.replace('{card_id}', card?.id ?? '');
  let body: Record<string, unknown> | undefined;
  let result: unknown;
  let quote:
    | { gross: number; fee: number; cost: number; margin: number; card: number }
    | undefined;
  const balance = () => ({
    currency: 'USDT',
    balance: dollars(state.wallet),
    pending_deposits: 0,
    cards_active: state.cards.filter((c) => c.status === 'active').length,
    cards_total_balance: dollars(
      state.cards.reduce((sum, c) => sum + c.cents, 0)
    ),
  });
  switch (c.op) {
    case 'bins':
      result = { data: sandboxBins, total: sandboxBins.length };
      break;
    case 'balance':
      result = balance();
      break;
    case 'cards': {
      const page = c.page ?? 1;
      path += '?page=' + page + '&per_page=5';
      result = {
        data: state.cards.slice((page - 1) * 5, page * 5).map(summary),
        page,
        per_page: 5,
        total: state.cards.length,
      };
      break;
    }
    case 'card':
      result = summary(card!);
      break;
    case 'details': {
      if (card!.status === 'terminated')
        throw new IssuerDemoError('This card is closed');
      result = {
        id: card!.id,
        pan: 'DEMO •••• •••• ' + card!.last4,
        cvv: 'DEMO',
        exp_month: 9,
        exp_year: 2029,
      };
      break;
    }
    case 'issue': {
      const load = cents(c.amount),
        product = c.product ?? 'virtual';
      if (load < 5000)
        throw new IssuerDemoError(
          'The issuer requires an initial load of at least $50'
        );
      if (state.wallet < load + 100)
        throw new IssuerDemoError('Insufficient demo issuer balance');
      const bin = sandboxBins[product === 'apple' ? 1 : 0];
      body = { bin_id: bin.id, amount: dollars(load) };
      const suffix = String(7000 + state.cards.length);
      const issued: Card = {
        id: 'demo-' + suffix,
        name: product === 'apple' ? 'Apple & Google Pay' : 'Virtual Card',
        last4: suffix,
        status: 'active',
        cents: load,
        product,
      };
      state.wallet -= load + 100;
      state.cards.push(issued);
      result = summary(issued);
      break;
    }
    case 'freeze':
    case 'unfreeze': {
      const expected = c.op === 'freeze' ? 'active' : 'frozen';
      if (card!.status !== expected)
        throw new IssuerDemoError('Operation unavailable for this card status');
      card!.status = c.op === 'freeze' ? 'frozen' : 'active';
      result = {
        id: card!.id,
        status: card!.status,
        balance: dollars(card!.cents),
      };
      break;
    }
    case 'close':
    case 'withdraw': {
      if (card!.status === 'terminated')
        throw new IssuerDemoError('This card is closed');
      const returned = card!.cents;
      state.wallet += returned;
      card!.cents = 0;
      if (c.op === 'close') {
        card!.status = 'terminated';
        result = {
          id: card!.id,
          status: 'terminated',
          returned_to_wallet: dollars(returned),
        };
      } else
        result = {
          card_id: card!.id,
          card_balance: 0,
          wallet_balance: dollars(state.wallet),
        };
      break;
    }
    case 'fund': {
      if (card!.status !== 'active')
        throw new IssuerDemoError('Only active cards can be funded');
      const gross = cents(c.amount),
        local = quoteTopUp(
          BigInt(gross),
          rates[card!.product],
          card!.product === 'apple' ? 200 : 150
        );
      if (!local.card || Number(local.issuer) > state.wallet)
        throw new IssuerDemoError('Insufficient available funding');
      quote = {
        gross: dollars(gross),
        fee: dollars(Number(local.fee)),
        cost: dollars(Number(local.cost)),
        margin: dollars(Number(local.margin)),
        card: dollars(Number(local.card)),
      };
      body = { amount: quote.card };
      state.wallet -= Number(local.issuer);
      card!.cents += Number(local.card);
      result = {
        card_id: card!.id,
        card_balance: dollars(card!.cents),
        wallet_balance: dollars(state.wallet),
      };
      break;
    }
    case 'transactions': {
      const page = c.page ?? 1;
      const query = new URLSearchParams({ page: String(page) });
      if (c.cardId) {
        if (!card) throw new IssuerDemoError('Choose a demo card');
        query.set('card_id', card.id);
      }
      if (c.type) query.set('type', c.type);
      path += '?' + query;
      const rows = state.activity.filter(
        (x) =>
          (!card || x.card_id === card.id) && (!c.type || x.type === c.type)
      );
      result = {
        page,
        data: rows
          .slice((page - 1) * 25, page * 25)
          .map((x, i) => ({
            id: 'demo-tx-' + x.card_id + '-' + i,
            card_id: x.card_id,
            type: x.type,
            amount: x.amount,
            currency: 'USD',
            fee: 0,
            merchant: { name: x.merchant },
            created_at: '2026-12-01T10:30:00Z',
          })),
      };
      break;
    }
    case 'deposit':
      path += '?currency=usdt';
      result = {
        data: [
          {
            currency: 'usdt',
            network: 'Demo',
            address: 'DEMO-NOT-A-DEPOSIT-ADDRESS',
          },
        ],
      };
      break;
    case 'threeDS':
      path += '?status=pending';
      result = {
        data: state.cards
          .filter((c) => c.id === 'demo-6048' && c.status === 'active')
          .map((c) => ({
            id: 'demo-challenge',
            card_id: c.id,
            merchant: 'Demo software',
            amount: 24,
            status: 'pending',
            otp: 'DEMO',
          })),
      };
      break;
    case 'webhooks': {
      body = {
        url: 'https://example.invalid/issuer-events',
        events: issuerEvents,
      };
      state.subscribed = true;
      result = { id: 'demo-webhook', url: body.url, events: issuerEvents };
      break;
    }
  }
  return {
    request: { method, path: '/api/v1' + path, ...(body ? { body } : {}) },
    status: ['issue', 'webhooks'].includes(c.op) ? 201 : 200,
    response: result,
    quote,
  };
}
export function runIssuerSandbox(
  input: unknown,
  rates: { virtual: number; apple: number } = { virtual: tariffs.virtual_top_up_v1.retailBps, apple: tariffs.apple_google_top_up_v1.retailBps }
) {
  const packet = input as { history?: unknown[]; action?: unknown } | null;
  if (!packet || !Array.isArray(packet.history) || packet.history.length > 48)
    throw new IssuerDemoError('Reset the demo to start a new session');
  const state = initial();
  for (const item of packet.history) {
    const c = command(item);
    if (!writes.includes(c.op))
      throw new IssuerDemoError('Invalid session history');
    apply(state, c, rates);
  }
  const action = command(packet.action);
  if (packet.history.length === 48 && writes.includes(action.op))
    throw new IssuerDemoError('Reset the demo to continue');
  const output = apply(state, action, rates);
  return {
    source: 'demo' as const,
    cards: state.cards,
    subscribed: state.subscribed,
    rates,
    ...output,
  };
}
