import {cardDigest,topupProvider} from '../manual-topup-evidence';
import {verifiedTreasuryPayment,type PaidEvidence} from '../paid-card-policy';
import { manualProvider } from '../manual-aml-evidence';
import { amlCleared, retiredBusinessPayment, type ScreenedPayment } from '../amlbot';
import { scorechainPolicy } from '../scorechain';
import { paidKeySource } from './paid-key';
import { izipayTestNotice } from './izipay-notice';
import { createHmac } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { issuerBalanceFreshMs, type IssuerCardBalance } from '../customer-ledger';
import {
  cents,
  identifier,
  number,
  record,
  requestJson,
  requireValue,
  requisites,
  text,
  type Binding,
  type IssuerAdapter,
  type IssuerTerms,
  type GatewayBalance,
  type Mode,
  type Product,
  type Receipt,
} from './contract';

const cardTypes: Record<Product, string> = {
  'virtual-card': 'mastercard_online',
  'apple-google-pay': 'mastercard_applepay',
};

// Use the prices for our two explicit issue products. These are indicative
// account terms, never a substitute for the amount on an actual receipt.
function accountTerms(data: Record<string, unknown>): IssuerTerms {
  const prices = record(data.pricing);
  const limits = record(data.limits);
  function count(value: unknown) {
    if (value == null) return null;
    const n = number(value);
    requireValue(Number.isSafeInteger(n) && n >= 0);
    return n;
  }
  function product(product: Product, tier: string) {
    const amount = prices[tier + '_issue_usd'];
    const rate = prices[tier + '_topup_commission_pct'];
    const topUpPercent = rate == null ? null : number(rate);
    requireValue(
      topUpPercent === null || (topUpPercent >= 0 && topUpPercent <= 100),
    );
    return {
      product,
      issueCents: amount == null ? null : cents(amount),
      topUpPercent,
    };
  }
  return {
    currency: 'USD',
    products: [
      product('virtual-card', 'visa'),
      product('apple-google-pay', 'mastercard'),
    ],
    requestsPerMinute: count(limits.rate_limit_per_min),
    cardsPerDay: count(limits.max_cards_per_day),
    issuedToday: count(limits.cards_used_today),
  };
}

export function gatewayBalance(data: Record<string, unknown>): GatewayBalance {
  const lifetime = record(data.lifetime);
  const feePercent = number(data.gateway_fee_pct);
  requireValue(feePercent >= 0 && feePercent <= 100);
  return {
    currency: 'USD',
    balanceCents: cents(data.balance_usd),
    feePercent,
    receivedCents: cents(lifetime.total_received_usd),
    feesCents: cents(lifetime.total_fees_usd),
    paidOutCents: cents(lifetime.total_paid_out_usd),
  };
}

function rows(input: unknown) {
  requireValue(Array.isArray(input) && input.length <= 5);
  return input.map(record);
}
function utc(input: unknown) {
  const s = text(input);
  requireValue(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s));
  const iso = s.replace(' ', 'T') + 'Z';
  requireValue(
    Number.isFinite(Date.parse(iso)) &&
      new Date(iso).toISOString() === iso.replace('Z', '.000Z'),
  );
  return iso;
}

function funding(
  data: Record<string, unknown>,
  cardId: string,
): Extract<Receipt, { op: 'fund' }> {
  requireValue(data.card_id === cardId);
  const grossCents = cents(data.amount_usd);
  const netCents =
    data.amount_on_card == null ? null : cents(data.amount_on_card);
  requireValue(grossCents > 0 && (netCents === null || netCents <= grossCents));
  const state =
    data.status === 'credited'
      ? 'credited'
      : data.status === 'pending'
        ? 'pending'
        : data.status === 'expired' || data.status === 'failed'
          ? 'failed'
          : 'review';
  requireValue(state !== 'credited' || netCents !== null);
  return {
    op: 'fund',
    cardId,
    transferId: identifier(data.topup_id),
    state,
    grossCents,
    netCents,
  };
}

// A price lookup and checkout can hit the same signed GET in one second,
// even through different connection objects. Reserve a real clock second for
// each read instead of reusing a stale quote or retrying an issuer write.
// Only bounded list pages and balance are tracked. No secrets or card IDs.
const lastReadSecond = new Map<string, number>();
async function reserveReadSecond(source: string, resource: string) {
  const slot = source + ':' + resource;
  for (let attempt = 0; attempt < 4; attempt++) {
    const now = Date.now();
    const second = Math.floor(now / 1000);
    if ((lastReadSecond.get(slot) ?? -1) < second) {
      lastReadSecond.set(slot,second);
      return String(second);
    }
    await wait(1001 - now % 1000);
  }
  throw new Error('Issuer read busy');
}

// Keys, not a base URL override, select the environment. Never forward a bearer
// token to an alternative host or follow a provider redirect.
function connection(prefix: string, sandbox: boolean, liveWrite?: 'issue' | 'topup' | 'wallet', evidence?: ScreenedPayment) {
  const source = prefix === 'IZIPAY_FLEX_ISSUE' ? paidKeySource() : prefix;
  const credential = () => {
    const token = source && process.env[source + '_KEY'];
    if (
      !token ||
      !(sandbox ? /^izpk_test_\S+$/ : /^izpk_live_\S+$/).test(token)
    )
      return undefined;
    return token;
  };
  const apiKey = () => {
    const token = credential();
    if (!token) throw new Error('Missing or mismatched IZIPAY credential');
    return token;
  };
  async function call(
    resource: string,
    body?: Record<string, unknown> | null,
    key?: string,
  ) {
    const token = apiKey();
    const secret = source && process.env[source + '_SIGNING_SECRET'];
    const businessIssue = liveWrite === 'issue' && body?.card_type === 'mastercard_applepay';
    const reviewed = businessIssue && evidence?.productSlug === 'apple-google-pay' &&
      evidence.reference === body?.client_card_ref && evidence.customerEmail === body?.cardholder_email &&
      evidence.amlStatus === 'clear' && amlCleared(evidence);
    const manualFunding=evidence?.amlProvider===topupProvider;
    if (body !== undefined && manualFunding) {
      const match=/^cards\/([A-Za-z0-9_-]{1,96})\/topup$/.exec(resource);
      requireValue(liveWrite==='topup' && !!match && key===evidence.reference &&
        cardDigest(match[1])===evidence.amlDetails?.manual?.cardHash && cents(body?.amount)===evidence.topupGrossCents &&
        process.env.SCORECHAIN_MODE==='off' && !process.env.SCORECHAIN_API_KEY && !process.env.SCORECHAIN_MIN_SCORE &&
        verifiedTreasuryPayment(evidence as PaidEvidence));
    }
    if (body !== undefined && evidence) requireValue(!retiredBusinessPayment(evidence));
    if (businessIssue || (body !== undefined && evidence?.amlProvider === manualProvider)) requireValue(!!reviewed);
    if (prefix === 'IZIPAY_FLEX_ISSUE' && source === 'IZIPAY_FLEX_PILOT' && body !== undefined) {
      requireValue(paidKeySource() === source && process.env.SURF_BUSINESS_PILOT_ENABLED === 'true');
      if (liveWrite === 'issue' || liveWrite === 'topup') {
        const flag = liveWrite === 'issue' ? 'SURF_PAID_IZIPAY_ENABLED' : 'SURF_PAID_IZIPAY_TOPUP_ENABLED';
        requireValue(process.env[flag] === 'true' && (evidence?.amlProvider === manualProvider
          ? !!reviewed : manualFunding || scorechainPolicy().state === 'required'));
      }
      if (liveWrite === 'issue') requireValue(body?.card_type === 'mastercard_applepay' &&
        body.cardholder_email === process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase());
    }
    // The wallet command is a bodyless POST. No code retrieval or forwarding.
    const walletArm = body === null && liveWrite === 'wallet' &&
      /^cards\/[A-Za-z0-9_-]{1,96}\/apple-pay-code$/.test(resource);
    if (body === null && !walletArm) throw new Error('Invalid issuer command');
    if (body !== undefined && !sandbox && !walletArm && !((liveWrite === 'issue' && resource === 'cards/issue') ||
      (liveWrite === 'topup' && /^cards\/[A-Za-z0-9_-]{1,96}\/topup$/.test(resource))))
      throw new Error('Live commands disabled');
    const path = '/api/v1/' + resource;
    const raw = body === undefined ? undefined : body === null ? '' : JSON.stringify(body);
    const headers: Record<string, string> = {
      Authorization: 'Bearer ' + token,
    };
    if (liveWrite || prefix === 'IZIPAY_FLEX_PILOT') headers['User-Agent'] = 'SurfCards-IZIPAY/1.0';
    if (raw) headers['Content-Type'] = 'application/json';
    if (key) headers['X-Idempotency-Key'] = key;
    if (secret) {
      const checkoutRead = raw === undefined &&
        (source === 'IZIPAY_FLEX_PILOT' || source === 'IZIPAY_FLEX_ISSUE') &&
        (resource === 'balance' || /^cards\?limit=100&page=(?:[1-9]|[1-4]\d|50)$/.test(resource));
      const ts = checkoutRead ? await reserveReadSecond(source,resource) : String(Math.floor(Date.now() / 1000));
      headers['X-Timestamp'] = ts;
      headers['X-Signature'] = createHmac('sha256', secret)
        .update([ts, raw === undefined ? 'GET' : 'POST', path, raw ?? ''].join('\n'))
        .digest('hex');
    }
    const envelope = await requestJson(
      'https://izipay.me' + path,
      headers,
      raw,
    );
    requireValue(envelope.success === true);
    const data = record(envelope.data);
    requireValue(data.sandbox === undefined || data.sandbox === sandbox);
    return data;
  }
  return { credential, apiKey, call };
}

function boundCard(data: Record<string, unknown>, binding: Binding) {
  requireValue(data.card_id === binding.id && data.client_card_ref === binding.reference &&
    data.issue_status === 'issued' && data.payment_status === 'paid');
  const card = record(data.card);
  requireValue(card.last4 === binding.last4 && card.brand === binding.network &&
    typeof card.is_frozen === 'boolean');
  return card;
}

function checkedCard(data: Record<string, unknown>, binding: Binding) {
  const card = boundCard(data, binding);
  return {
    status: card.is_frozen ? 'frozen' as const : 'active' as const,
    async reveal() {
      requireValue(card.is_frozen === false &&
        /^(0?[1-9]|1[012])$/.test(String(card.exp_month)) &&
        /^\d{4}$/.test(String(card.exp_year)));
      return requisites(binding, card.number, card.cvv, Number(card.exp_month), Number(card.exp_year));
    },
  };
}

// Reporting key only. The paginated list excludes PAN and CVV. Never log the raw response.
export async function reportingCardsFor(email: string) {
  return listedCardsFor(connection('IZIPAY_LIVE', false).call, email);
}

async function listedCardsFor(call: ReturnType<typeof connection>['call'], email: string) {
  const owner = email.toLowerCase();
  return (await groupedCards(call, [owner])).get(owner)!;
}

// Read the issuer's paginated list once so both checks see the same cards.
async function groupedCards(call: ReturnType<typeof connection>['call'], emails: string[]) {
  type Match = {id:string; ref:string | null; last4:string | null; active:boolean};
  const groups = new Map<string, Match[]>(emails.map(email => [email, []]));
  const seen = new Set<string>();
  for (let page = 1; page <= 50; page++) {
    const data = await call('cards?limit=100&page=' + page);
    requireValue(data.page === page && Number.isInteger(data.total_pages) && Array.isArray(data.cards) &&
      data.cards.length <= 100 && Number.isSafeInteger(data.total));
    for (const raw of data.cards) {
      const card = record(raw);
      const id = identifier(card.card_id);
      requireValue(!seen.has(id));
      seen.add(id);
      const matches = groups.get(text(card.cardholder_email).toLowerCase());
      if (!matches || card.issue_status === 'failed') continue;
      // Pending orders can lack a number. Keep them to prevent another issue request.
      const issued = card.issue_status === 'issued';
      matches.push({ id, ref: typeof card.client_card_ref === 'string' ? card.client_card_ref : null,
        last4: issued ? text(card.last4) : null, active: issued && card.payment_status === 'paid' &&
          card.brand === 'mastercard' && card.is_frozen === false });
    }
    if (data.total_pages === page || data.total === 0) {
      requireValue(seen.size === data.total);
      return groups;
    }
  }
  throw new Error('Incomplete issuer report');
}

function fundingTerms(account: Record<string, unknown>, tier: 'mastercard' | 'visa') {
  const pricing = record(account.pricing);
  const bps = cents(pricing[tier + '_topup_commission_pct']);
  requireValue(bps < 10000);
  return { bps, networkCents: cents(record(pricing.topup_network_fee_by_network).trc20),
    liquidityCents: cents(record(account.account_balance).balance_usd) };
}

// Read-only account checks. Never request card details or create an order here.
export async function readPilotAccount(previous: string, invited: string) {
  const { call } = connection('IZIPAY_FLEX_PILOT', false);
  requireValue(Boolean(process.env.IZIPAY_FLEX_PILOT_SIGNING_SECRET?.trim()));
  const account = await call('balance').catch(() => null);
  const terms = (() => {
    if (!account) return null;
    try {
      const caps = accountTerms(account);
      const issue = caps.products.find(p => p.product === 'apple-google-pay')?.issueCents;
      if (!issue) return null;
      const { bps, networkCents, liquidityCents } = fundingTerms(account, 'mastercard');
      return { issue, bps, networkCents, funds:liquidityCents >= issue,
        quota:caps.cardsPerDay === 0 || (caps.cardsPerDay !== null && caps.issuedToday !== null &&
          caps.issuedToday < caps.cardsPerDay) };
    } catch { return null; }
  })();
  const list = await groupedCards(call, [previous, invited]).catch(() => null);
  return { balanceRead:account !== null, prior:list?.get(previous) ?? null,
    invited:list?.get(invited) ?? null, terms };
}

export function izipayPaidCard(product: Product = 'virtual-card', evidence?: ScreenedPayment) {
  requireValue(product === 'virtual-card' || product === 'apple-google-pay');
  const { call } = connection('IZIPAY_FLEX_ISSUE', false, 'issue', evidence);
  async function issueTerms(maxFeeCents: number) {
    const data = await call('balance');
    const terms = accountTerms(data);
    const fee = terms.products.find(row => row.product === product)?.issueCents;
    return fee != null && fee > 0 && fee <= maxFeeCents &&
      cents(record(data.account_balance).balance_usd) >= fee &&
      (terms.cardsPerDay === null || terms.cardsPerDay === 0 ||
        (terms.issuedToday !== null && terms.issuedToday < terms.cardsPerDay)) ? { data, fee } : null;
  }
  return {
    async canIssue(maxFeeCents: number) {
      return Boolean(await issueTerms(maxFeeCents));
    },
    async canIssueFirstFlex(email: string, maxFeeCents: number) {
      return product === 'virtual-card' && Boolean(await issueTerms(maxFeeCents)) &&
        (await listedCardsFor(call, email)).length === 0;
    },
    async businessOffer(email: string, maxFeeCents: number) {
      requireValue(product === 'apple-google-pay');
      const quote = await issueTerms(maxFeeCents);
      if (!quote || (await listedCardsFor(call, email)).length) return null;
      return { ...fundingTerms(quote.data, 'mastercard'), issueCents: quote.fee };
    },
    async issue(email: string, reference: string) {
      const data = await call('cards/issue', {
        cardholder_email: email,
        client_card_ref: identifier(reference),
        card_type: cardTypes[product],
        pay_currency: 'balance',
      }, reference);
      requireValue(data.client_card_ref === undefined || data.client_card_ref === reference);
      if (data.duplicate === true) return { id: identifier(data.card_id), feeCents: null };
      requireValue(data.client_card_ref === reference && data.funded_from === 'balance' &&
        ['issued', 'paid_pending_issue'].includes(text(data.issue_status)));
      return { id: identifier(data.card_id), feeCents: cents(data.price_paid_usd) };
    },
    async find(reference: string, email: string, id?: string) {
      let cardId = id;
      if (!cardId) {
        for (let page = 1; page <= 5 && !cardId; page++) {
          const data = await call('cards?limit=100&page=' + page);
          requireValue(Array.isArray(data.cards) && data.cards.length <= 100);
          const matches = data.cards.map(record).filter(row => row.client_card_ref === reference);
          requireValue(matches.length <= 1);
          if (matches[0]) {
            requireValue(matches[0].cardholder_email === email);
            cardId = identifier(matches[0].card_id);
          } else if (data.cards.length < 100 || data.total_pages === page) {
            return { state: 'absent' as const };
          }
        }
        if (!cardId) return { state: 'unknown' as const };
      }
      const row = await call('cards/' + identifier(cardId));
      requireValue(row.card_id === cardId && row.client_card_ref === reference && row.cardholder_email === email);
      if (row.issue_status === 'failed') return { id: cardId, state: 'failed' as const };
      if (row.issue_status === 'paid_pending_issue') return { id: cardId, state: 'pending' as const };
      const card = record(row.card);
      if (product === 'apple-google-pay') requireValue(/^5240/.test(text(card.number)));
      requireValue(row.issue_status === 'issued' && row.payment_status === 'paid' &&
        /^\d{4}$/.test(text(card.last4)) && card.brand === 'mastercard' && typeof card.is_frozen === 'boolean');
      return {
        id: cardId, state: 'issued' as const, last4: text(card.last4),
        frozen: card.is_frozen, feeCents: cents(row.price_paid_usd),
      };
    },
    async inspect(binding: Binding, walletOwner?: string) {
      const data = await call('cards/' + identifier(binding.id));
      if (walletOwner !== undefined)
        requireValue(product === 'apple-google-pay' && data.cardholder_email === walletOwner);
      return checkedCard(data, binding);
    },
  };
}

// Only the issuer delivers the verification code to the cardholder's email.
export async function prepareIzipayWallet(id: string) {
  const { call } = connection('IZIPAY_FLEX_ISSUE', false, 'wallet');
  const result = await call('cards/' + identifier(id) + '/apple-pay-code', null);
  requireValue(result.card_id === id && result.status === 'armed' && result.expires_in === 600);
}

export function izipayPaidTopUp(evidence?:PaidEvidence) {
  const { call } = connection('IZIPAY_FLEX_ISSUE', false, 'topup',evidence);
  return {
    async terms(binding: Binding & { productSlug?: Product }) {
      const [data, account] = await Promise.all([
        call('cards/' + identifier(binding.id)), call('balance'),
      ]);
      const card = boundCard(data, binding);
      requireValue(card.is_frozen === false && typeof card.number === 'string' && /^\d{4}/.test(card.number));
      const prefix = card.number.slice(0, 4);
      if (binding.productSlug === 'apple-google-pay') requireValue(prefix === '5240');
      const tier = prefix.startsWith('4') || ['5378', '5556'].includes(prefix) ? 'visa' : 'mastercard';
      return fundingTerms(account, tier);
    },
    async submit(cardId: string, grossCents: number, reference: string) {
      const amount = grossCents / 100;
      requireValue(grossCents >= 500 && cents(amount) === grossCents);
      const data = await call('cards/' + identifier(cardId) + '/topup',
        { amount, pay_currency: 'balance', network: 'trc20' }, identifier(reference));
      requireValue(data.card_id === cardId && data.funded_from === 'balance' && cents(data.amount_usd) === grossCents);
      return identifier(data.topup_id);
    },
    async receipt(cardId: string, topupId: string) {
      const data = await call('topups/' + identifier(topupId));
      requireValue(data.topup_id === topupId && data.card_id === cardId && data.funded_from === 'balance');
      const payment = funding(data, cardId);
      return { ...payment, createdAt: utc(data.created_at), creditedAt: payment.state === 'credited' ? utc(data.credited_at) : null };
    },
  };
}

export async function readIzipayCardBalance(
  binding: Binding, purpose: 'paid-flex' | 'previous-pilot' | 'legacy',
): Promise<IssuerCardBalance | null> {
  const prefix = purpose === 'paid-flex' ? 'IZIPAY_FLEX_ISSUE'
    : purpose === 'previous-pilot' ? 'IZIPAY_FLEX_PILOT' : 'IZIPAY_CARD';
  const { call } = connection(prefix, false);
  const data = await call('cards/' + identifier(binding.id) + '?live=1');
  const card = boundCard(data, binding);
  if (card.balance_source !== 'live' && card.balance_source !== 'live_cached') return null;
  const observedAt = new Date(utc(card.balance_synced_at));
  const age = Date.now() - observedAt.getTime();
  if (age < -5000 || age > issuerBalanceFreshMs) return null;
  return {
    balanceCents: cents(card.balance), pendingCents: cents(card.pending_topup), observedAt,
    status: card.is_frozen ? 'frozen' : 'active',
  };
}

export async function inspectExistingFlexCard(binding: Binding) {
  const { call } = connection('IZIPAY_FLEX_PILOT', false);
  return checkedCard(await call('cards/' + identifier(binding.id)), binding);
}

export function izipay(
  mode: Mode,
  scope: 'admin' | 'customer' = 'admin',
): IssuerAdapter {
  const sandbox = mode === 'sandbox';
  const prefix = sandbox
    ? 'IZIPAY_SANDBOX'
    : scope === 'customer'
      ? 'IZIPAY_CARD'
      : 'IZIPAY_LIVE';
  const { credential, apiKey, call } = connection(prefix, sandbox);

  const adapter: IssuerAdapter = {
    id: 'izipay',
    mode,
    transactionsScope: 'card',
    reportingConfigured: () => Boolean(credential()),
    // A separate opt-in from account reporting and inbound notifications.
    ...(mode === 'live' &&
    scope === 'admin' &&
    process.env.SURF_IZIPAY_GATEWAY_REPORT === 'true'
      ? {
          gatewayBalance: async () =>
            gatewayBalance(await call('gateway/balance')),
        }
      : {}),
    async terms() {
      return accountTerms(await call('balance'));
    },
    ...(sandbox ? { verifyTestNotice: izipayTestNotice } : {}),
    async balance() {
      const data = await call('balance');
      const issued = number(record(data.cards_stats).issued);
      requireValue(Number.isSafeInteger(issued) && issued >= 0);
      return {
        currency: 'USD',
        balance: number(record(data.account_balance).balance_usd),
        pending: null,
        active: null,
        cardBalance: null,
        issued,
      };
    },
    async cards() {
      const data = await call('cards?status=issued&page=1&limit=5');
      return rows(data.cards).map((card) => {
        requireValue(
          card.issue_status === 'issued' &&
            typeof card.is_frozen === 'boolean' &&
            /^\d{4}$/.test(text(card.last4)) &&
            (card.brand === 'mastercard' || card.brand === 'visa'),
        );
        return {
          id: identifier(card.card_id),
          network: card.brand,
          last4: text(card.last4),
          balance: number(card.balance),
          status: card.is_frozen ? 'frozen' : 'active',
        };
      });
    },
    async transactions(cardId) {
      const id = identifier(cardId);
      const data = await call('cards/' + id + '/transactions?limit=5&offset=0');
      requireValue(data.card_id === id);
      return rows(data.transactions).map((tx) => ({
        id: identifier(tx.id),
        merchant: text(tx.merchant),
        date: utc(tx.date),
        amount: number(tx.amount),
        currency: text(tx.currency),
        type: text(tx.type),
        status: text(tx.status),
      }));
    },
    async inspect(binding) {
      requireValue(scope === 'customer' && !sandbox);
      const data = await call('cards/' + identifier(binding.id));
      return checkedCard(data, binding);
    },
    async fundingStatus(cardId, transferId) {
      const data = await call('topups/' + identifier(transferId));
      const result = funding(data, identifier(cardId));
      requireValue(result.transferId === transferId);
      return result;
    },
  };
  if (sandbox && scope === 'admin') {
    adapter.validateTestConfig = () => {
      apiKey();
    };
    adapter.submitTest = async (command, key) => {
      requireValue(/^[a-f0-9]{64}$/.test(key));
      if (command.op === 'issue') {
        requireValue(
          Object.hasOwn(cardTypes, command.product) &&
            typeof command.email === 'string' &&
            /^[a-z0-9._+-]{1,64}@example\.test$/i.test(command.email),
        );
        const data = await call(
          'cards/issue',
          {
            cardholder_email: command.email,
            client_card_ref: identifier(command.reference),
            card_type: cardTypes[command.product],
            pay_currency: 'balance',
          },
          key,
        );
        requireValue(
          (data.client_card_ref === undefined ||
            data.client_card_ref === command.reference) &&
            ['issued', 'paid_pending_issue', 'failed'].includes(
              text(data.issue_status),
            ),
        );
        return {
          op: 'issue',
          cardId: identifier(data.card_id),
          state:
            data.issue_status === 'issued'
              ? 'issued'
              : data.issue_status === 'failed'
                ? 'failed'
                : 'pending',
        };
      }
      const cardId = identifier(command.cardId);
      if (command.op === 'fund') {
        const amount = command.grossCents / 100;
        requireValue(
          command.grossCents >= 500 && cents(amount) === command.grossCents,
        );
        const data = await call(
          'cards/' + cardId + '/topup',
          { amount, pay_currency: 'balance', network: 'trc20' },
          key,
        );
        const result = funding(data, cardId);
        requireValue(result.grossCents === command.grossCents);
        return result;
      }
      requireValue(command.op === 'freeze' || command.op === 'unfreeze');
      const data = await call('cards/' + cardId + '/' + command.op, {}, key);
      requireValue(
        data.card_id === cardId && data.is_frozen === (command.op === 'freeze'),
      );
      return {
        op: command.op,
        cardId,
        state: data.is_frozen ? 'frozen' : 'active',
      };
    };
  }
  return adapter;
}
