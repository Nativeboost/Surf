import { createHmac, timingSafeEqual } from 'node:crypto';
import {
  identifier,
  record,
  requireValue,
  text,
  type Notice,
} from './contract';

const supported = new Set([
  'card.paid',
  'card.issued',
  'card.failed',
  'card.transaction',
  'topup.completed',
  'topup.paid',
  'topup.failed',
]);

// The timestamp header alone is untrusted. Compare against the signed created
// time and allow the full retry schedule (1 min, 5 min, 30 min and 2 hours).
export function izipayTestNotice(
  raw: Buffer,
  header: (name: string) => string,
  secret: string,
): Notice | null {
  const signature = header('X-Izipay-Signature');
  const expected = createHmac('sha256', secret).update(raw).digest();
  requireValue(
    /^[0-9a-f]{64}$/i.test(signature) &&
      timingSafeEqual(expected, Buffer.from(signature, 'hex')),
  );
  const event = record(JSON.parse(raw.toString('utf8')));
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
  const data = record(event.data);
  requireValue(data.sandbox === true);
  if (!supported.has(type)) return null; // In particular, never persist OTPs.
  const kind =
    type === 'card.transaction'
      ? 'transaction'
      : type.startsWith('topup.')
        ? 'funding'
        : 'issuance';
  const details = {
    kind,
    cardId: identifier(data.card_id),
    created,
    ...(kind === 'transaction'
      ? { transactionId: identifier(data.transaction_id) }
      : {}),
    ...(kind === 'funding' ? { transferId: identifier(data.topup_id) } : {}),
  };
  return { id, type, details };
}
