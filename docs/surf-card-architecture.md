# Surf Card architecture

Surf owns order identity, product routing, permissions, reservations and
reconciliation. An issuer translates a command into a provider request and
returns a normalized receipt. The issuer remains authoritative for card
settlement and spendable balances. An online banking session is never an
API credential.

## Current boundaries

```mermaid
flowchart LR
  Client[Customer] --> API[Surf checkout]
  API --> Orders[(Orders with pinned issuer)]
  Tatum[Tatum] --> Chain[Deposit verification]
  Chain --> AML[AML screening when required]
  AML --> Orders
  Orders --> Lookup[Ownership and one-time verification]
  Lookup --> Read[Read-only card adapter]
  Admin[Finance admin] --> Journal[Sandbox funding service]
  Journal --> DB[(PostgreSQL reservations and journal)]
  Journal --> Test[Issuer test adapter]
  Test -->|Status by transfer ID| Journal
  Hook[Signed sandbox notices] --> Inbox[(Deduplicated inbox)]
```

The two paths have no money-moving connection. A paid order, a webhook
or a simulated balance cannot dispatch an issuer transfer. Product settings
apply to new orders. Old cards stay with their stored issuer, with the legacy
fallback described in [card providers](card-providers.md). No live issuance,
wallet provisioning, treasury transfers or scheduled card loads are added.

## Sandbox funding service

Use Strapi with persistent PostgreSQL on a shared deployment. SQLite supports
disposable integration tests. Run one database per environment, one account
per provider per environment, and identical settings on all replicas. Keep
provider secrets server-side. A Worker can forward configuration to the
Strapi container. Container storage and browser state hold no reservations.

- The admin service checks both sandbox flags and the test credential.
  An operator supplies a random operation ID, card ID and integer USD cents.
  The server selects the issuer. It hashes the command and locks the card.
- One database transaction checks the shared cap and inserts the operation
  and reserve. PostgreSQL serializes budget changes using a transaction-level
  advisory lock. Database uniqueness protects both retries and card locks.
- The transaction commits before the single provider POST. A crash before
  delivery and a lost response both leave an open reservation. Never
  automatically repeat either request. Other cards can use remaining capacity.
- A second transaction saves the receipt, binds its issuer-scoped transfer ID,
  closes the reservation once and unlocks the card only on a terminal result.
  A competing finalization cannot create another credit. The journal service
  only appends entries. The CMS document service rejects edits to both tables.
- Event notifications are evidence for investigation. They cannot settle
  a reservation. A status check uses only the stored card and transfer IDs.
  The provider, card, ID and gross amount must agree.

| Outcome | Budget treatment | Next action |
| --- | --- | --- |
| Pending or review with a transfer ID | Gross stays reserved | Check the status through the test adapter |
| Timeout, conflicting reference or no receipt | Gross stays reserved | Check issuer records manually and retain the lock |
| Credited | Replace reservation with today's gross usage | Record net credit and fee separately |
| Failed | Release the entire reservation | A new attempt needs a new operation ID |
| Unresolved legacy lock | Pause new test funding across the pool | Reconcile a known transfer or investigate manually |

### Budget and reporting

All amounts use integer USD cents. Each UTC day includes credits finalized
that day and all open reservations, even those from earlier days. Today's
capacity is the configured limit less those two amounts, floored at zero.
A lower limit never cancels an existing reservation. A release returns
capacity once. Fees are the difference between credited gross and net.
The default test cap is USD 10,000. Set `SURF_SANDBOX_DAILY_LIMIT_CENTS`
to a whole number from 0 to 999999999. Invalid settings block new funding.
This cap limits daily test top-ups. The offline simulator independently
models outstanding card balances and daily spending.

For example, a USD 3,000 pending transfer leaves USD 7,000 from the default
limit. If it settles tomorrow for USD 2,970 net, tomorrow shows USD 30 in
fees and USD 7,000 available, provided no other transfers exist. A late
duplicate confirmation has no effect.

### Operations

Open **API эмитента → Журнал тестовых пополнений** in the finance panel.
Only authenticated Strapi super admins can access these routes. Both
responses disable caching.

| Endpoint | Effect |
| --- | --- |
| GET `/surf-finance/issuer/journal?after=0` | Totals and 20 open operations with internal row IDs. Pass the returned next cursor for more. |
| POST `/surf-finance/issuer/journal/:id/reconcile` | Check a stored transfer by GET and reconcile locally. Empty body. Restricted to the current sandbox provider. |

To pause submissions set `SURF_ISSUER_SANDBOX_COMMANDS=false`. Keep sandbox
mode and the correct test key for read-only reconciliation. Never point
existing records at another account. A missing receipt needs independent
evidence from the provider. There is no force-release button.

Before rollout, pause sandbox commands on every replica, drain active
requests, back up PostgreSQL and upgrade all workers together. Start on a
fresh UTC day if earlier test credits occurred. The journal does not backfill
completed historical payments. Legacy pending receipts are imported on
verified lookup. Do not roll back to a writer that ignores the new cap.
Keep submissions paused during recovery.

## Before live funding

1. Keep deposits distinct by network, asset, transaction and transfer index.
   Require chain confirmation and a matching, final AML verdict for each
   receipt. Hold unknown results, sanctions at any score and risk at or above
   60%. A card purchase is separate from a card top-up.
2. Build a separate reconciled customer ledger and treasury controls before
   connecting escrow or a signing service. Show the customer the amount
   actually available on the card, pending transfers, reserves and applicable
   limits separately. A treasury balance is never a customer's available balance.
3. Require issuer approval, explicit wallet support for each Business program,
   independent operator approval, provider statement reconciliation, custody
   limits and incident recovery tests. Use a durable dispatcher with an
   idempotent outbox for any future live rail. No live dispatcher exists here.
