# Pooled funding simulation

In the Strapi finance console, expand the daily limit under the issuer API. Only
an authenticated super-admin can POST to `/surf-finance/issuer/funding-preview`.
The preview recomputes ten days in memory. It has no network client, keys,
signer, live balance updates or scheduled jobs.

Example input (USD strings after fees, assuming 1 USDT = 1 USD for this demo)

```json
{"flex":"60000","business":"40000","cap":"10000","spend":"10000","scenario":"normal"}
```

Each simulated customer has a distinct receipt and card. The Flex+ route uses
`virtual-card`. The Business route uses `apple-google-pay` and requires both
wallet capabilities. Providers A and B are fictitious. A capability flag does
not provision a wallet token or confirm BIN eligibility.

- The fixture assumes confirmed USDT on TRON. Only receipts with an explicit
  negative sanctions result and a risk score below 60% enter the pool. The
  simulation does not call AMLBot. Real processing must verify the exact
  on-chain event and use the full AML decision, including other risk flags.
- At the start of each day subtract outstanding balances and uncertain
  transfers from the portfolio limit. Allocate remaining capacity in integer
  cents in proportion to unallocated funds, with largest-remainder rounding.
  Do not fund a card with an unresolved transfer.
- A confirmed order debits that customer's reserve and credits the card.
  Declines leave the reserve intact. An unknown outcome moves money to an
  in-transit account until reconciliation. Orders use stable per-day card keys
  within a simulation. The final step models purchases up to available funds.
- Each customer's starting amount equals held funds plus reserve, in-transit
  funds, available funds and settled spending. Show total and spendable amounts
  separately whenever they differ. Display any restrictions and expected
  availability before deposit. Only show the full balance as spendable if the
  issuer guarantees real-time authorization for that amount.

The first day transfers $6,000 and $4,000. If neither card is used, no additional
funds move on day two. If $3,000 is spent, at most $3,000 is replenished.
Use `pending` for a missing AML result, `sanctions` or `risk` for flagged
receipts, and `timeout` or `declined` for Business issuer failures.

## Before connecting a real issuer

Confirm the issuer's official API URL, sandbox, product eligibility and
authentication method. Map each provider's funding ID, final status, signed
events and balance query into a common contract. Use server-only scoped API
credentials. Do not automate customer logins or store provider passwords.

A production implementation needs an approved safeguarding arrangement and a
client reserve separate from operating funds. Persist double-entry postings and
a unique chain event key (network, contract, transaction, log index). Reserve
the daily budget under a database lock before dispatch. Use a durable outbox,
per-provider idempotency keys, reconciliation of unresolved orders and signed
webhook deduplication. Reconcile the custody wallet and both issuer ledgers
against client liabilities. Add independent withdrawal approval, allowlisted
destinations, alerting and a stop switch. A provider cap alone cannot protect
a compromised treasury. Confirm the daily boundary, limits and custody terms
before enabling transfers.
