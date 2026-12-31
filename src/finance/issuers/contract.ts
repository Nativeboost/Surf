import type { ProviderId } from './registry';
export type { ProviderId };

// Commands and receipts use integer USD cents. Read-only widget projections
// preserve their existing major units and currency.
export type Product = 'virtual-card' | 'apple-google-pay';
export type Mode = 'sandbox' | 'live';
export type Network = 'visa' | 'mastercard';
export type CardStatus = 'active' | 'frozen' | 'terminated';
export type Binding = {
  id: string;
  reference: string;
  last4: string;
  network: Network;
  bin?: string;
};
export type Requisites = {
  pan: string;
  cvv: string;
  expMonth: number;
  expYear: number;
};
export type CardInspection = {
  status: CardStatus;
  reveal: () => Promise<Requisites>;
};
export type Balance = {
  currency: string;
  balance: number;
  pending: number | null;
  active: number | null;
  cardBalance: number | null;
  issued?: number;
};
export type CardSummary = {
  id: string;
  last4: string;
  network: string;
  status: string;
  balance: number;
};
export type Transaction = {
  id: string;
  merchant: string;
  date: string;
  amount: number;
  type: string;
  currency: string;
  status?: string;
};
export type Bin = {
  id: string;
  network: string;
  category: string;
  applePay: boolean;
  googlePay: boolean;
  threeDS: boolean;
};
export type Resources = {
  balance: Balance;
  cards: CardSummary[];
  transactions: Transaction[];
  bins: Bin[];
};
export type Resource = keyof Resources;
export type IssuerTerms = {
  currency: 'USD';
  products: {
    product: Product;
    issueCents: number | null;
    topUpPercent: number | null;
  }[];
  requestsPerMinute: number | null;
  // null is unknown. Zero means there is no daily issuance cap.
  cardsPerDay: number | null;
  issuedToday: number | null;
};
export type Command =
  | { op: 'issue'; reference: string; email: string; product: Product }
  | { op: 'fund'; cardId: string; grossCents: number; netCents?: number }
  | { op: 'freeze' | 'unfreeze'; cardId: string };
export type Receipt =
  | { op: 'issue'; cardId: string; state: 'pending' | 'issued' | 'failed' }
  | {
      op: 'fund';
      cardId: string;
      transferId: string;
      state: 'pending' | 'credited' | 'failed' | 'review';
      grossCents: number;
      netCents: number | null;
    }
  | { op: 'freeze' | 'unfreeze'; cardId: string; state: 'active' | 'frozen' };
export type Notice = {
  id: string;
  type: string;
  details:
    | {
        kind: string;
        cardId: string;
        created: number;
        reference?: string;
        transactionId?: string;
        transferId?: string;
      }
    | {
        kind: 'payment' | 'payout' | 'deposit';
        created: number;
        reference?: string;
      };
};
export type GatewayBalance = {
  currency: 'USD';
  balanceCents: number;
  feePercent: number;
  receivedCents: number;
  feesCents: number;
  paidOutCents: number;
};

export interface IssuerAdapter {
  gatewayBalance?(): Promise<GatewayBalance>;
  verifyTestNotice?(
    raw: Buffer,
    header: (name: string) => string,
    secret: string,
  ): Notice | null;
  id: ProviderId;
  mode: Mode;
  transactionsScope: 'account' | 'card';
  // Local inspection only. Presence of a credential does not prove authorization.
  reportingConfigured(): boolean;
  balance(): Promise<Balance>;
  terms?(): Promise<IssuerTerms>;
  cards(): Promise<CardSummary[]>;
  transactions(cardId?: string): Promise<Transaction[]>;
  bins?(): Promise<Bin[]>;
  // Only call after verifying ownership and redeeming a single-use email code.
  inspect(binding: Binding): Promise<CardInspection>;
  fundingStatus?(
    cardId: string,
    transferId: string,
  ): Promise<Extract<Receipt, { op: 'fund' }>>;
  // Only available for explicitly configured test accounts.
  validateTestConfig?(): void;
  submitTest?(command: Command, idempotencyKey: string): Promise<Receipt>;
}

export function requireValue(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid issuer response');
}
export function record(value: unknown): Record<string, unknown> {
  requireValue(value && typeof value === 'object' && !Array.isArray(value));
  return value as Record<string, unknown>;
}
export function text(value: unknown) {
  requireValue(
    typeof value === 'string' && value.trim() && value.length <= 256,
  );
  return value;
}
export function identifier(value: unknown) {
  requireValue(
    typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value),
  );
  return value;
}
export function number(value: unknown) {
  requireValue(typeof value === 'number' && Number.isFinite(value));
  return value;
}
export function cents(value: unknown) {
  const dollars = number(value);
  const scaled = Math.round(dollars * 100);
  requireValue(
    Number.isSafeInteger(scaled) && scaled / 100 === dollars && scaled >= 0,
  );
  return scaled;
}
export function requisites(
  binding: Binding,
  pan: unknown,
  cvv: unknown,
  expMonth: unknown,
  expYear: unknown,
): Requisites {
  requireValue(
    typeof pan === 'string' &&
      /^\d{13,19}$/.test(pan) &&
      pan.endsWith(binding.last4) &&
      typeof cvv === 'string' &&
      /^\d{3,4}$/.test(cvv) &&
      typeof expMonth === 'number' &&
      Number.isInteger(expMonth) &&
      expMonth >= 1 &&
      expMonth <= 12 &&
      typeof expYear === 'number' &&
      Number.isInteger(expYear) &&
      expYear >= 2000 &&
      expYear <= 2100,
  );
  return { pan, cvv, expMonth, expYear };
}

// Only a declined issue request may expose this allowlisted classification.
// Never propagate upstream bodies, card details or request headers.
export class CardIssueDenied extends Error {
  constructor(readonly reason: 'card_type_closed' | 'issuer_forbidden') {
    super('Provider returned 403');
  }
}

export class IssuerRequestError extends Error {
  constructor(readonly kind: 'network' | 'timeout' | 'http' | 'invalid_json', readonly status?: number) {
    super(kind === 'http' ? 'Provider returned ' + status :
      kind === 'invalid_json' ? 'Invalid issuer response' : 'Issuer unavailable');
  }
}

export async function requestJson(
  url: string,
  headers: Record<string, string>,
  body?: string,
) {
  let response: Response;
  const deadline = AbortSignal.timeout(8000);
  try {
    response = await fetch(url, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      signal: deadline,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-store',
        ...headers,
      },
      body,
    });
  } catch {
    throw new IssuerRequestError(deadline.aborted ? 'timeout' : 'network');
  }
  if (response.status === 403 && url === 'https://izipay.me/api/v1/cards/issue' && body !== undefined) {
    const failure = await response.json().catch(() => null) as {
      success?: boolean;
      error?: { message?: unknown };
    } | null;
    const message = failure?.error?.message;
    const closed = failure?.success === false && typeof message === 'string' &&
      /^This card type is closed for new cards\.(?:\s|$)/i.test(message.trim());
    throw new CardIssueDenied(closed ? 'card_type_closed' : 'issuer_forbidden');
  }
  if (!response.ok) throw new IssuerRequestError('http', response.status);
  try {
    return record(await response.json());
  } catch {
    throw new IssuerRequestError(deadline.aborted ? 'timeout' : 'invalid_json', response.status);
  }
}
