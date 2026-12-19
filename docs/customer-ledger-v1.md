# Customer Ledger v1 — offline review draft

Base: main 69e8c737388cf9441aab4b3868faee188c969a1d (PR #147, includes #141).
Sources: [architecture](surf-card-architecture.md), [journal](../src/finance/issuers/journal.ts), [auditFunding](../src/finance/issuers/audit.ts), [program](../src/finance/issuers/program.ts).
The new lane is ONLY under tests/customer-ledger. No registration in Strapi bootstrap, checkout, scheduler, webhooks, provider registry, automatic migrations or live credentials. The existing sandbox cap/exposure and all customer tariffs/routes are untouched.

## Ledger and evidence
```mermaid
flowchart LR
 Chain[Confirmed synthetic receipt] --> AML[Restricted liability]
 AML -->|final clear, risk below 60, no flags| Sweep[Custody transit]
 Sweep -->|confirmed| Treasury[USDT treasury + customer available]
 Treasury -->|exact fixture FX| USD[USD cash + customer available]
 USD --> Reserve[Customer and issuer reserves]
 Reserve -->|independent terminal statement| Card[Issuer card control + fee]
 Reserve -->|timeout| Review[Retain both reserves]
 Review -->|verified terminal result| Card
 Reserve -->|verified failure| Release[Release both reserves]
 Treasury --> Refund[Pending refund]
 Refund -->|verified settlement| Returned[Returned funds]
```

Event identity unique; a conflicting retry rejects; chain source tuple network/token/tx/index globally unique even across customers, issuer references scoped to issuer/account; card lock scoped to issuer/account/card. The event log records review and nonposting evidence as well as journals. Amounts are decimal strings, BigInt arithmetic, USD cents, USDT/TRX six-decimal fixture units. No assumption that every real token contract has six decimals: production requires an approved per-chain registry. Quote snapshot stores immutable version and amounts supplied by trusted fixture, not browser. Reuse quoteLoad for gross/credit/deduct in future integration; no change to quoteLoad or tariffs. Prototype rejects negative margin. No customer funds are available before approved AML AND sweep confirmation; unknown AML, sanctions, flags, >=60 risk remain held.

| Account family | Normal side | Purpose |
|---|---|---|
| A:deposit / transit / treasury (network) | DR | custody movement |
| A:cash / issuer / issuerReserved / card | DR | USD custody/control and reserved issuer liquidity |
| A:refundReserved | DR | earmarked custody for refund |
| L:aml / available / reserved / card / refund (owner) | CR | client obligations |
| E:capital | CR | synthetic opening balances |
| R:topup / issuance | CR | revenue |
| D:issuer / gas | DR | costs |
| X:fx | clearing | equal and opposite per-currency legs |

Example: 570 USDT after AML/sweep; exact synthetic 1:1 conversion, $570 available. Customer reserve $570; issuer reserve $561.45 (net $547.20 + fee $14.25). Successful statement credits card control $547.20, recognizes $22.80 retail revenue, $14.25 expense, $8.55 contribution before gas/AML/FX. Fee is not issuer gross minus customer gross. Card balance in this subledger is a control balance, NOT authoritative spendable balance; issuer statement remains authoritative. Issuance recognition is a separate event linked to order, not a top-up. Gas booked in native asset from separately capitalized gas wallet.

Refunds reserve customer liability and custody; confirmed payout extinguishes both, verified failure releases both; partial amounts supported. No spending AML-held money, no auto payout, no timeout-driven release. USDT refunds require explicit synthetic network. An unresolved sweep stays in transit. No forced release. No card spend, chargebacks, post-settlement reversal, FX slippage, reorg or AML re-screen after clearance in v1; these require new evidence/state machines and compensating entries, never editing old rows.

## PostgreSQL and Strapi read models
001-ledger.sql is deliberately outside automatic migrations and rejects any DB name other than surf_customer_ledger_test. Tables: events (immutable identity, ordered payload/evidence) and entries (normalized journal, exact numeric). Deferred balance checks per currency; update/delete/truncate rejected. Service append locks using a distinct transaction advisory key, replays committed history, validates nonnegative balances and transition constraints then writes entries and event in one transaction. No external I/O in transaction. Global lock is a deliberately conservative prototype, not production throughput design. SQL owner can bypass controls; production requires separate least-privilege writer/reader, posting function, DB enforcement of nonnegative balances and event-to-line integrity, and audited migrations. Direct SQL writes are unsupported. The test DB must be dedicated; name guard is defense-in-depth, not a substitute for credentials/network isolation.
Strapi model mapping: balances, journal, operations SQL views exposed by typed read-only service readModels. This is a model/service prototype, not auto-installed Content Manager collection or HTTP endpoint. Caller must resolve authenticated super-admin server-side (never pass role from browser); SQL read role must have SELECT on views only. Journal preview is capped, not full audit; pagination must page event headers separately before production. No write actions or Strapi document CRUD. No customer-facing endpoint.

## auditFunding bridge
Existing auditFunding is read-only and verifies a stable full paginated statement against the sandbox journal and receipts (rejects missing/duplicate rows, pending operations, mismatched scope, fee or net). On a quiescent synthetic account, call auditFunding(app, program, page) then compareAudit(ledger.history(), program.adapter.id, program.adapter.account, result). The comparison is scoped and refuses outstanding loads or drift. Actual invocation remains with existing offline issuer harness; no call from live app or automatic posting from audit totals. Per-transfer trusted evidence must originate from verified independent statement, not an aggregate or signed webhook. Prototype accepts synthetic statements directly; a future bridge must verify each via verifyLine and match immutable quote, source binding and operation key before posting. Do not backfill legacy balances from daily totals.

## Running
Node 22+ (strip-types) / no external service required:
```sh
node --experimental-strip-types --test tests/customer-ledger/ledger.test.cjs
```
PostgreSQL integration test: create fresh local disposable surf_customer_ledger_test database, install locked npm deps, set SURF_LEDGER_TEST_URL to localhost ONLY and run both .test.cjs files. Test applies migration once to fresh database. Dedicated GitHub Actions workflow uses an ephemeral PostgreSQL service; no deploy actions or secrets. Never point it at Neon.
Local environment has Node 24; 9 offline tests passed. No PostgreSQL server/psql or installed Strapi dependencies locally. DB test and full Strapi/regression build require CI. No live operations, merge or deployment.
