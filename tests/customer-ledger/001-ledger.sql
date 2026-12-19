-- MANUAL migration for a freshly created disposable database named surf_customer_ledger_test.
-- Not in Strapi's auto-migration directory. No production DB is supported.
BEGIN;
DO $$ BEGIN
 IF current_database() <> 'surf_customer_ledger_test' THEN
   RAISE EXCEPTION 'customer ledger is offline-only';
 END IF;
END $$;
CREATE SCHEMA customer_ledger_test;
SET LOCAL search_path = customer_ledger_test, pg_catalog;
CREATE TABLE events (
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_id text NOT NULL UNIQUE,
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object' AND payload ? 'id' AND payload->>'id' IS NOT NULL AND payload->>'id'=event_id),
 writer_xid bigint NOT NULL DEFAULT txid_current(),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE entries (
 event_id text NOT NULL REFERENCES events(event_id),
 ordinal integer NOT NULL CHECK(ordinal>0),
 account text NOT NULL CHECK(account ~ '^[ALREDX]:[a-zA-Z0-9_:-]+$' AND account NOT LIKE ' %'),
 currency text NOT NULL CHECK(currency IN ('USDT','USD','TRX')),
 debit boolean NOT NULL,
 units numeric NOT NULL CHECK(units>0 AND units=trunc(units) AND units<1e30),
 PRIMARY KEY(event_id,ordinal)
);
CREATE FUNCTION immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only ledger'; END $$;
CREATE TRIGGER immutable_events BEFORE UPDATE OR DELETE OR TRUNCATE ON events FOR EACH STATEMENT EXECUTE FUNCTION immutable();
CREATE TRIGGER immutable_entries BEFORE UPDATE OR DELETE OR TRUNCATE ON entries FOR EACH STATEMENT EXECUTE FUNCTION immutable();
CREATE FUNCTION same_transaction() RETURNS trigger LANGUAGE plpgsql SET search_path=customer_ledger_test,pg_catalog AS $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM events WHERE event_id=NEW.event_id AND writer_xid=txid_current()) THEN
   RAISE EXCEPTION 'entries must accompany new event';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER same_transaction BEFORE INSERT ON entries FOR EACH ROW EXECUTE FUNCTION same_transaction();
CREATE FUNCTION balanced() RETURNS trigger LANGUAGE plpgsql SET search_path=customer_ledger_test,pg_catalog AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM entries WHERE event_id=NEW.event_id GROUP BY currency
            HAVING sum(CASE WHEN debit THEN units ELSE -units END) <> 0) THEN
   RAISE EXCEPTION 'unbalanced event %', NEW.event_id;
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER balanced_events AFTER INSERT ON events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION balanced();
CREATE CONSTRAINT TRIGGER balanced_entries AFTER INSERT ON entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION balanced();
CREATE VIEW balances AS SELECT account,currency,
 sum(CASE WHEN debit = (left(account,1) NOT IN ('L','R','E')) THEN units ELSE -units END)::text AS units
 FROM entries GROUP BY account,currency;
CREATE VIEW journal AS SELECT e.seq,e.event_id,e.payload->>'kind' AS kind,e.created_at,
 j.ordinal,j.account,j.currency,j.debit,j.units::text AS units
 FROM events e JOIN entries j USING(event_id);
CREATE VIEW operations AS SELECT seq,event_id,payload->>'kind' AS kind,created_at FROM events;
REVOKE ALL ON SCHEMA customer_ledger_test FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA customer_ledger_test FROM PUBLIC;
COMMIT;
