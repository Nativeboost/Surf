import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Core } from '@strapi/strapi';

const sales = 'api::card-sale.card-sale';
const receiveUrl = 'https://api.surf.cards/api/card-activations/receive';
const pattern = /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;

function signature(key: string, reference: string) {
  return createHmac('sha256', key).update('surf-card-activation-notice-v1:' + reference).digest('base64url');
}

// This is a server-to-server receipt, distinct from the shareable checkout QR and ticket.
export async function inspectActivationReceipt(app: Core.Strapi, proof: string) {
  const parts = pattern.exec(proof);
  if (!parts) return null;
  const [, reference, mac] = parts;
  const keys = app.config.get<string[]>('server.app.keys');
  if (!keys.some(key => timingSafeEqual(Buffer.from(mac), Buffer.from(signature(key, reference))))) return null;
  const row = await app.db.query(sales).findOne({
    where: { reference, checkoutMode: 'simulation', paidAt: { $notNull: true }, receiptRef: { $notNull: true } },
    select: ['accountSubject','productName'],
  });
  const subject = /^surf-account-([1-9]\d*)$/.exec(row?.accountSubject ?? '');
  if (!subject || !Number.isSafeInteger(Number(subject[1]))) return null;
  return { reference, customer: Number(subject[1]), product: row.productName };
}

export async function relayPaidActivations(app: Core.Strapi) {
  const store = app.db.query(sales);
  const pending = await store.findMany({
    where: { activationNotifyAt: { $lte: new Date().toISOString() } },
    orderBy: { activationNotifyAt: 'asc' }, select: ['id','reference'], limit: 20,
  });
  const [key] = app.config.get<string[]>('server.app.keys');
  for (const row of pending) {
    const proof = row.reference + '.' + signature(key, row.reference);
    // Keep the event when delivery is interrupted; the receiver deduplicates by invoice.
    const response = await fetch(receiveUrl, {
      method: 'POST', headers: { Authorization: 'Bearer ' + proof },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (response?.status === 202) {
      await store.updateMany({ where: { id: row.id }, data: { activationNotifyAt: null } });
    } else {
      await store.updateMany({ where: { id: row.id, activationNotifyAt: { $notNull: true } }, data: { activationNotifyAt: new Date(Date.now() + 120000).toISOString() } });
      break;
    }
  }
  return (await store.count({ where: { activationNotifyAt: { $notNull: true } } })) > 0;
}
