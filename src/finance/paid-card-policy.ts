import type { Core } from '@strapi/strapi';
import { paidKeyAllows, paidKeySource } from './issuers/paid-key';
import { manualProvider } from './manual-aml-evidence';
import { amlCleared, type ScreenedPayment } from './amlbot';
import { scorechainPolicy } from './scorechain';
import { transferClaims, transferKey, txHash } from './payment-events';
import { ledgerEnabled, ledgerSchema, receiptLedgerReady } from './customer-ledger';
import { emailIdentity } from '../customer/email-code';
import type { Buyer } from '../customer/invoice';

export const paidCheckout = 'paid_izipay';
export const paidTopUp = 'izipay_topup';
export const managedIntake = [paidCheckout, paidTopUp] as const;
export const hasManagedIntake = (kind: unknown) => kind === paidCheckout || kind === paidTopUp;

export const businessProduct = 'apple-google-pay';
export const pilotIssueCents = 500;
export const businessRetailBps = 350;
export const minTopUpCents = 500;

// The pinned Business owner can fund an active card independently of
// device enrolment. Dedicated issuer credentials keep the original order.
export function businessWalletRequired(buyer: Buyer) {
  return paidKeySource() !== 'IZIPAY_FLEX_PILOT' ||
    !paidKeyAllows(businessProduct, buyer.subject, buyer.email);
}

// The opt-in requires both verified Business identifiers. The existing daily
// budgets still apply to the full debit, including Surf's contribution.
export function businessSubsidyLimit(app: Core.Strapi, buyer: Buyer) {
  const raw = process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS ?? '';
  return pilotProduct(app, buyer) === businessProduct && /^[1-9]\d{0,9}$/.test(raw) &&
    Number(raw) <= 2147483647 ? Number(raw) : null;
}

// Only the pinned identity API supplies these fields. A partial match isolates
// test data, but must NEVER authorize an invoice, issuance or top-up.
function boundBusinessSubject(buyer: Buyer) {
  return /^surf-account-[1-9]\d*$/.test(buyer.subject) &&
    buyer.subject === process.env.SURF_BUSINESS_PILOT_SUBJECT;
}

export function liveOnly(buyer: Buyer) {
  return boundBusinessSubject(buyer) ||
    emailIdentity(process.env.SURF_BUSINESS_PILOT_EMAIL) === buyer.email;
}

// The signup invitation alone never grants Business. Both products can be
// selected only by the same fully pinned account with both invitations.
export function businessInvitation(buyer: Buyer) {
  return /^surf-account-[1-9]\d*$/.test(buyer.subject) &&
    emailIdentity(process.env.SURF_BUSINESS_PILOT_EMAIL) === buyer.email &&
    (boundBusinessSubject(buyer) || (!process.env.SURF_BUSINESS_PILOT_SUBJECT &&
      emailIdentity(process.env.SURF_PAID_PILOT_EMAIL) !== buyer.email));
}

export function dualInvitation(buyer: Buyer) {
  return boundBusinessSubject(buyer) && businessInvitation(buyer) &&
    emailIdentity(process.env.SURF_PAID_PILOT_EMAIL) === buyer.email;
}

// Display only. A pinned, verified owner keeps their advertised price while
// checkout is disabled or a casing difference is being resolved.
// Do not use this predicate to issue a quote, invoice or card.
export function canShowBusinessPrice(buyer: Buyer) {
  if (!process.env.SURF_BUSINESS_PILOT_SUBJECT) return businessInvitation(buyer);
  const invited = emailIdentity(process.env.SURF_BUSINESS_PILOT_EMAIL);
  return boundBusinessSubject(buyer) && invited !== null && invited === emailIdentity(buyer.email);
}

export function pilotProduct(app: Core.Strapi, buyer: Buyer, requested?: unknown) {
  if (!paidKeyAllows(requested === undefined ? businessProduct : requested, buyer.subject, buyer.email)) return null;
  const flex = emailIdentity(process.env.SURF_PAID_PILOT_EMAIL);
  if (liveOnly(buyer)) {
    if (!boundBusinessSubject(buyer) || !businessInvitation(buyer) ||
        process.env.SURF_BUSINESS_PILOT_ENABLED !== 'true' || !ledgerEnabled(app)) return null;
    if (requested === flexProduct) return dualInvitation(buyer) ? flexProduct : null;
    return requested === undefined || requested === businessProduct ? businessProduct : null;
  }
  if (requested !== undefined && requested !== flexProduct) return null;
  return app.db.dialect.client !== 'postgres' || flex === buyer.email ? flexProduct : null;
}

export function pilotCheckoutFor(app: Core.Strapi, buyer: Buyer) {
  return pilotProduct(app, buyer) !== null;
}

export function liveTopUpConfig(app: Core.Strapi) {
  return ledgerEnabled(app) && process.env.SURF_PAID_IZIPAY_TOPUP_ENABLED === 'true' &&
    paidKeySource() ? topUpLimits() : null;
}

// Validate the limits independently so a preflight can check them with payments off.
export function topUpLimits() {
  const maxCents = Number(process.env.SURF_IZIPAY_MAX_TOPUP_CENTS);
  const dailyBudgetCents = Number(process.env.SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS);
  return Number.isSafeInteger(maxCents) && maxCents >= 500 && maxCents <= 2147483647 &&
    Number.isSafeInteger(dailyBudgetCents) && dailyBudgetCents >= maxCents && dailyBudgetCents <= 2147483647
    ? { maxCents, dailyBudgetCents } : null;
}
export const flexProduct = 'virtual-card';
export const liveOrders = 'api::live-deposit.live-deposit';
export const orderReference = /^live-[a-f0-9]{32}$/;

export function paidWebhookSecret() {
  const secret = process.env.IZIPAY_FLEX_WEBHOOK_SECRET;
  if (!secret || secret !== secret.trim() ||
      [process.env.IZIPAY_FLEX_ISSUE_KEY, process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET,
        process.env.IZIPAY_FLEX_PILOT_KEY, process.env.IZIPAY_FLEX_PILOT_SIGNING_SECRET,
        process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET, process.env.IZIPAY_SANDBOX_WEBHOOK_SECRET].includes(secret))
    return null;
  return secret;
}

export function issuanceConfig() {
  const maxFeeCents = Number(process.env.SURF_IZIPAY_MAX_ISSUE_CENTS);
  const dailyBudgetCents = Number(process.env.SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS);
  if (process.env.SURF_PAID_IZIPAY_ENABLED !== 'true' ||
      !paidKeySource() ||
      !Number.isSafeInteger(maxFeeCents) || maxFeeCents < 1 ||
      !Number.isSafeInteger(dailyBudgetCents) || dailyBudgetCents < maxFeeCents || dailyBudgetCents > 2147483647)
    return null;
  return { maxFeeCents, dailyBudgetCents };
}

export function paidCheckoutConfig() {
  if (scorechainPolicy().state !== 'required') return null;
  return process.env.TATUM_API_KEY?.trim() && paidWebhookSecret() ? issuanceConfig() : null;
}

export type PaidEvidence = ScreenedPayment & {
  checkoutKind?: string;
  productSlug: string;
  issuerProvider?: string;
  totalCents: number;
  issuerFeeLimitCents?: number;
  surfSubsidyCents?: number | null;
  topupGrossCents?: number;
  topupCreditCents?: number;
  paymentState: string;
  sweepState?: string;
  sweepTxId?: string;
  signedSweep?: unknown;
  paymentReviewReason?: string;
  refundedAt?: string;
  refundTxId?: string;
  treasuryTxId?: string;
  treasuryTransferIndex?: number;
  paidAt?: string;
  receivedAt?: string;
};

// Only the confirmed deposit is common to both settlement routes.
function verifiedDeposit(row: PaidEvidence) {
  const subsidy = row.surfSubsidyCents ?? 0;
  if (!Number.isSafeInteger(subsidy) || subsidy < 0 || (row.surfSubsidyCents != null && row.productSlug !== businessProduct))
    return false;
  const validProduct = row.productSlug === flexProduct || (row.productSlug === businessProduct &&
    (row.checkoutKind === paidCheckout ? row.totalCents === pilotIssueCents :
      row.totalCents >= minTopUpCents && Number.isSafeInteger(row.topupGrossCents) &&
      Math.max(0, row.topupGrossCents! - row.totalCents) === subsidy &&
      row.topupCreditCents === row.totalCents - Math.floor((row.totalCents * businessRetailBps + 5000) / 10000)));
  return hasManagedIntake(row.checkoutKind) && validProduct &&
    row.issuerProvider === 'izipay' && Number.isSafeInteger(row.totalCents) && row.totalCents > 0 &&
    row.paymentState === 'confirmed' &&
    row.amlStatus === 'clear' && amlCleared(row) &&
    row.receivedUnits === String(BigInt(row.totalCents) * 10000n) &&
    txHash.test(row.txId ?? '') && Number.isSafeInteger(row.transferIndex) && row.transferIndex! >= 0 &&
    Boolean(row.receivedAt && row.paidAt);
}

export function verifiedTreasuryPayment(row: PaidEvidence) {
  return row.sweepState === 'confirmed' && verifiedDeposit(row) &&
    txHash.test(row.treasuryTxId ?? '') && Number.isSafeInteger(row.treasuryTransferIndex) &&
    row.treasuryTransferIndex! >= 0;
}

// A card purchase can be backed by the isolated Surf receiving address.
// No top-up, refund, disputed receipt or in-flight transfer qualifies.
function custodyPayment(row: PaidEvidence) {
  return row.sweepState === 'custody' && row.checkoutKind === paidCheckout &&
    row.productSlug === businessProduct && row.amlProvider === manualProvider &&
    row.treasuryTxId == null && row.treasuryTransferIndex == null && row.signedSweep == null &&
    row.sweepTxId == null && row.paymentReviewReason == null && row.refundTxId == null &&
    row.refundedAt == null && !row.additionalPaymentReview && verifiedDeposit(row);
}

function verifiedPayment(row: PaidEvidence) {
  return row.sweepState === 'custody' ? custodyPayment(row) : verifiedTreasuryPayment(row);
}

export function releasablePayment(row: PaidEvidence) {
  return row.checkoutKind === paidCheckout && verifiedPayment(row) &&
    Number.isSafeInteger(row.issuerFeeLimitCents) && row.issuerFeeLimitCents! > 0 && Math.max(0, row.issuerFeeLimitCents! - row.totalCents) === (row.surfSubsidyCents ?? 0);
}

export async function confirmedOrderFunds(app: Core.Strapi, trx: Core.Strapi['db']['connection'],
  row: PaidEvidence & { reference: string; customerRef: string }) {
  if (!verifiedPayment(row)) return false;
  const custody = row.sweepState === 'custody';
  const claims = await app.db.query(transferClaims).findMany({
    where: { orderReference: row.reference },
    select: ['orderSlot', 'transferKey'],
  });
  const keys = new Map(claims.map(claim => [claim.orderSlot, claim.transferKey]));
  const receipt = transferKey(row.txId!, row.transferIndex!);
  if (keys.get(row.reference + ':deposit') !== receipt) return false;
  if (custody) {
    if (claims.length !== 1 || !ledgerEnabled(app) || !await receiptLedgerReady(trx)) return false;
    const deposit = await trx.withSchema(ledgerSchema).table('movements').where({
      owner_ref: row.customerRef, order_ref: row.reference, kind:'deposit', currency:'USDT',
      amount_minor: row.receivedUnits, evidence_ref: receipt,
    }).first('order_ref');
    if (!deposit) return false;
  } else if (keys.get(row.reference + ':treasury') !== transferKey(row.treasuryTxId!, row.treasuryTransferIndex!)) return false;
  if (app.db.dialect.client !== 'postgres') return true;
  const backing = await trx.withSchema(ledgerSchema).table('order_funds')
    .where({ owner_ref: row.customerRef, order_ref: row.reference, treasury_confirmed: !custody }).first('held_usdt_micro');
  return Boolean(backing && String(backing.held_usdt_micro) === row.receivedUnits);
}

// Strapi creates the column-level UNIQUE constraints with the models. This
// PostgreSQL check also rejects invalid cross-column issuance states on direct DB writes.
export async function protectPaidOrderStates(app: Core.Strapi) {
  if (app.db.dialect.client !== 'postgres') return;
  await app.db.transaction(async ({ trx }) => {
    await trx.raw('SELECT pg_advisory_xact_lock(1735082348, 41)');
    const table = 'surf_live_tron_deposits';
    const claims = 'surf_live_transfer_claims';
    const hasConstraint = (relation: string, name: string) => trx('pg_constraint').where('conname', name)
      .whereRaw('conrelid = to_regclass(?)', [relation]).first();
    const previous = 'surf_paid_izipay_evidence_check';
    const revised = 'surf_paid_izipay_evidence_v2';
    const evidence = 'surf_paid_izipay_evidence_v5';
    const topup = 'surf_izipay_topup_evidence_v2';
    const subsidy = 'surf_business_subsidy_v1';
    const screening = 'surf_izipay_aml_v4_topup';
    // Only the reserved pilot may wait for both signatures after receipt.
    // Its unsigned record is an exact marker and cannot move funds or issue.
    // A NULL provider belongs to the pre-cutover path. Never backfill it from today's policy.
    if (!await hasConstraint(table, screening)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? CHECK (
      (prior_business_review IS NULL OR (aml_provider IS NOT DISTINCT FROM 'amlbot_business_v1'
        AND prior_business_review->'manual'->>'intake' IS NOT DISTINCT FROM 'reserved_tron_5_v1'
        AND prior_business_review->'manual'->'admission'->>'decision' IS NOT DISTINCT FROM 'pass'
        AND prior_business_review->'manual'->'transfer'->>'decision' IS NOT DISTINCT FROM 'pass'
        AND prior_business_review->'manual'->'admission'->>'signature' IS NOT NULL
        AND prior_business_review->'manual'->'transfer'->>'signature' IS NOT NULL))
      AND ((aml_provider IS NULL AND (aml_details->'manual') IS NULL AND (aml_details->'tatumSender') IS NULL) OR (
        aml_provider IS NOT DISTINCT FROM 'amlbot_business_v1'
        AND checkout_kind IS NOT DISTINCT FROM 'paid_izipay'
        AND product_slug IS NOT DISTINCT FROM 'apple-google-pay'
        AND total_cents IS NOT DISTINCT FROM 500 AND issuer_provider IS NOT DISTINCT FROM 'izipay'
        AND customer_ref IS NOT NULL AND customer_email IS NOT NULL AND scorechain_minimum IS NULL
        AND aml_status IS NOT NULL AND aml_status IN ('required','queued','checking','pending','clear','review')
        AND aml_details IS NOT NULL AND aml_details->'manual' IS NULL AND aml_details->'scorechain' IS NULL
        AND coalesce(aml_details->>'threshold' ~ '^([1-9][0-9]{0,1}|100)$', false)
        AND (aml_status <> 'clear' OR coalesce((
          aml_details->>'tatumSender' = 'not_listed' AND aml_details->>'uid' ~ '^[A-Za-z0-9_-]{1,128}$'
          AND aml_details->>'reference' = reference AND aml_details->>'txId' = tx_id
          AND aml_details->>'address' = address AND aml_details->>'transferIndex' = transfer_index::text
          AND aml_details->>'units' = '5000000' AND received_units = '5000000'
          AND aml_details->'reason' IS NULL AND jsonb_typeof((aml_details->'score')::jsonb)='number'
          AND (aml_details->>'score')::numeric >= 0
          AND (aml_details->>'score')::numeric * 100 < (aml_details->>'threshold')::numeric
          AND received_at BETWEEN opened_at AND expires_at
        ),false))
      ) OR (
        aml_provider IS NOT DISTINCT FROM 'manual_business_v1' AND scorechain_minimum IS NULL
        AND checkout_kind IS NOT DISTINCT FROM 'paid_izipay'
        AND product_slug IS NOT DISTINCT FROM 'apple-google-pay'
        AND total_cents IS NOT DISTINCT FROM 500 AND issuer_provider IS NOT DISTINCT FROM 'izipay'
        AND customer_ref IS NOT NULL AND customer_email IS NOT NULL
        AND aml_status IS NOT NULL AND aml_status IN ('required','pending','clear','review')
        AND aml_details->'scorechain' IS NULL AND aml_details->'uid' IS NULL
        AND ((
          aml_details->'manual'->'supersededBy' IS NULL
          AND aml_details->'manual'->'admission'->>'decision' IS NOT DISTINCT FROM 'pass'
          AND aml_details->'manual'->'admission'->>'signature' IS NOT NULL
          AND (aml_details->'manual'->'intake' IS NULL OR aml_status = 'clear' OR (
            aml_status = 'review' AND aml_details->'manual'->>'sender' IS NOT NULL
            AND aml_details->'manual'->'transfer'->>'decision' IS NOT DISTINCT FROM 'hold'
            AND aml_details->'manual'->'transfer'->>'signature' IS NOT NULL
          ))
        ) OR (
          aml_status <> 'clear' AND aml_details::jsonb IS NOT DISTINCT FROM
            '{"manual":{"intake":"reserved_tron_5_v1"}}'::jsonb
        ) OR coalesce(
          aml_details::jsonb = jsonb_build_object('manual', jsonb_build_object(
            'intake', 'reserved_tron_5_v1', 'supersededBy', aml_details->'manual'->>'supersededBy'))
          AND aml_details->'manual'->>'supersededBy' ~ '^live-[a-f0-9]{32}$'
          AND aml_details->'manual'->>'supersededBy' <> reference
          AND open_order_key IS NULL AND aml_status = 'required'
          AND sweep_state IS NULL AND received_at IS NULL
          AND refund_tx_id IS NULL AND refunded_at IS NULL AND additional_payment_review IS NOT TRUE
          AND ((payment_state = 'expired' AND next_check_at IS NOT NULL AND payment_review_reason IS NULL)
            OR (payment_state = 'review' AND payment_review_reason IN
              ('late_transfer','multiple_transfers','incomplete_history'))), false))
        AND (aml_details->'manual'->'intake' IS NULL OR coalesce(
          customer_ref = 'surf-account-6' AND aml_details->'manual'->>'intake' = 'reserved_tron_5_v1'
          AND (aml_status = 'clear' OR (
            issuer_state = 'not_requested' AND issuer_attempt_at IS NULL AND issuer_card_id IS NULL
            AND paid_at IS NULL AND treasury_tx_id IS NULL AND treasury_transfer_index IS NULL
            AND signed_sweep IS NULL AND sweep_tx_id IS NULL
            AND ((
              aml_status = 'required' AND payment_state IN ('allocating','awaiting','expired')
              AND sweep_state IS NULL AND tx_id IS NULL AND transfer_index IS NULL
              AND received_units IS NULL AND received_at IS NULL
            ) OR (
              aml_status = 'pending' AND payment_state = 'received' AND sweep_state = 'waiting'
              AND received_units = '5000000' AND tx_id IS NOT NULL AND transfer_index >= 0
              AND received_at IS NOT NULL AND payment_review_reason IS NULL
            ) OR (
              aml_status IN ('required','review') AND payment_state = 'review'
              AND (sweep_state IS NULL OR sweep_state = 'review')
            ))
          )), false))
        AND (aml_status <> 'clear' OR (
          received_units IS NOT DISTINCT FROM '5000000' AND tx_id IS NOT NULL
          AND transfer_index IS NOT NULL AND transfer_index >= 0 AND received_at IS NOT NULL
          AND aml_details->'manual'->>'sender' IS NOT NULL
          AND aml_details->'manual'->'transfer'->>'decision' IS NOT DISTINCT FROM 'pass'
          AND aml_details->'manual'->'transfer'->>'signature' IS NOT NULL
        ))
      ) OR (
        aml_provider IS NOT DISTINCT FROM 'manual_business_topup_v1' AND coalesce((
          checkout_kind = 'izipay_topup' AND product_slug = 'apple-google-pay' AND issuer_provider = 'izipay'
          AND total_cents BETWEEN 500 AND 50000 AND scorechain_minimum IS NULL
          AND customer_ref IS NOT NULL AND customer_email IS NOT NULL AND surf_subsidy_cents IS NOT NULL
          AND topup_card_reference ~ '^live-[0-9a-f]{32}$' AND sweep_state IS DISTINCT FROM 'custody'
          AND aml_details->'manual'->>'intake' = 'business_topup_v1'
          AND aml_details->'manual'->>'cardHash' ~ '^[0-9a-f]{64}$'
          AND aml_details->'scorechain' IS NULL AND aml_details->'uid' IS NULL AND aml_details->'tatumSender' IS NULL
          AND ((
            aml_status = 'clear' AND received_units = (total_cents::bigint * 10000)::text
            AND tx_id ~ '^[0-9a-f]{64}$' AND transfer_index >= 0 AND received_at BETWEEN opened_at AND expires_at
            AND aml_details->'manual'->>'sender' ~ '^41[0-9a-f]{40}$'
            AND aml_details->'manual'->>'screeningEventId' ~ '^[0-9a-f]{32}$'
            AND aml_details->'manual'->'admission'->>'decision' = 'pass'
            AND aml_details->'manual'->'admission'->>'signature' IS NOT NULL
            AND aml_details->'manual'->'transfer'->>'decision' = 'pass'
            AND aml_details->'manual'->'transfer'->>'signature' IS NOT NULL
          ) OR (
            issuer_state = 'not_requested' AND issuer_attempt_at IS NULL AND paid_at IS NULL
            AND treasury_tx_id IS NULL AND treasury_transfer_index IS NULL AND signed_sweep IS NULL AND sweep_tx_id IS NULL
            AND ((aml_status = 'required' AND payment_state IN ('allocating','awaiting','expired') AND sweep_state IS NULL)
              OR (aml_status = 'pending' AND payment_state = 'received' AND sweep_state = 'waiting'
                AND received_units = (total_cents::bigint * 10000)::text AND payment_review_reason IS NULL
                AND tx_id IS NOT NULL AND transfer_index >= 0 AND received_at IS NOT NULL)
              OR (aml_status IN ('required','review') AND payment_state = 'review'
                AND (sweep_state IS NULL OR sweep_state = 'review')))
          ))
        ),false)
      ) OR (
        aml_details->'manual' IS NULL AND
        aml_provider IS NOT DISTINCT FROM 'scorechain' AND checkout_kind IS NOT NULL
        AND checkout_kind IN ('paid_izipay', 'izipay_topup')
        AND issuer_provider IS NOT DISTINCT FROM 'izipay' AND aml_status IS NOT NULL
        AND scorechain_minimum IS NOT NULL AND scorechain_minimum BETWEEN 1 AND 100
        AND (aml_status <> 'clear' OR (
          aml_details->'scorechain'->>'id' IS NOT NULL
          AND aml_details->'scorechain'->>'minimum' IS NOT DISTINCT FROM scorechain_minimum::text
          AND aml_details->'scorechain'->>'reason' IS NULL AND aml_details->>'reason' IS NULL
        ))
      ))
    )`, [table, screening]);
    // Only validated, superseded reservations release the slot. Signed reports
    // and ordinary expired invoices still count. Install before retiring v1.
    await trx.raw(`CREATE UNIQUE INDEX IF NOT EXISTS surf_single_business_review_v2
      ON ?? (aml_provider) WHERE aml_provider = 'manual_business_v1'
        AND aml_details->'manual'->'supersededBy' IS NULL`,[table]);
    await trx.raw('DROP INDEX IF EXISTS surf_single_business_review');
    if (!await hasConstraint(table, subsidy)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? CHECK (
      (surf_subsidy_cents IS NULL OR (
        product_slug IS NOT DISTINCT FROM 'apple-google-pay' AND issuer_provider IS NOT DISTINCT FROM 'izipay'
        AND checkout_kind IS NOT NULL AND checkout_kind IN ('paid_izipay','izipay_topup')
        AND surf_subsidy_cents >= 0 AND total_cents IS NOT NULL
        AND surf_subsidy_cents = greatest(0, (CASE WHEN checkout_kind = 'paid_izipay'
          THEN issuer_fee_limit_cents ELSE topup_gross_cents END)::bigint - total_cents)
      ))
      AND (wallet_acknowledged_at IS NULL OR (wallet_prepared_at IS NOT NULL
        AND wallet_acknowledged_at >= wallet_prepared_at))
      AND (wallet_prepared_at IS NULL OR (checkout_kind IS NOT DISTINCT FROM 'paid_izipay'
        AND product_slug IS NOT DISTINCT FROM 'apple-google-pay' AND issuer_state IS NOT DISTINCT FROM 'issued'))
    )`, [table, subsidy]);
    if (!await hasConstraint(table, evidence)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? CHECK (
      checkout_kind IS DISTINCT FROM 'paid_izipay' OR (
        (product_slug IS NOT DISTINCT FROM 'virtual-card'
          OR (product_slug IS NOT DISTINCT FROM 'apple-google-pay' AND total_cents = 500))
        AND issuer_provider IS NOT DISTINCT FROM 'izipay'
        AND total_cents IS NOT NULL AND issuer_fee_limit_cents IS NOT NULL
        AND issuer_fee_limit_cents > 0 AND total_cents::bigint + coalesce(surf_subsidy_cents, 0) >= issuer_fee_limit_cents
        AND aml_status IS NOT NULL AND issuer_state IS NOT NULL
        AND (issuer_state = 'not_requested' OR (
          payment_state IS NOT DISTINCT FROM 'confirmed'
          AND aml_status IS NOT DISTINCT FROM 'clear' AND aml_details IS NOT NULL
          AND received_units IS NOT DISTINCT FROM (total_cents::bigint * 10000)::text
          AND tx_id IS NOT NULL AND transfer_index IS NOT NULL AND transfer_index >= 0
          AND paid_at IS NOT NULL AND received_at IS NOT NULL
          AND ((sweep_state IS NOT DISTINCT FROM 'confirmed' AND treasury_tx_id IS NOT NULL
                AND treasury_transfer_index IS NOT NULL AND treasury_transfer_index >= 0)
            OR (sweep_state IS NOT DISTINCT FROM 'custody'
                AND aml_provider IS NOT NULL AND aml_provider IN ('manual_business_v1','amlbot_business_v1')
                AND treasury_tx_id IS NULL AND treasury_transfer_index IS NULL
                AND sweep_tx_id IS NULL AND signed_sweep IS NULL
                AND refund_tx_id IS NULL AND refunded_at IS NULL AND payment_review_reason IS NULL))
        ))
        AND (issuer_state <> 'issued' OR (
          issuer_card_id IS NOT NULL AND issuer_last_4 IS NOT NULL
          AND issuer_network IS NOT DISTINCT FROM 'mastercard'
          AND issuer_fee_cents IS NOT NULL AND issuer_fee_cents > 0
          AND issuer_fee_cents <= issuer_fee_limit_cents
        ))
      )
    )`, [table, evidence]);
    if (!await hasConstraint(table, topup)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? CHECK (
      checkout_kind IS DISTINCT FROM 'izipay_topup' OR (
        topup_card_reference IS NOT NULL AND topup_card_reference <> reference
        AND topup_gross_cents IS NOT NULL AND topup_credit_cents IS NOT NULL
        AND topup_credit_cents > 0 AND topup_gross_cents >= 500
        AND total_cents IS NOT NULL AND topup_credit_cents <= topup_gross_cents
        AND topup_gross_cents <= total_cents::bigint + coalesce(surf_subsidy_cents, 0)
        AND (product_slug IS DISTINCT FROM 'apple-google-pay' OR (
          total_cents >= 500 AND topup_credit_cents = total_cents - (total_cents::bigint * 350 + 5000) / 10000
        ))
        AND issuer_state IN ('not_requested', 'issuing', 'issuer_pending', 'issuer_review', 'funded')
        AND (issuer_attempt_at IS NULL OR (
          payment_state IS NOT DISTINCT FROM 'confirmed' AND sweep_state IS NOT DISTINCT FROM 'confirmed'
          AND aml_status IS NOT DISTINCT FROM 'clear' AND aml_details IS NOT NULL
          AND received_units IS NOT DISTINCT FROM (total_cents::bigint * 10000)::text
          AND tx_id IS NOT NULL AND transfer_index >= 0 AND treasury_tx_id IS NOT NULL AND treasury_transfer_index >= 0
          AND paid_at IS NOT NULL AND received_at IS NOT NULL
        ))
        AND (issuer_state <> 'funded' OR (
          issuer_attempt_at IS NOT NULL AND topup_receipt_id IS NOT NULL
          AND topup_observed_cents IS NOT DISTINCT FROM topup_credit_cents
        ))
      )
    )`, [table, topup]);
    // No provider handover. Preserve old reports and the decision pinned to each receipt.
    const pinned = await trx('pg_trigger').where('tgname','surf_keep_business_evidence')
      .whereRaw('tgrelid = to_regclass(?)',[table]).first();
    if (!pinned || await hasConstraint(table, 'surf_izipay_aml_v3_receipt') || await hasConstraint(table, 'surf_paid_izipay_evidence_v4')) {
      await trx.raw(`CREATE OR REPLACE FUNCTION surf_keep_business_evidence() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF OLD.prior_business_review::jsonb IS DISTINCT FROM NEW.prior_business_review::jsonb
             OR (OLD.aml_provider IS DISTINCT FROM NEW.aml_provider AND
               (OLD.aml_provider IN ('manual_business_v1','amlbot_business_v1','manual_business_topup_v1')
                OR NEW.aml_provider IN ('amlbot_business_v1','manual_business_topup_v1'))) THEN
            RAISE EXCEPTION 'Business review evidence is immutable';
          END IF;
          RETURN NEW;
        END $$`);
    }
    if (!pinned) {
      await trx.raw(`CREATE TRIGGER surf_keep_business_evidence BEFORE UPDATE OF aml_provider, prior_business_review
        ON ?? FOR EACH ROW EXECUTE FUNCTION surf_keep_business_evidence()`, [table]);
    }
    // Only retire old checks after validating all replacements in this transaction.
    for (const old of ['surf_izipay_aml_v3_receipt', 'surf_paid_izipay_evidence_v4', 'surf_paid_izipay_evidence_v3', 'surf_izipay_aml_v2_renew', 'surf_izipay_aml_v2_held', 'surf_izipay_aml_v2', 'surf_izipay_scorechain_v1', previous, revised, 'surf_business_pilot_load_amount', 'surf_izipay_topup_evidence_check']) {
      if (await hasConstraint(table, old)) await trx.raw('ALTER TABLE ?? DROP CONSTRAINT ??', [table, old]);
    }
    const owner = 'surf_live_transfer_claim_owned';
    if (!await hasConstraint(claims, owner)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ??
      FOREIGN KEY (order_reference) REFERENCES ?? (reference)`, [claims, owner, table]);
    const slot = 'surf_live_transfer_claim_format';
    if (!await hasConstraint(claims, slot)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? CHECK (
      transfer_key IS NOT NULL AND transfer_key ~ '^tron-mainnet:[a-f0-9]{64}:(0|[1-9][0-9]*)$'
      AND order_slot IS NOT NULL AND order_reference IS NOT NULL
      AND order_slot IN (order_reference || ':deposit', order_reference || ':treasury', order_reference || ':refund')
    )`, [claims, slot]);
  });
}
