// Isolated model. No network, customer database, wallet keys or real provider identifiers.
import { IssuerDemoError } from './issuer-sandbox';

type Product = 'virtual-card' | 'apple-google-pay';
type Receipt = {
  id: string;
  cents: number;
  risk: number | null;
  sanctions: boolean | null;
  confirmed: boolean;
};
type Card = {
  customer: string;
  card: string;
  product: Product;
  receipt: Receipt;
};
type Order = { id: string; card: string; cents: number };
type Outcome = 'confirmed' | 'declined' | 'unknown';

export interface FundingSimulator {
  readonly name: string;
  readonly applePay: boolean;
  readonly googlePay: boolean;
  fund(order: Order): Outcome;
}

export function simulatedProvider(
  name: string,
  wallets: boolean,
  outcome: Outcome = 'confirmed',
): FundingSimulator {
  const orders = new Map<string, Order>();
  return {
    name,
    applePay: wallets,
    googlePay: wallets,
    fund(order) {
      const previous = orders.get(order.id);
      if (
        previous &&
        (order.card !== previous.card || order.cents !== previous.cents)
      )
        throw new IssuerDemoError('Конфликт ключа пополнения');
      orders.set(order.id, { ...order });
      return outcome;
    },
  };
}

function money(cents: number) {
  if (!Number.isSafeInteger(cents) || cents < 0 || cents > 1_000_000_000)
    throw new IssuerDemoError('Недопустимая сумма');
  return cents;
}

// Split the daily budget pro rata by outstanding entitlement, in whole cents.
// Assign rounding remainders deterministically, without exceeding any entitlement.
function allocate(owed: number[], budget: number) {
  const total = owed.reduce((n, v) => n + v, 0);
  if (!total) return owed;
  const pool = BigInt(Math.min(budget, total));
  const weights = owed.map((value) => BigInt(value) * pool);
  const parts = weights.map((value) => Number(value / BigInt(total)));
  let spare = Number(pool) - parts.reduce((n, v) => n + v, 0);
  const rank = weights
    .map((v, i) => ({ i, remainder: Number(v % BigInt(total)) }))
    .sort((a, b) => b.remainder - a.remainder);
  for (const { i } of rank)
    if (spare > 0) {
      parts[i]++;
      spare--;
    }
  return parts;
}

export function simulateDays(
  cards: Card[],
  providers: Record<Product, FundingSimulator>,
  cap: number,
  spend: number,
  days: number,
) {
  if (
    !money(cap) ||
    !Number.isInteger(days) ||
    days < 1 ||
    days > 31 ||
    !cards.length ||
    cards.length > 100 ||
    !providers['virtual-card'] ||
    !providers['apple-google-pay'] ||
    providers['virtual-card'].name === providers['apple-google-pay'].name
  )
    throw new IssuerDemoError('Проверьте лимит и маршруты');
  money(spend);
  const seen = new Set<string>(),
    linked = new Set<string>();
  const rows = cards.map(({ customer, card, product, receipt: r }) => {
    if (
      !customer ||
      !card ||
      !r.id ||
      seen.has(r.id) ||
      linked.has(card) ||
      !['virtual-card', 'apple-google-pay'].includes(product)
    )
      throw new IssuerDemoError('Повтор или неизвестный продукт');
    seen.add(r.id);
    linked.add(card);
    const provider = providers[product];
    if (
      product === 'apple-google-pay' &&
      !(provider.applePay && provider.googlePay)
    )
      throw new IssuerDemoError(
        'Провайдер Business должен поддерживать оба кошелька',
      );
    const clear =
      r.confirmed === true &&
      r.sanctions === false &&
      typeof r.risk === 'number' &&
      Number.isFinite(r.risk) &&
      r.risk >= 0 &&
      r.risk < 60;
    const amount = money(r.cents);
    return {
      customer,
      card,
      product,
      provider: provider.name,
      held: clear ? 0 : amount,
      reserve: clear ? amount : 0,
      available: 0,
      inTransit: 0,
      spent: 0,
      amount,
    };
  });
  const history = [];
  for (let day = 1; day <= days; day++) {
    // Outstanding transfers count against exposure even when the issuer times out.
    const exposure = rows.reduce((n, r) => n + r.available + r.inTransit, 0);
    const amounts = allocate(
      rows.map((r) => (r.inTransit ? 0 : r.reserve)),
      cap - exposure,
    );
    const operations = rows.map((r, i) => {
      const cents = amounts[i];
      const id = 'demo-' + day + '-' + r.card;
      if (!cents) return { id, cents, outcome: 'none' };
      const outcome = providers[r.product].fund({ id, card: r.card, cents });
      if (outcome !== 'declined') {
        r.reserve -= cents;
        if (outcome === 'confirmed') r.available += cents;
        else r.inTransit += cents;
      }
      return { id, cents, outcome };
    });
    const purchases = allocate(
      rows.map((r) => r.available),
      spend,
    );
    const balances = rows.map((r, i) => {
      r.available -= purchases[i];
      r.spent += purchases[i];
      const total = r.reserve + r.available + r.inTransit;
      if (
        total + r.spent + r.held !== r.amount ||
        r.reserve < 0 ||
        r.available < 0
      )
        throw new Error('Unbalanced simulation');
      return { ...r, total, today: purchases[i], operation: operations[i] };
    });
    const treasury = rows.reduce((n, r) => n + r.reserve, 0);
    history.push({ day, treasury, balances });
  }
  return history;
}

export function fundingPreview(input: Record<string, unknown>) {
  const cents = (field: string) => {
    const value = input[field];
    if (typeof value !== 'string' || !/^\d{1,7}(\.\d{1,2})?$/.test(value))
      throw new IssuerDemoError('Введите сумму в USD');
    const [whole, decimals = ''] = value.split('.');
    return money(Number(whole) * 100 + Number(decimals.padEnd(2, '0')));
  };
  const scenario = input.scenario;
  if (
    typeof scenario !== 'string' ||
    !['normal', 'pending', 'sanctions', 'risk', 'timeout', 'declined'].includes(scenario)
  )
    throw new IssuerDemoError('Неизвестный сценарий');
  const routes = {
    'virtual-card': simulatedProvider('Flex+ · A', false),
    'apple-google-pay': simulatedProvider(
      'Business · B',
      true,
      scenario === 'timeout'
        ? 'unknown'
        : scenario === 'declined'
          ? 'declined'
          : 'confirmed',
    ),
  };
  return simulateDays(
    [
      {
        customer: 'demo-1',
        card: 'F1',
        product: 'virtual-card',
        receipt: {
          id: 'trx-1',
          cents: cents('flex'),
          confirmed: true,
          risk: 5,
          sanctions: false,
        },
      },
      {
        customer: 'demo-2',
        card: 'B1',
        product: 'apple-google-pay',
        receipt: {
          id: 'trx-2',
          cents: cents('business'),
          confirmed: true,
          risk: scenario === 'pending' ? null : scenario === 'risk' ? 60 : 0,
          sanctions: scenario === 'pending' ? null : scenario === 'sanctions',
        },
      },
    ],
    routes,
    cents('cap'),
    cents('spend'),
    10,
  );
}
