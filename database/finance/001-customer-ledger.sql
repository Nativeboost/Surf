BEGIN;

-- Run on the CMS database with its migration role, before enabling paid checkout.
CREATE SCHEMA surf_customer_ledger;

-- A row is one debit/credit pair in a single currency. Related pairs share an order.
CREATE TABLE surf_customer_ledger.movements (
  owner_ref text NOT NULL CHECK (owner_ref ~ '^surf-account-[1-9][0-9]{0,14}$'),
  order_ref text NOT NULL CHECK (order_ref ~ '^live-[0-9a-f]{32}$'),
  kind text NOT NULL,
  evidence_ref text NOT NULL,
  currency text NOT NULL,
  debit_account text NOT NULL,
  credit_account text NOT NULL,
  amount_minor numeric(30, 0) NOT NULL CHECK (amount_minor > 0),
  booked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  previous_kind text GENERATED ALWAYS AS (CASE kind
    WHEN 'treasury' THEN 'deposit'
    WHEN 'issue_revenue' THEN 'treasury'
    WHEN 'issuer_fee' THEN 'issue_revenue'
    WHEN 'refund' THEN 'treasury'
  END) STORED,
  PRIMARY KEY (owner_ref, order_ref, kind),
  UNIQUE (kind, evidence_ref),
  FOREIGN KEY (owner_ref, order_ref, previous_kind)
    REFERENCES surf_customer_ledger.movements (owner_ref, order_ref, kind),
  CHECK ((kind, currency, debit_account, credit_account) IN (
    ('deposit', 'USDT', 'receiving', 'customer_deposit_hold'),
    ('treasury', 'USDT', 'treasury', 'receiving'),
    ('issue_revenue', 'USDT', 'customer_deposit_hold', 'issuance_revenue'),
    ('issuer_fee', 'USD', 'issuance_expense', 'issuer_float'),
    ('refund', 'USDT', 'customer_deposit_hold', 'treasury')
  )),
  CHECK (CASE WHEN kind IN ('deposit', 'treasury', 'refund')
    THEN evidence_ref ~ '^tron-mainnet:[0-9a-f]{64}:(0|[1-9][0-9]*)$'
    ELSE evidence_ref ~ '^izipay:[A-Za-z0-9_-]{1,96}$' END)
);

CREATE UNIQUE INDEX ledger_order_kind ON surf_customer_ledger.movements (order_ref, kind);
CREATE UNIQUE INDEX ledger_terminal_outcome ON surf_customer_ledger.movements (order_ref)
  WHERE kind IN ('issue_revenue', 'refund');
CREATE UNIQUE INDEX ledger_chain_receipt ON surf_customer_ledger.movements (evidence_ref)
  WHERE kind IN ('deposit', 'treasury', 'refund');

CREATE FUNCTION surf_customer_ledger.check_amount() RETURNS trigger LANGUAGE plpgsql
  SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.previous_kind IS NOT NULL AND NEW.currency = 'USDT' AND NOT EXISTS (
    SELECT FROM surf_customer_ledger.movements AS previous
    WHERE previous.owner_ref = NEW.owner_ref AND previous.order_ref = NEW.order_ref
      AND previous.kind = NEW.previous_kind AND previous.amount_minor = NEW.amount_minor
  ) THEN
    RAISE EXCEPTION 'Ledger movement does not match the confirmed amount';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER match_confirmed_amount AFTER INSERT ON surf_customer_ledger.movements
  FOR EACH ROW EXECUTE FUNCTION surf_customer_ledger.check_amount();

CREATE FUNCTION surf_customer_ledger.reject_edits() RETURNS trigger LANGUAGE plpgsql
  AS $$ BEGIN RAISE EXCEPTION 'Ledger movements are append-only'; END; $$;
CREATE TRIGGER immutable_movements BEFORE UPDATE OR DELETE OR TRUNCATE
  ON surf_customer_ledger.movements FOR EACH STATEMENT
  EXECUTE FUNCTION surf_customer_ledger.reject_edits();

CREATE VIEW surf_customer_ledger.order_funds AS
  SELECT owner_ref, order_ref,
    sum(CASE WHEN kind = 'deposit' THEN amount_minor
      WHEN kind IN ('issue_revenue', 'refund') THEN -amount_minor ELSE 0 END) AS held_usdt_micro,
    bool_or(kind = 'treasury') AS treasury_confirmed
  FROM surf_customer_ledger.movements
  GROUP BY owner_ref, order_ref;

-- IZIPAY is the authority for spendable funds. This projection stores no card secrets.
CREATE TABLE surf_customer_ledger.card_balances (
  card_ref text PRIMARY KEY CHECK (card_ref ~ '^(live|surf-flex-pilot)-[0-9a-f]{32}$'),
  owner_ref text NOT NULL CHECK (owner_ref ~ '^surf-account-[1-9][0-9]{0,14}$'),
  issuer_card_ref text NOT NULL UNIQUE CHECK (issuer_card_ref ~ '^izipay:[A-Za-z0-9_-]{1,96}$'),
  balance_cents bigint NOT NULL CHECK (balance_cents BETWEEN 0 AND 9007199254740991),
  pending_cents bigint NOT NULL CHECK (pending_cents BETWEEN 0 AND 9007199254740991),
  issuer_status text NOT NULL CHECK (issuer_status IN ('active', 'frozen')),
  observed_at timestamptz NOT NULL
);

REVOKE ALL ON SCHEMA surf_customer_ledger FROM PUBLIC;
COMMIT;
