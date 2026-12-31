BEGIN;

-- Apply as the ledger owner after 002. Historic entries retain their original
-- prerequisite. An independent treasury posting can follow a Business issue.
ALTER TABLE surf_customer_ledger.movements
  DROP CONSTRAINT movement_prerequisite_fk,
  DROP COLUMN previous_kind,
  ADD COLUMN from_receipt boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT movement_receipt_scope CHECK (
    NOT from_receipt OR (kind = 'issue_revenue' AND currency = 'USDT' AND amount_minor = 5000000)
  );

-- The original amount trigger still compares the payment with the chosen
-- predecessor for this exact owner and order. The terminal index is unchanged.
ALTER TABLE surf_customer_ledger.movements ADD COLUMN previous_kind text GENERATED ALWAYS AS (CASE kind
  WHEN 'treasury' THEN 'deposit'
  WHEN 'issue_revenue' THEN CASE WHEN from_receipt THEN 'deposit' ELSE 'treasury' END
  WHEN 'issuer_fee' THEN 'issue_revenue'
  WHEN 'refund' THEN 'treasury'
  WHEN 'topup_settled' THEN 'treasury'
  WHEN 'card_funded' THEN 'topup_settled'
  WHEN 'topup_provider_fee' THEN 'card_funded'
END) STORED;
ALTER TABLE surf_customer_ledger.movements ADD CONSTRAINT movement_prerequisite_v3_fk
  FOREIGN KEY (owner_ref, order_ref, previous_kind)
  REFERENCES surf_customer_ledger.movements (owner_ref, order_ref, kind);

COMMIT;
