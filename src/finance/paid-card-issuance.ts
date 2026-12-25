import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { flexProduct, issuanceConfig, liveOrders, paidCheckout, releasablePayment } from './paid-card-policy';
import { transferClaims, transferKey, transition } from './payment-events';
import { izipayPaidFlex } from './issuers/izipay';
import { storedCardId } from './issuers/registry';
import { ledgerEnabled, ledgerSchema } from './customer-ledger';

const pendingStates = ['not_requested', 'issuing', 'issuer_pending'];
const minute = 60_000;
const leaseTime = 2 * minute;
const attemptLimit = 3;
const reviewAfter = 60 * minute;
const webhookProvider = 'izipay-paid-flex';
const reconcilableReviews = ['issuer_confirmation_unavailable','issuer_unavailable'];

const fundedOrder = {
  checkoutKind: paidCheckout, productSlug: flexProduct, issuerProvider: 'izipay',
  paymentState: 'confirmed', sweepState: 'confirmed', amlStatus: 'clear',
};
const activeOrder = {
  ...fundedOrder,
  $or: [{issuerState:{$in:pendingStates}}, {
    issuerState:'issuer_review', issuerReviewReason:{$in:reconcilableReviews},issuerAttempts:{$gt:0},
  }],
};

async function applyWebhookSignals(app: Core.Strapi) {
  const inbox = app.db.query('api::webhook-event.webhook-event');
  const orders = app.db.query(liveOrders);
  const events = await inbox.findMany({
    where: { provider: webhookProvider, signatureVerified: true, processingStatus: 'received' },
    orderBy: { id: 'asc' }, limit: 32,
  });
  for (const event of events) {
    const notice = event.issuerNotice;
    await app.db.transaction(async () => {
      // The signed notice schedules a read. Only an authenticated card lookup can advance issuance.
      if (notice?.cardId) {
        const id = storedCardId('izipay', notice.cardId);
        const matchingOrder = notice.reference ? {
          reference: notice.reference,
          $or: [{ issuerCardId: id }, { issuerCardId: { $null: true } }],
        } : { issuerCardId: id };
        await orders.updateMany({
          where: {
            $and:[activeOrder,matchingOrder], issuerAttemptAt: { $notNull: true },
            issuerLease: { $null: true },
          },
          data: { issuerCheckAt: new Date() },
        });
      }
      await inbox.updateMany({
        where: { id: event.id, processingStatus: 'received' }, data: { processingStatus: 'processed' },
      });
    });
  }
}

async function reserve(app: Core.Strapi, id: number, dailyBudgetCents: number, maxFeeCents: number) {
  const orders = app.db.query(liveOrders);
  const transfers = app.db.query(transferClaims);
  const now = new Date();
  const due = { $or: [{ issuerCheckAt: { $null: true } }, { issuerCheckAt: { $lte: now } }] };
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082348, 42)');
    const where = { id, $and:[activeOrder,due] };
    const row = await orders.findOne({ where });
    if (!row) return null;
    const deferMissingEvidence = async () => {
      await transition(app, row.id, 'issuer_missing_payment_evidence', {
        where, data: { issuerReviewReason:'missing_payment_evidence',issuerCheckAt:new Date(now.getTime()+24*60*minute) },
      });
      return null;
    };
    if (!releasablePayment(row)) return deferMissingEvidence();
    const claims = await transfers.findMany({
      where: { orderReference: row.reference, orderSlot: { $in: [row.reference + ':deposit', row.reference + ':treasury'] } },
      select: ['orderSlot','transferKey'],
    });
    const keys = new Map(claims.map(claim => [claim.orderSlot, claim.transferKey]));
    if (keys.get(row.reference + ':deposit') !== transferKey(row.txId, row.transferIndex) ||
        keys.get(row.reference + ':treasury') !== transferKey(row.treasuryTxId, row.treasuryTransferIndex))
      return deferMissingEvidence();
    if (app.db.dialect.client === 'postgres') {
      const backing = await trx.withSchema(ledgerSchema).table('order_funds')
        .where({ owner_ref: row.customerRef, order_ref: row.reference, treasury_confirmed: true }).first('held_usdt_micro');
      if (!backing || String(backing.held_usdt_micro) !== row.receivedUnits) return deferMissingEvidence();
    }
    if (!row.issuerAttemptAt) {
      const midnight = new Date(now);
      midnight.setUTCHours(0, 0, 0, 0);
      const [{ used }] = await trx('surf_live_tron_deposits')
        .where({ checkout_kind: paidCheckout })
        .whereNotNull('issuer_attempt_at')
        .whereRaw('(issuer_attempt_at >= ? OR (issuer_state <> ? AND refunded_at IS NULL))',
          [app.db.dialect.client === 'postgres' ? midnight : midnight.getTime(), 'issued'])
        .sum('issuer_fee_limit_cents as used');
      if (row.issuerFeeLimitCents > maxFeeCents || Number(used ?? 0) + row.issuerFeeLimitCents > dailyBudgetCents) {
        await transition(app, row.id, 'issuer_budget_wait', {
          where, data: { issuerCheckAt: new Date(now.getTime() + 10 * minute) },
        });
        return null;
      }
    }
    const lease = randomUUID();
    const updated = await transition(app, row.id, 'issuer_reserved', {
      where,
      data: {
        issuerState: row.issuerState === 'issuer_review' ? 'issuer_review' : 'issuing', issuerLease: lease,
        issuerAttemptAt: row.issuerAttemptAt ?? now,
        issuerCheckAt: new Date(now.getTime() + leaseTime),
      },
    });
    return updated.count ? { ...row, issuerLease: lease, issuerAttemptAt: row.issuerAttemptAt ?? now } : null;
  });
}

export async function reconcilePaidCards(app: Core.Strapi) {
  const config = issuanceConfig();
  if (!config || (app.db.dialect.client === 'postgres' && !ledgerEnabled(app))) return;
  await applyWebhookSignals(app);
  const orders = app.db.query(liveOrders);
  const [due, reviews] = await Promise.all([orders.findMany({
    where: {
      ...fundedOrder,issuerState:{$in:pendingStates},
      $or: [{ issuerCheckAt: { $null: true } }, { issuerCheckAt: { $lte: new Date() } }],
    },
    orderBy: [{ issuerCheckAt: 'asc' }, { id: 'asc' }],
    select: ['id'], limit: 4,
  }),orders.findMany({
    where:{...fundedOrder,issuerState:'issuer_review',issuerReviewReason:{$in:reconcilableReviews},
      issuerAttempts:{$gt:0},issuerCheckAt:{$lte:new Date()}},
    orderBy:{issuerCheckAt:'asc'},select:['id'],limit:2,
  })]);
  for (const { id } of [...due,...reviews]) {
    const row = await reserve(app, id, config.dailyBudgetCents, config.maxFeeCents).catch(() => {
      app.log.warn('Paid card reservation deferred.');
      return null;
    });
    if (!row) continue;
    const issuer = izipayPaidFlex();
    const readOnly = row.issuerState === 'issuer_review';
    const where = { id, issuerLease: row.issuerLease, issuerState: readOnly ? 'issuer_review' : 'issuing' };
    const pending = { issuerState: 'issuer_pending', issuerCheckAt: new Date(Date.now() + minute) };
    const finish = (kind: string, data: Record<string, unknown> = pending) =>
      transition(app, id, kind, {
        where, data: { issuerCheckAt: null, ...data, issuerLease: null },
      });
    const review = (reason: string) => finish('issuer_review', {
      issuerState: 'issuer_review', issuerReviewReason: reason,
      ...(row.issuerAttempts && reconcilableReviews.includes(reason) ? {issuerCheckAt:new Date(Date.now()+10*minute)} : {}),
    });
    const overdue = Date.now() - new Date(row.issuerAttemptAt).getTime() >= reviewAfter;
    const feeLimit = Math.min(row.issuerFeeLimitCents, config.maxFeeCents);
    try {
      if (row.issuerAttempts || row.issuerCardId) {
        const match = await issuer.find(row.reference, row.customerEmail, row.issuerCardId?.split(':').pop());
        if (match.state === 'issued') {
          if (match.feeCents < 1 || match.feeCents > feeLimit ||
              (row.issuerFeeCents != null && row.issuerFeeCents !== match.feeCents)) {
            await review('unexpected_issuer_fee');
          } else {
            await finish('issuer_issued', {
              issuerState: 'issued', issuerCardId: storedCardId('izipay', match.id),
              issuerFeeCents: match.feeCents, issuerLast4: match.last4,
              issuerNetwork: 'mastercard', issuerStatus: match.frozen ? 'frozen' : 'active',
              openOrderKey: null, issuerReviewReason: null,
            });
          }
          continue;
        }
        if (match.state === 'failed') {
          await finish('issuer_failed', {
            issuerState: 'issuer_failed', issuerReviewReason: 'customer_refund_review',
            issuerCardId: storedCardId('izipay', match.id), issuerFailedAt: new Date(),
          });
          continue;
        }
        if (match.state !== 'absent' || overdue || readOnly || row.issuerAttempts >= attemptLimit) {
          if (readOnly || overdue || (match.state === 'absent' && row.issuerAttempts >= attemptLimit))
            await review('issuer_confirmation_unavailable');
          else await finish('issuer_waiting');
          continue;
        }
      }
      if (overdue) {
        await review('issuer_unavailable');
        continue;
      }
      if (!await issuer.canIssue(feeLimit)) {
        await finish('issuer_terms_wait', {
          ...pending, issuerCheckAt: new Date(Date.now() + 5 * minute),
        });
        continue;
      }
      const attempt = await transition(app, id, 'issuer_request', {
        where, data: { issuerAttempts: (row.issuerAttempts ?? 0) + 1 },
      });
      if (!attempt.count) continue;
      const receipt = await issuer.issue(row.customerEmail, row.reference);
      const issuerCardId = storedCardId('izipay', receipt.id);
      if (receipt.feeCents != null && (receipt.feeCents < 1 || receipt.feeCents > feeLimit)) {
        await finish('issuer_review', {
          issuerState: 'issuer_review', issuerReviewReason: 'unexpected_issuer_fee',
          issuerCardId, issuerFeeCents: receipt.feeCents,
        });
      } else {
        await finish('issuer_accepted', { ...pending, issuerCardId, issuerFeeCents: receipt.feeCents });
      }
    } catch {
      if (overdue) await review('issuer_confirmation_unavailable');
      else await finish('issuer_reconciliation_needed');
    }
  }
}
