import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import {currentTopup,manualTopupCard,manualTopupEnabled} from './manual-topup';
import {cardDigest,topupProvider} from './manual-topup-evidence';
import { scorechainPolicy } from './scorechain';
import { assertLedgerReady, ledgerEnabled, markIssuerBalanceForRefresh } from './customer-ledger';
import { paidKeyAllows } from './issuers/paid-key';
import { izipayPaidTopUp } from './issuers/izipay';
import { cardRoute } from './issuers/registry';
import {
  businessProduct, businessWalletRequired, businessSubsidyLimit, businessRetailBps, minTopUpCents, pilotProduct, confirmedOrderFunds, flexProduct, liveOrders, liveTopUpConfig, orderReference,
  paidCheckout, paidTopUp, paidWebhookSecret,
} from './paid-card-policy';
import { events, transition } from './payment-events';
import { quoteTopUp } from './top-up';
import { listTopUpTariffs } from './top-up-settings';

const twoMinutes = 120_000;
const confirmations = { checkoutKind: paidTopUp, paymentState: 'confirmed', sweepState: 'confirmed', amlStatus: 'clear' };
const due = () => ({ issuerCheckAt: { $lte: new Date() } });
const invalid = () => new errors.ValidationError('Live top-up unavailable. Check the amount and card.');

export function canOfferLiveTopUp(app: Core.Strapi, buyer: Buyer, requested?: unknown) {
  const config = liveTopUpConfig(app);
  const product = pilotProduct(app, buyer, requested);
  return Boolean(config && product &&
    (scorechainPolicy().state === 'required' || (product===businessProduct && manualTopupEnabled(buyer))) &&
    (product !== businessProduct || businessSubsidyLimit(app, buyer) != null) &&
    process.env.TATUM_API_KEY?.trim() && paidWebhookSecret());
}

async function targetCard(app: Core.Strapi, owner: string, reference: string) {
  const row = await app.db.query(liveOrders).findOne({ where: {
    reference, customerRef: owner, checkoutKind: paidCheckout, productSlug: { $in: [flexProduct, businessProduct] },
    issuerProvider: 'izipay', paymentState: 'confirmed', issuerState: 'issued',
  } });
  if (!row?.issuerCardId || !paidKeyAllows(row.productSlug, owner, row.customerEmail) || row.issuerNetwork !== 'mastercard' || !/^\d{4}$/.test(row.issuerLast4)) return null;
  const { id } = cardRoute(row);
  return { id, reference, productSlug: row.productSlug, customerEmail: row.customerEmail,
    fundingReady: row.issuerStatus === 'active' && (
      !businessWalletRequired({ subject:owner, email:row.customerEmail }) ||
      Boolean(row.walletAcknowledgedAt && row.walletPreparedAt)),
    last4: row.issuerLast4, network: 'mastercard' as const };
}

function providerNet(gross: bigint, bps: number, network: number) {
  const rate = BigInt(bps);
  return (gross * (10000n - rate) + 5000n) / 10000n - BigInt(network);
}

export function liveTopUpAmounts(amount: number, retailBps: number, providerBps: number, networkCents: number, subsidyLimit = 0) {
  if (![amount, retailBps, providerBps, networkCents, subsidyLimit].every(n => Number.isSafeInteger(n) && n >= 0) ||
      amount < minTopUpCents || amount > 2147483647 || providerBps >= 10000 || retailBps >= 10000) return null;
  const gross = BigInt(amount);
  const { card: credit, fee } = quoteTopUp(gross, retailBps, 0);
  // Invert the provider formula in integer cents. The minimum, liquidity and fee terms are independent.
  const rate = 10000n - BigInt(providerBps);
  const numerator = (credit + BigInt(networkCents)) * 10000n - 5000n;
  const candidate = (numerator + rate - 1n) / rate;
  const min = candidate < 500n ? 500n : candidate;
  // Avoid half-cent ties where rounding the commission and rounding the credit diverge.
  const providerAmount = (min * BigInt(providerBps)) % 10000n === 5000n ? min + 1n : min;
  if (credit < 1n || providerAmount > gross + BigInt(subsidyLimit) || providerAmount > 2147483647n || providerNet(providerAmount, providerBps, networkCents) !== credit) return null;
  return { customerCents: amount, feeCents: Number(fee), creditCents: Number(credit), issuerCents: Number(providerAmount) };
}

// Quotes check current headroom. Recheck under the submission lock before the debit.
// Customer limits use gross receipts, independently of the shared issuer
// budget. One open order per owner prevents overlapping unpaid invoices.
export function withinBusinessLimits(gross: number, used: number) {
  return Number.isSafeInteger(gross) && gross >= minTopUpCents && gross <= 50_000 &&
    Number.isSafeInteger(used) && used >= 0 && used + gross <= 200_000;
}

async function customerRoom(db: Core.Strapi['db']['connection'], owner: string, gross: number) {
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const [{ used }] = await db('surf_live_tron_deposits')
    .where({ checkout_kind: paidTopUp, customer_ref: owner })
    .whereNotNull('issuer_attempt_at').whereRaw('(issuer_attempt_at >= ? OR issuer_state <> ?)', [midnight, 'funded'])
    .sum('total_cents as used');
  return withinBusinessLimits(gross, Number(used ?? 0));
}

async function usedFundingBudget(db: Core.Strapi['db']['connection']) {
  const midnight = new Date();
  midnight.setUTCHours(0, 0, 0, 0);
  const [{ used }] = await db('surf_live_tron_deposits').where('checkout_kind', paidTopUp)
    .whereNotNull('issuer_attempt_at').whereRaw('(issuer_attempt_at >= ? OR issuer_state <> ?)', [midnight, 'funded'])
    .sum('topup_gross_cents as used');
  return Number(used ?? 0);
}

export async function quoteLiveTopUp(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  const config = liveTopUpConfig(app);
  const { cardReference, grossCents } = input;
  if (!config || typeof cardReference !== 'string' || !orderReference.test(cardReference) ||
      typeof grossCents !== 'number' || !Number.isSafeInteger(grossCents) || grossCents < minTopUpCents || grossCents > config.maxCents)
    throw invalid();
  await assertLedgerReady(app);
  const card = await targetCard(app, buyer.subject, cardReference);
  if (!card || !canOfferLiveTopUp(app, buyer, card.productSlug)) throw invalid();
  const business = card.productSlug === businessProduct;
  const limit = business ? businessSubsidyLimit(app, buyer) : 0;
  if (limit === null || (business && (!card.fundingReady || card.customerEmail !== buyer.email))) throw invalid();
  if (business && manualTopupEnabled(buyer) && await manualTopupCard(app,buyer,cardReference)!==cardDigest(card.id)) throw invalid();
  if (business && !await customerRoom(app.db.connection, buyer.subject, grossCents)) throw invalid();
  const [terms, tariffs] = await Promise.all([
    izipayPaidTopUp().terms(card).catch(() => null), listTopUpTariffs(app, false),
  ]);
  const tariff = tariffs.find(row => row.purpose === (business ? 'apple_google_top_up_v1' : 'virtual_top_up_v1'));
  if (!terms || !tariff || (business && tariff.retailBps !== businessRetailBps)) throw invalid();
  const amount = liveTopUpAmounts(grossCents, tariff.retailBps, terms.bps, terms.networkCents, limit);
  if (!amount || terms.liquidityCents < amount.issuerCents ||
      (business && await usedFundingBudget(app.db.connection) + amount.issuerCents > config.dailyBudgetCents)) throw invalid();
  return { ...amount, cardReference };
}

type FundingOrder = import('./paid-card-policy').PaidEvidence & {
  id: number; reference: string; productSlug: string; customerRef: string; issuerAttemptAt: string;
  topupCardReference: string; topupGrossCents: number; topupCreditCents: number; topupReceiptId?: string;
};

async function reserveSubmission(app: Core.Strapi, id: number, maximum: number, budget: number) {
  const store = app.db.query(liveOrders);
  return app.db.transaction(async ({ trx }) => {
    // Serialize the budget and permanently consume this order's single submission slot before network I/O.
    await trx.raw('SELECT pg_advisory_xact_lock(1735082348, 43)');
    const where = { id, ...confirmations, ...due(), issuerState: 'not_requested', issuerAttemptAt: { $null: true } };
    const row = await store.findOne({ where });
    if (!row || !paidKeyAllows(row.productSlug, row.customerRef, row.customerEmail) ||
        !await confirmedOrderFunds(app, trx, row)) return null;
    if (row.amlProvider===topupProvider && !await currentTopup(app,row)) return null;
    if (row.productSlug === businessProduct && !await customerRoom(trx, row.customerRef, row.totalCents)) return null;
    if (row.totalCents > maximum || await usedFundingBudget(trx) + row.topupGrossCents > budget) return null;
    const issuerAttemptAt = new Date();
    const result = await transition(app, row.id, 'topup_requested', { where, data: {
      issuerAttemptAt, issuerState: 'issuing', issuerCheckAt: new Date(+issuerAttemptAt + twoMinutes),
    } });
    return result.count ? { ...row, issuerAttemptAt: issuerAttemptAt.toISOString() } as FundingOrder : null;
  });
}

async function reconcileReceipt(app: Core.Strapi, row: FundingOrder, receiptId: string, attribution?: { actor: string }) {
  const card = await targetCard(app, row.customerRef, row.topupCardReference);
  if (!card || card.productSlug !== row.productSlug ||
      (row.amlProvider===topupProvider && cardDigest(card.id)!==row.amlDetails?.manual?.cardHash)) throw invalid();
  const receipt = await izipayPaidTopUp().receipt(card.id, receiptId);
  const attempt = Date.parse(row.issuerAttemptAt);
  const created = Date.parse(receipt.createdAt);
  const creditAt = receipt.creditedAt ? new Date(receipt.creditedAt) : null;
  if (!Number.isFinite(attempt) || created < attempt - 5000 || created > attempt + twoMinutes ||
      receipt.grossCents !== row.topupGrossCents || (creditAt && (+creditAt < created || +creditAt > Date.now() + 5000))) throw invalid();
  const confirmed = receipt.state === 'credited' && receipt.netCents === row.topupCreditCents && creditAt !== null;
  const pending = receipt.state === 'pending' && Date.now() - attempt < 24 * 60 * 60_000;
  return app.db.transaction(async ({ trx }) => {
    if (attribution) {
      await trx.raw('SELECT pg_advisory_xact_lock(1735082345, hashtext(?))',[row.reference]);
      const assignment = await app.db.query(events).findOne({ where: { reference: row.reference, eventKind: { $in: ['take','release'] } }, orderBy: { id: 'desc' } });
      if (assignment?.eventKind !== 'take' || assignment.details?.actor !== attribution.actor) return false;
    }
    const where = { id: row.id, ...confirmations, issuerAttemptAt: row.issuerAttemptAt,
      topupReceiptId: row.topupReceiptId ?? { $null: true },
      issuerState: { $in: ['issuer_pending', 'issuer_review'] } };
    const current = await app.db.query(liveOrders).findOne({ where });
    if (!current || !await confirmedOrderFunds(app, trx, current)) return false;
    const result = await transition(app, row.id, confirmed ? 'topup_credited' : pending ? 'topup_pending' : 'topup_review', {
      where, data: {
        topupReceiptId: receiptId, topupObservedCents: receipt.netCents,
        issuerState: confirmed ? 'funded' : pending ? 'issuer_pending' : 'issuer_review',
        issuerReviewReason: confirmed || pending ? null : 'topup_amount_or_status',
        issuerCheckAt: pending ? new Date(Date.now() + twoMinutes) : null,
        ...(confirmed ? { openOrderKey: null, issuerLoadCents: receipt.netCents } : {}),
      },
    }, attribution ?? {});
    if (result.count && confirmed) await markIssuerBalanceForRefresh(trx, 'izipay:' + card.id, creditAt, true);
    return Boolean(result.count);
  });
}

export async function reconcileLiveCardTopUps(app: Core.Strapi) {
  if (!ledgerEnabled(app)) return;
  const store = app.db.query(liveOrders);
  const config = liveTopUpConfig(app);
  const rows = await store.findMany({ where: { ...confirmations, ...due(),
    issuerState: { $in: config ? ['not_requested', 'issuing', 'issuer_pending'] : ['issuing', 'issuer_pending'] },
  }, orderBy: [{ issuerCheckAt: 'asc' }, { id: 'asc' }], limit: 6 });
  for (const row of rows) {
    if (!paidKeyAllows(row.productSlug, row.customerRef, row.customerEmail)) continue;
    try {
      if (row.issuerState === 'issuing') {
        await transition(app, row.id, 'topup_submission_unknown', { where: { id: row.id, issuerState: 'issuing', ...due() },
          data: { issuerState: 'issuer_review', issuerCheckAt: null, issuerReviewReason: 'topup_receipt_required' } });
        continue;
      }
      if (row.issuerState === 'issuer_pending' && row.topupReceiptId) {
        const checkAt = new Date(Date.now() + twoMinutes);
        const claimed = await store.updateMany({ where: { id: row.id, issuerState: 'issuer_pending', ...due() }, data: { issuerCheckAt: checkAt } });
        if (claimed.count) await reconcileReceipt(app, row, row.topupReceiptId);
        continue;
      }
      if (!config || row.issuerState !== 'not_requested') continue;
      const target = await targetCard(app, row.customerRef, row.topupCardReference);
      const owner = { subject: row.customerRef, email: row.customerEmail };
      if (!target || target.productSlug !== row.productSlug || (row.productSlug === businessProduct &&
          (pilotProduct(app, owner) !== businessProduct || target.customerEmail !== owner.email || !target.fundingReady ||
            (row.surfSubsidyCents != null && row.surfSubsidyCents > (businessSubsidyLimit(app, owner) ?? -1))))) throw invalid();
      const issuer = izipayPaidTopUp();
      const terms = await issuer.terms(target);
      if (terms.liquidityCents < row.topupGrossCents ||
          providerNet(BigInt(row.topupGrossCents), terms.bps, terms.networkCents) !== BigInt(row.topupCreditCents)) {
        await transition(app, row.id, 'topup_terms_review', { where: { id: row.id, issuerState: 'not_requested', ...due() },
          data: { issuerCheckAt: new Date(Date.now() + 10 * 60_000), issuerReviewReason: 'topup_terms_or_liquidity' } });
        continue;
      }
      const claim = await reserveSubmission(app, row.id, config.maxCents, config.dailyBudgetCents);
      if (!claim) {
        await store.updateMany({ where: { id: row.id, issuerState: 'not_requested', ...due() },
          data: { issuerCheckAt: new Date(Date.now() + 10 * 60_000) } });
        continue;
      }
      const receiptId = await izipayPaidTopUp(claim).submit(target.id, claim.topupGrossCents, claim.reference);
      const saved = await transition(app, row.id, 'topup_receipt_received', {
        where: { id: row.id, issuerState: { $in: ['issuing', 'issuer_review'] }, topupReceiptId: { $null: true } },
        data: { topupReceiptId: receiptId, issuerState: 'issuer_pending', issuerCheckAt: new Date(Date.now() + twoMinutes) },
      });
      if (saved.count) await reconcileReceipt(app, { ...claim, topupReceiptId: receiptId }, receiptId);
    } catch {
      if (row.issuerState === 'issuer_pending' && Date.now() - Date.parse(row.issuerAttemptAt) > 24 * 60 * 60_000)
        await transition(app, row.id, 'topup_receipt_unverified', { where: { id: row.id, issuerState: 'issuer_pending' },
          data: { issuerState: 'issuer_review', issuerCheckAt: null, issuerReviewReason: 'topup_receipt_unverified' } });
      // A lost response, crash or malformed receipt must never lead to another POST.
      await store.updateMany({ where: { id: row.id, issuerState: 'not_requested', ...due() },
        data: { issuerCheckAt: new Date(Date.now() + 10 * 60_000) } });
      app.log.warn('IZIPAY top-up reconciliation deferred.');
    }
  }
}

export async function linkTopUpReceipt(app: Core.Strapi, reference: string, receiptId: unknown, actor: string) {
  if (!ledgerEnabled(app) || !orderReference.test(reference) || typeof receiptId !== 'string' ||
      !/^[A-Za-z0-9_-]{1,96}$/.test(receiptId) || !/^admin:[1-9]\d*$/.test(actor)) throw invalid();
  const row = await app.db.query(liveOrders).findOne({ where: { reference, ...confirmations, issuerState: 'issuer_review',
    issuerAttemptAt: { $notNull: true }, issuerReviewReason: { $in: ['topup_receipt_required','topup_amount_or_status','topup_receipt_unverified'] } } });
  if (!row || (row.topupReceiptId && row.topupReceiptId !== receiptId)) throw invalid();
  if (!await reconcileReceipt(app, row, receiptId, { actor })) throw invalid();
  return { reference };
}
