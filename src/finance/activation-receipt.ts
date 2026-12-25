import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { acceptedReceipt, activationUid } from './manual-activation';

const deposits = 'api::live-deposit.live-deposit';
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
  const sale = await app.db.query(sales).findOne({
    where: { reference, paidAt: { $notNull: true }, receiptRef: { $notNull: true } },
    select: ['accountSubject','productName','checkoutMode','receiptRef','scanFinished'],
    populate: { product: { select: ['slug'] } },
  });
  if (sale) {
    const mode = sale.checkoutMode;
    const valid = mode === 'simulation' ? sale.receiptRef.startsWith('SIM-') :
      mode === 'tron_nile' && sale.scanFinished && /^NILE-[a-f0-9]{64}-\d+$/.test(sale.receiptRef);
    if (!valid) return null;
    return notice(reference, sale.accountSubject, sale.product?.slug ?? sale.productName, mode);
  }
  // Live notices use a separate random id. A payment link cannot authorize a receipt.
  const row = await app.db.query(deposits).findOne({ where: { activationNoticeId: reference } });
  if (!row || !acceptedReceipt(app, row)) return null;
  const issued = row.paymentState === 'confirmed' && row.issuerState === 'issued' &&
    row.issuerStatus === 'active' && row.issuerCardId;
  const test = !issued && await app.db.query(activationUid).findOne({
    where: { reference: row.reference, customerRef: row.customerRef, productSlug: row.productSlug,
      origin: 'purchase', providerMode: 'simulation' }, select: ['id'],
  });
  return notice(reference, row.customerRef, row.productSlug,
    issued ? 'active' : test ? 'test_active' : 'payment', row.reference);
}

function notice(reference: string, owner: string, product: string, kind: string, invoice = reference) {
  const subject = /^surf-account-([1-9]\d*)$/.exec(owner);
  if (!subject || !Number.isSafeInteger(Number(subject[1]))) return null;
  return { reference, customer: Number(subject[1]), product, kind, invoice };
}

export function relayPaidActivations(app: Core.Strapi) {
  return relayNotices(app, sales, 'reference');
}

export function relayLiveNotices(app: Core.Strapi) {
  return relayNotices(app, deposits, 'activationNoticeId');
}

async function relayNotices(app: Core.Strapi, uid: typeof sales | typeof deposits, field: 'reference' | 'activationNoticeId') {
  const store = app.db.query(uid);
  const pending = await store.findMany({
    where: { activationNotifyAt: { $lte: new Date().toISOString() } },
    orderBy: { activationNotifyAt: 'asc' }, select: ['id', field], limit: 20,
  });
  const [key] = app.config.get<string[]>('server.app.keys');
  for (const row of pending) {
    const reference = row[field];
    const proof = reference + '.' + signature(key, reference);
    const response = await fetch(receiveUrl, {
      method: 'POST', headers: { Authorization: 'Bearer ' + proof },
      redirect: 'error', signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    // A newer activation may have replaced the payment notice during this request.
    await store.updateMany({
      where: { id: row.id, [field]: reference, activationNotifyAt: { $notNull: true } },
      data: { activationNotifyAt: response?.status === 202 ? null : new Date(Date.now() + 120000).toISOString() },
    });
    if (response?.status !== 202) break;
  }
  return (await store.count({ where: { activationNotifyAt: { $notNull: true } } })) > 0;
}
