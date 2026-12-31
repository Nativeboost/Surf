import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { acceptedReceipt, activationUid } from './manual-activation';
import { businessNoticeOwner, events } from './payment-events';
import { paidCheckout, paidTopUp, pilotIssueCents, releasablePayment, verifiedTreasuryPayment } from './paid-card-policy';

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
  const row = await app.db.query(deposits).findOne({
    where: { $or: [{ activationNoticeId: reference }, { businessNoticeId: reference }] },
  });
  if (!row || !acceptedReceipt(app, row)) return null;
  if (row.businessNoticeId === reference) {
    const owner = businessNoticeOwner();
    if (!owner || row.customerRef !== owner.customerRef || row.customerEmail !== owner.customerEmail ||
        row.productSlug !== owner.productSlug || row.issuerProvider !== owner.issuerProvider ||
        row.refundedAt || row.refundTxId || row.additionalPaymentReview) return null;
    const topup = row.checkoutKind === paidTopUp;
    if (topup) {
      if (!verifiedTreasuryPayment(row) || row.issuerState !== 'funded' || !row.topupReceiptId ||
          row.topupObservedCents !== row.topupCreditCents) return null;
    } else if (!releasablePayment(row)) return null;
    const receipt = notice(reference, row.customerRef, row.productSlug,
      topup ? 'business_topup' : 'business_payment', row.reference);
    if (!receipt) return null;
    return { ...receipt, receipt: {
      emailHash: createHash('sha256').update(owner.customerEmail).digest('hex'),
      grossCents: row.totalCents,
      ...(topup ? { creditedCents: row.topupObservedCents } : {}),
    } };
  }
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

// Recover only the pinned pilot's unique, paid direct order that reached issuer review
// before receipt delivery existed. A retained notice ID also covers a previous successful relay.
async function recoverBusinessReceipt(app: Core.Strapi) {
  const owner = businessNoticeOwner();
  if (!owner) return;
  const store = app.db.query(deposits);
  const where = {
    ...owner, checkoutKind: paidCheckout, totalCents: pilotIssueCents,
    paymentState: 'confirmed', sweepState: 'custody', issuerState: 'issuer_review',
    $or: [{ issuerReviewReason: 'issuer_confirmation_unavailable' }, { issuerReviewReason: 'card_type_closed' }],
    issuerAttempts: 3,
    activationNoticeId: { $null: true }, activationNotifyAt: { $null: true },
    businessNoticeId: { $null: true }, businessNotifyAt: { $null: true },
  };
  const rows = await store.findMany({ where, limit: 2 });
  if (rows.length !== 1) return;
  const row = rows[0];
  if (!releasablePayment(row) || !acceptedReceipt(app, row)) return;
  const proof = await app.db.query(events).findOne({
    where: { reference: row.reference, eventKind: 'business_received' }, select: ['id'],
  });
  if (proof) await store.updateMany({
    where: { ...where, id: row.id, reference: row.reference, txId: row.txId },
    data: { businessNoticeId: randomUUID(), businessNotifyAt: new Date() },
  });
}

export async function relayLiveNotices(app: Core.Strapi) {
  await recoverBusinessReceipt(app).catch(() => app.log.warn('Business receipt recovery deferred.'));
  const receipts = await relayNotices(app, deposits, 'businessNoticeId').catch(() => {
    app.log.warn('Business receipt relay deferred.');
    return true;
  });
  const activations = await relayNotices(app, deposits, 'activationNoticeId');
  return activations || receipts;
}

async function relayNotices(app: Core.Strapi, uid: typeof sales | typeof deposits,
  field: 'reference' | 'activationNoticeId' | 'businessNoticeId') {
  const store = app.db.query(uid);
  const due = field === 'businessNoticeId' ? 'businessNotifyAt' : 'activationNotifyAt';
  const pending = await store.findMany({
    where: { [due]: { $lte: new Date().toISOString() } },
    orderBy: { [due]: 'asc' }, select: ['id', field], limit: 20,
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
      where: { id: row.id, [field]: reference, [due]: { $notNull: true } },
      data: { [due]: response?.status === 202 ? null : new Date(Date.now() + 120000).toISOString() },
    });
    if (response?.status !== 202) break;
  }
  return (await store.count({ where: { [due]: { $notNull: true } } })) > 0;
}
