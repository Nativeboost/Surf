import type { Core } from '@strapi/strapi';

export const ledgerSchema = 'surf_customer_ledger';
export const issuerBalanceFreshMs = 120_000;
type Database = Core.Strapi['db']['connection'];

export type IssuerCardBalance = {
  balanceCents: number;
  pendingCents: number;
  status: 'active' | 'frozen';
  observedAt: Date;
};

type Payment = {
  reference: string;
  customerRef: string;
  receivedUnits: string;
  checkoutKind?: string;
  productSlug?: string;
  issuerProvider?: string;
  sweepState?: string;
  issuerCardId?: string;
  issuerFeeCents?: number;
  topupGrossCents?: number;
  topupObservedCents?: number;
  topupReceiptId?: string;
};

export function ledgerEnabled(app: Core.Strapi) {
  return app.db.dialect.client === 'postgres' && process.env.SURF_CUSTOMER_LEDGER_ENABLED === 'true';
}

export async function assertLedgerReady(app: Core.Strapi) {
  if (!ledgerEnabled(app)) throw new Error('Customer ledger is disabled');
  const schema = app.db.connection;
  await Promise.all([
    ...['movements', 'order_funds'].map(table => schema.withSchema(ledgerSchema).table(table).select('owner_ref').limit(0)),
    schema.withSchema(ledgerSchema).table('card_balances').select('owner_ref', 'refresh_after').limit(0),
  ]);
}

// Check the owner-installed migration before committing an issuer debit.
export async function receiptLedgerReady(trx: Database): Promise<boolean> {
  const marker = await trx('pg_catalog.pg_constraint')
    .where({ conname: 'movement_prerequisite_v3_fk', contype: 'f', convalidated: true })
    .whereRaw('conrelid = to_regclass(?) AND confrelid = conrelid', [ledgerSchema + '.movements'])
    .first('oid');
  return Boolean(marker);
}

export async function postPaymentMovement(
  trx: Database, row: Payment, event: string, transferEvidence?: string,
) {
  const usdt = row.receivedUnits;
  type Posting = [string, string, string, 'USDT' | 'USD', string | number, string | undefined];
  let movements: Posting[];
  switch (event) {
    case 'tatum_sender_hold':
    case 'aml_queued':
      movements = [['deposit', 'receiving', 'customer_deposit_hold', 'USDT', usdt, transferEvidence]];
      break;
    case 'collected':
      movements = [['treasury', 'treasury', 'receiving', 'USDT', usdt, transferEvidence]];
      break;
    case 'issuer_issued':
      movements = [
        ['issue_revenue', 'customer_deposit_hold', 'issuance_revenue', 'USDT', usdt, row.issuerCardId],
        ['issuer_fee', 'issuance_expense', 'issuer_float', 'USD', row.issuerFeeCents ?? '', row.issuerCardId],
      ];
      break;
    case 'topup_credited': {
      const evidence = 'izipay:' + row.topupReceiptId;
      const fee = (row.topupGrossCents ?? 0) - (row.topupObservedCents ?? 0);
      if (!row.topupReceiptId || fee < 0) throw new Error('Invalid top-up receipt');
      movements = [
        ['topup_settled', 'customer_deposit_hold', 'topup_settlement', 'USDT', usdt, evidence],
        ['card_funded', 'card_funding', 'issuer_float', 'USD', row.topupObservedCents ?? '', evidence],
      ];
      if (fee) movements.push(['topup_provider_fee', 'topup_expense', 'issuer_float', 'USD', fee, evidence]);
      break;
    }
    case 'customer_refunded':
      movements = [['refund', 'customer_deposit_hold', 'treasury', 'USDT', usdt, transferEvidence]];
      break;
    default:
      return;
  }
  const journal = () => trx.withSchema(ledgerSchema).table('movements');
  for (const [kind, debit, credit, currency, amount, evidence] of movements) {
    if (!evidence || !/^[1-9]\d{0,29}$/.test(String(amount))) throw new Error('Invalid ledger evidence');
    const entry = {
      owner_ref: row.customerRef, order_ref: row.reference, kind, currency,
      evidence_ref: evidence, amount_minor: String(amount), debit_account: debit, credit_account: credit,
      ...(kind === 'issue_revenue' && row.sweepState === 'custody' && row.checkoutKind === 'paid_izipay' &&
        row.productSlug === 'apple-google-pay' && row.issuerProvider === 'izipay' && usdt === '5000000'
        ? { from_receipt: true } : {}),
    };
    const inserted = await journal().insert(entry).onConflict(['owner_ref', 'order_ref', 'kind']).ignore().returning('kind');
    // An identical retry is harmless. Conflicting evidence aborts the entire order transition.
    if (!inserted.length && !await journal().where(entry).first('kind'))
      throw new Error('Conflicting customer ledger posting');
  }
}

export async function customerOrderFunds(app: Core.Strapi, owner: string) {
  if (!ledgerEnabled(app)) return null;
  const [totals] = await app.db.connection.withSchema(ledgerSchema).table('order_funds')
    .where('owner_ref', owner).select(app.db.connection.raw(`
      COALESCE(SUM(held_usdt_micro) FILTER (WHERE NOT treasury_confirmed), 0)::text AS receiving,
      COALESCE(SUM(held_usdt_micro) FILTER (WHERE treasury_confirmed), 0)::text AS treasury
    `));
  return { receivingUsdtMicro: totals.receiving, treasuryUsdtMicro: totals.treasury };
}

export async function markIssuerBalanceForRefresh(
  trx: Database, issuerCardRef: string, at: Date, newCredit = false,
) {
  const balances = trx.withSchema(ledgerSchema).table('card_balances').where('issuer_card_ref', issuerCardRef);
  if (newCredit) {
    // Multiple receipts can share an issuer timestamp. Never reuse a pre-credit observation.
    await balances.update({ refresh_after: trx.raw('greatest(refresh_after, observed_at, ?::timestamptz)', [at]) });
  } else {
    await balances.whereRaw('(refresh_after IS NULL OR refresh_after < ?)', [at]).update({ refresh_after: at });
  }
}

export async function syncIssuerCardBalance(
  app: Core.Strapi, owner: string, reference: string, issuerId: string,
  read: () => Promise<IssuerCardBalance | null>, force = false,
) {
  const card = () => app.db.connection.withSchema(ledgerSchema).table('card_balances');
  const binding = { card_ref: reference, owner_ref: owner, issuer_card_ref: 'izipay:' + issuerId };
  // Read only persisted, bound observations. An issuer response can arrive out of order.
  const previous = await card().where(binding).first();
  let available = false;
  // IZIPAY refreshes its own cache no more often than every 30 seconds.
  if (!force && previous && (!previous.refresh_after || new Date(previous.observed_at) > new Date(previous.refresh_after)) &&
      Date.now() - new Date(previous.observed_at).getTime() < 30_000) {
    available = true;
  } else {
    const snapshot = await read().catch(() => null);
    if (snapshot) {
      await card().insert({ ...binding, balance_cents: snapshot.balanceCents, pending_cents: snapshot.pendingCents,
        observed_at: snapshot.observedAt, issuer_status: snapshot.status })
        .onConflict('card_ref').merge(['balance_cents', 'pending_cents', 'observed_at', 'issuer_status'])
        .whereRaw(`card_balances.owner_ref = excluded.owner_ref
          AND card_balances.issuer_card_ref = excluded.issuer_card_ref
          AND card_balances.observed_at < excluded.observed_at`);
      available = true;
    }
  }
  const saved = await card().where(binding).first();
  if (!saved) return { state: 'unavailable' } as const;
  const asOf = new Date(saved.observed_at);
  return {
    state: available && (!saved.refresh_after || asOf > new Date(saved.refresh_after)) &&
      Date.now() - asOf.getTime() <= issuerBalanceFreshMs ? 'current' : 'stale',
    balanceCents: Number(saved.balance_cents), pendingCents: Number(saved.pending_cents),
    status: saved.issuer_status as IssuerCardBalance['status'], asOf: asOf.toISOString(),
  } as const;
}
