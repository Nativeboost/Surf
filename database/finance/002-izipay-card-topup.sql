BEGIN;

-- Keep the constraints and balance view over the existing issuance entries.
ALTER TABLE surf_customer_ledger.movements DROP COLUMN previous_kind;
ALTER TABLE surf_customer_ledger.movements ADD COLUMN previous_kind text GENERATED ALWAYS AS (CASE kind
  WHEN 'treasury' THEN 'deposit'
  WHEN 'issue_revenue' THEN 'treasury'
  WHEN 'issuer_fee' THEN 'issue_revenue'
  WHEN 'refund' THEN 'treasury'
  WHEN 'topup_settled' THEN 'treasury'
  WHEN 'card_funded' THEN 'topup_settled'
  WHEN 'topup_provider_fee' THEN 'card_funded'
END) STORED;
ALTER TABLE surf_customer_ledger.movements ADD CONSTRAINT movement_prerequisite_fk
  FOREIGN KEY (owner_ref, order_ref, previous_kind) REFERENCES surf_customer_ledger.movements (owner_ref, order_ref, kind);

-- The matrix is the first table-level check in migration 001. Discover it by its columns
-- so pre-existing environments with different automatically generated names can upgrade.
DO $$ DECLARE matrix name;
BEGIN
  SELECT conname INTO STRICT matrix FROM pg_catalog.pg_constraint
    WHERE conrelid = 'surf_customer_ledger.movements'::regclass AND contype = 'c'
      AND position('debit_account' in pg_catalog.pg_get_constraintdef(oid)) > 0;
  EXECUTE format('ALTER TABLE surf_customer_ledger.movements DROP CONSTRAINT %I', matrix);
END; $$;
ALTER TABLE surf_customer_ledger.movements ADD CONSTRAINT movement_accounts_check
  CHECK ((kind, currency, debit_account, credit_account) IN (
    ('deposit', 'USDT', 'receiving', 'customer_deposit_hold'),
    ('treasury', 'USDT', 'treasury', 'receiving'),
    ('issue_revenue', 'USDT', 'customer_deposit_hold', 'issuance_revenue'),
    ('issuer_fee', 'USD', 'issuance_expense', 'issuer_float'),
    ('refund', 'USDT', 'customer_deposit_hold', 'treasury'),
    ('topup_settled', 'USDT', 'customer_deposit_hold', 'topup_settlement'),
    ('card_funded', 'USD', 'card_funding', 'issuer_float'),
    ('topup_provider_fee', 'USD', 'topup_expense', 'issuer_float')
  ));
CREATE UNIQUE INDEX ledger_order_final_outcome ON surf_customer_ledger.movements (order_ref)
  WHERE kind IN ('issue_revenue', 'refund', 'topup_settled');
DROP INDEX surf_customer_ledger.ledger_terminal_outcome;
CREATE OR REPLACE VIEW surf_customer_ledger.order_funds AS
  SELECT owner_ref, order_ref,
    sum(CASE WHEN kind = 'deposit' THEN amount_minor
      WHEN kind IN ('issue_revenue', 'refund', 'topup_settled') THEN -amount_minor ELSE 0 END) AS held_usdt_micro,
    bool_or(kind = 'treasury') AS treasury_confirmed
  FROM surf_customer_ledger.movements
  GROUP BY owner_ref, order_ref;

ALTER TABLE surf_customer_ledger.card_balances ADD COLUMN refresh_after timestamptz;
COMMIT;
