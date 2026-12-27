import { noticeFields } from './notice-fields';
import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  identifier,
  record,
  requireValue,
  text,
  type Notice,
} from './contract';

export const gatewayEvents = [
  'payment.confirmed',
  'payout.pending',
  'payout.completed',
  'payout.failed',
];
export const sandboxEvents = [
  'balance.credited',
  'card.returned',
  'card.paid',
  'card.issued',
  'card.failed',
  'card.transaction',
  'topup.completed',
  'topup.paid',
  'topup.failed',
];

// The timestamp header alone is untrusted. Compare against the signed created
// time and allow the full retry schedule (1 min, 5 min, 30 min and 2 hours).
function signedEnvelope(
  raw: Buffer,
  header: (name: string) => string,
  secret: string,
) {
  const signature = header('X-Izipay-Signature');
  const expected = createHmac('sha256', secret).update(raw).digest();
  requireValue(
    /^[0-9a-f]{64}$/i.test(signature) &&
      timingSafeEqual(expected, Buffer.from(signature, 'hex')),
  );
  const event = record(
    JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)),
  );
  const id = identifier(event.id),
    type = text(event.type);
  const created = event.created;
  const now = Math.floor(Date.now() / 1000);
  requireValue(
    id.startsWith('evt_') &&
      typeof created === 'number' &&
      Number.isSafeInteger(created) &&
      created >= now - 4 * 3600 &&
      created <= now + 300 &&
      header('X-Izipay-Timestamp') === String(created) &&
      header('X-Izipay-Event') === type,
  );
  return { id, type, created, data: record(event.data) };
}

type Delivery = Parameters<typeof signedEnvelope>;

// The gateway is live-only. It has its own signing secret and namespace.
// Discard destinations, transaction hashes and raw payloads.
export function izipayGatewayNotice(...args: Delivery): Notice | null {
  const { id, type, created, data } = signedEnvelope(...args);
  requireValue(data.sandbox === undefined || data.sandbox === false);
  if (!gatewayEvents.includes(type)) return null;
  const payment = type === 'payment.confirmed';
  const reference = identifier(payment ? data.payment_id : data.payout_id);
  return {
    id,
    type,
    details: {
      kind: payment ? 'payment' : 'payout',
      created,
      reference,
      ...noticeFields(type, data),
    },
  };
}

export function izipayTestNotice(...args: Delivery): Notice | null {
  const { id, type, created, data } = signedEnvelope(...args);
  requireValue(data.sandbox === true);
  if (!sandboxEvents.includes(type)) return null; // Never persist OTPs.
  if (type === 'balance.credited')
    return {
      id,
      type,
      details: { kind: 'deposit', created, ...noticeFields(type, data) },
    };
  const kind =
    type === 'card.returned'
      ? 'return'
      : type === 'card.transaction'
        ? 'transaction'
        : type.startsWith('topup.')
          ? 'funding'
          : 'issuance';
  // Some sandbox completion notices arrive without a transfer ID. Record the
  // signed event under its own ID without linking it to a funding operation.
  const transferId =
    kind === 'funding' && (type !== 'topup.completed' || data.topup_id !== undefined)
      ? identifier(data.topup_id)
      : undefined;
  const netUsd = data.amount_on_card;
  const masked = data.card_number_masked;
  const details = {
    ...noticeFields(type, data),
    kind,
    cardId: identifier(data.card_id),
    created,
    ...(kind === 'transaction'
      ? {
          transactionId: identifier(data.transaction_id),
          ...(data.is_final === true && data.type === 'purchase' &&
            data.is_credit === false && { finalPurchaseDebit: true }),
        }
      : {}),
    ...(transferId === undefined ? {} : { transferId }),
    ...(type === 'topup.completed' && typeof netUsd === 'number' &&
      Number.isFinite(netUsd) && netUsd >= 0 ? { netUsd } : {}),
    ...(type === 'card.issued' && typeof masked === 'string' &&
      /^\d{0,8}[*X]{4,}\d{4}$/.test(masked) ? { last4: masked.slice(-4) } : {}),
  };
  return { id, type, details };
}
