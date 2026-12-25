import type { Core } from '@strapi/strapi';
import { amlConfig, amlCleared, type ScreenedPayment } from './amlbot';
import { txHash } from './payment-events';

export const paidCheckout = 'paid_izipay';
export const flexProduct = 'virtual-card';
export const liveOrders = 'api::live-deposit.live-deposit';
export const orderReference = /^live-[a-f0-9]{32}$/;

export function paidWebhookSecret() {
  const secret = process.env.IZIPAY_FLEX_WEBHOOK_SECRET;
  if (!secret || secret !== secret.trim() ||
      [process.env.IZIPAY_FLEX_ISSUE_KEY, process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET,
        process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET, process.env.IZIPAY_SANDBOX_WEBHOOK_SECRET].includes(secret))
    return null;
  return secret;
}

export function issuanceConfig() {
  const maxFeeCents = Number(process.env.SURF_IZIPAY_MAX_ISSUE_CENTS);
  const dailyBudgetCents = Number(process.env.SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS);
  if (process.env.SURF_PAID_IZIPAY_ENABLED !== 'true' ||
      !/^izpk_live_\S+$/.test(process.env.IZIPAY_FLEX_ISSUE_KEY ?? '') ||
      !process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET?.trim() ||
      !Number.isSafeInteger(maxFeeCents) || maxFeeCents < 1 ||
      !Number.isSafeInteger(dailyBudgetCents) || dailyBudgetCents < maxFeeCents || dailyBudgetCents > 2147483647)
    return null;
  return { maxFeeCents, dailyBudgetCents };
}

export function paidCheckoutConfig() {
  return process.env.TATUM_API_KEY?.trim() && amlConfig() && paidWebhookSecret() ? issuanceConfig() : null;
}

export type PaidEvidence = ScreenedPayment & {
  checkoutKind?: string;
  productSlug: string;
  issuerProvider?: string;
  totalCents: number;
  issuerFeeLimitCents?: number;
  paymentState: string;
  sweepState?: string;
  treasuryTxId?: string;
  treasuryTransferIndex?: number;
  paidAt?: string;
  receivedAt?: string;
};

export function releasablePayment(row: PaidEvidence) {
  return row.checkoutKind === paidCheckout && row.productSlug === flexProduct &&
    row.issuerProvider === 'izipay' && Number.isSafeInteger(row.totalCents) &&
    Number.isSafeInteger(row.issuerFeeLimitCents) && row.issuerFeeLimitCents! > 0 &&
    row.totalCents >= row.issuerFeeLimitCents! &&
    row.paymentState === 'confirmed' && row.sweepState === 'confirmed' &&
    row.amlStatus === 'clear' && amlCleared(row) &&
    row.receivedUnits === String(BigInt(row.totalCents) * 10000n) &&
    txHash.test(row.txId ?? '') && Number.isSafeInteger(row.transferIndex) && row.transferIndex! >= 0 &&
    txHash.test(row.treasuryTxId ?? '') && Number.isSafeInteger(row.treasuryTransferIndex) &&
    row.treasuryTransferIndex! >= 0 && Boolean(row.receivedAt && row.paidAt);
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
    const evidence = 'surf_paid_izipay_evidence_check';
    if (!await hasConstraint(table, evidence)) await trx.raw(`ALTER TABLE ?? ADD CONSTRAINT ?? CHECK (
      checkout_kind IS DISTINCT FROM 'paid_izipay' OR (
        product_slug IS NOT DISTINCT FROM 'virtual-card' AND issuer_provider IS NOT DISTINCT FROM 'izipay'
        AND total_cents IS NOT NULL AND issuer_fee_limit_cents IS NOT NULL
        AND issuer_fee_limit_cents > 0 AND total_cents >= issuer_fee_limit_cents
        AND aml_status IS NOT NULL AND issuer_state IS NOT NULL
        AND (issuer_state = 'not_requested' OR (
          payment_state IS NOT DISTINCT FROM 'confirmed' AND sweep_state IS NOT DISTINCT FROM 'confirmed'
          AND aml_status IS NOT DISTINCT FROM 'clear' AND aml_details IS NOT NULL
          AND received_units IS NOT DISTINCT FROM (total_cents::bigint * 10000)::text
          AND tx_id IS NOT NULL AND transfer_index IS NOT NULL AND transfer_index >= 0
          AND treasury_tx_id IS NOT NULL AND treasury_transfer_index IS NOT NULL AND treasury_transfer_index >= 0
          AND paid_at IS NOT NULL AND received_at IS NOT NULL
        ))
        AND (issuer_state <> 'issued' OR (
          issuer_card_id IS NOT NULL AND issuer_last_4 IS NOT NULL
          AND issuer_network IS NOT DISTINCT FROM 'mastercard'
          AND issuer_fee_cents IS NOT NULL AND issuer_fee_cents > 0
          AND issuer_fee_cents <= issuer_fee_limit_cents
        ))
      )
    )`, [table, evidence]);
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
