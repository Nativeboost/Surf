import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { businessKeyStatus, paidKeyAllows } from './issuers/paid-key';
import { izipayPaidCard } from './issuers/izipay';
import { manualProvider } from './manual-aml-evidence';
import { businessProduct, confirmedOrderFunds, liveOrders, orderReference, paidCheckout,
  pilotIssueCents, releasablePayment } from './paid-card-policy';
import { events, transition } from './payment-events';

// Old issue requests lost the 403 response. A sales operator can attest to the
// matching entry in IZIPAY's request log. The list alone cannot establish closure.
export async function recordBusinessClosure(app: Core.Strapi, reference: string, requestId: unknown,
  attested: unknown, actor: string) {
  const invalid = () => new errors.ValidationError('Сверьте заказ, владельца задачи и журнал IZIPAY.');
  if (!orderReference.test(reference) || typeof requestId !== 'string' || !/^[1-9]\d{0,15}$/.test(requestId) ||
      attested !== true || !/^admin:[1-9]\d*$/.test(actor) || !businessKeyStatus().businessKeyBound) throw invalid();
  const empty = { $null: true };
  const match = {
    reference, checkoutKind: paidCheckout, productSlug: businessProduct, issuerProvider: 'izipay',
    paymentState: 'confirmed', sweepState: 'custody', amlProvider: manualProvider, amlStatus: 'clear',
    totalCents: pilotIssueCents, issuerState: 'issuer_review', issuerReviewReason: 'issuer_confirmation_unavailable',
    issuerAttempts: 3, issuerLease: empty, issuerFeeCents: empty, issuerCardId: empty, refundedAt: empty,
    refundTxId: empty, paymentReviewReason: empty, $or: [{additionalPaymentReview:false}, {additionalPaymentReview:empty}],
  };
  const orders = app.db.query(liveOrders);
  const assigned = async () => {
    const last = await app.db.query(events).findOne({
      where: { reference, eventKind: { $in: ['take','release'] } }, orderBy: { id: 'desc' },
    });
    return last?.eventKind === 'take' && last.details?.actor === actor;
  };
  const order = await orders.findOne({ where: match });
  if (!order || !paidKeyAllows(order.productSlug, order.customerRef, order.customerEmail) ||
      !releasablePayment(order) || !await assigned()) throw invalid();
  // Use the same signed account as the original order. Never retry a purchase.
  if (!await izipayPaidCard(businessProduct).noOpenCard(order.customerEmail))
    throw new errors.ValidationError('У клиента уже есть карта или заявка IZIPAY. Проверьте её статус.');
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082345, hashtext(?))',[reference]);
    const where = { ...match, id: order.id, customerRef: order.customerRef, customerEmail: order.customerEmail,
      txId: order.txId, transferIndex: order.transferIndex };
    const current = await orders.findOne({ where });
    if (!current || !await assigned() || !releasablePayment(current) ||
        !await confirmedOrderFunds(app, trx, current)) throw invalid();
    const result = await transition(app, order.id, 'issuer_closure_attested', {
      where, data: { issuerReviewReason: 'card_type_closed', issuerCheckAt: new Date(Date.now() + 86400000) },
    }, { actor, issuerHttpStatus: 403, issuerRequestId: requestId });
    if (result.count !== 1) throw invalid();
    return { reference };
  });
}
