# Offline issuer onboarding

Run `npm run issuer:offline` in the backend checkout with the locked dependencies already installed. This compiles TypeScript and runs the integration suite in a separate Node process. The CI workflow also runs the suite against its Strapi build. There is no network or account setup step.

The suite gives Strapi an isolated environment, an unused env file path, generated application secrets and a disposable SQLite database. It starts no HTTP listener. It disables the Strapi update check and telemetry and rejects attempts through fetch, TCP sockets, UDP and the standard DNS functions. The final hook checks that no such attempt occurred. Keep these guards active. For assurance against arbitrary native dependencies, run the suite in a network-disabled environment too.

## What the examples demonstrate

| Local fixture | Input to a card load | Evidence and limitations |
|---|---|---|
| Decimal amounts · Flex+ | USD credit with the fee added on top | A USD 32 credit and USD 1.25 fee give a USD 33.25 debit. An acknowledgement with a reference remains pending. |
| Integer amounts · Business | Debit in USD cents with the fee withheld | The second format tests account-level history. Apple Pay and Google Pay are capability flags for admission tests only. |

Both examples provision empty test identities and simulate status, balances, history, acknowledgements, lookup, signed events and statements. All prices and wire formats are synthetic. Combined issue-and-load products require their own atomic reservation and reconciliation before external use.

The two fixture IDs exist only in tests. They have no host, secrets, public endpoints, Strapi registration or product route. Their test files are excluded from the server image. Admin reports, customer lookups and the existing IZIPAY test credential path stay separate. There is no dispatch to a live issuer.

## Add another program

1. Implement the [program adapter](../src/finance/issuers/program.ts) using in-process fixtures under [tests/issuer-kit](../tests/issuer-kit/profiles.ts). Normalize amounts, issuer IDs, status vocabulary, transaction scope and currency. Explicitly select output fields. Never put PANs, security codes, keys or personal data in examples or raw error output.
2. Set the account, product, BIN, tariff version, minimum credit and issuer exposure ceiling on the server. Use one consistent exposure ceiling across accounts of an issuer. Set both wallet capabilities for Business only when tested in the relevant context. Use synthetic flags solely in offline tests.
3. Bind a trusted application instance with `programSandbox(app, profile)`. Its methods are server-only. Supply a fresh 128-bit operation ID in lower-case hex. The server binds a successful issue to the product and BIN. A different account, issuer, card or product cannot reuse the binding. Keep historical orders on their original route.
4. For top-ups pass `customerCents` as the incoming payment and a separate trusted `LoadSource` from a test fixture. Never build it from the request body. The model assumes one USDT equals one USD with exact six-decimal token units. It rejects dust, missing or mismatched evidence, unclear verdicts, sanctions, additional flags and risk at or above 60%. A stricter screening threshold remains in effect. A unique network, token contract, transaction hash and log index can back only one operation. A failed load continues to consume that source until separately investigated.
5. Run the [offline suite](../tests/issuer-kit/offline.cjs) including failure cases. Add mapper tests for the candidate's real shapes only when supported by sanitized evidence. Preserve the public reporting checks in [issuer evaluation](issuer-evaluation.md).
6. A reviewed future registration in [registry.ts](../src/finance/issuers/registry.ts) may contain a sandbox factory only. This cannot serve a live or customer product route. Keep `allowAdminTestCommands` off for new programs. This switch belongs to the legacy manual test surface and does not enforce program-specific screening. No part of onboarding promotes a fixture to a real route.

## Funding invariants

For each load the tariff version and integer-cent amounts are pinned. The pricing basis can be the original payment, the promised card credit or a percentage withheld from the issuer debit. The last case uses the smallest debit that preserves the exact credit after half-up rounding. Reject a below-minimum credit or a negative margin before dispatch.

- Customer payment equals card credit plus the retail fee.
- Program debit equals card credit plus the issuer fee.
- Contribution before other expenses equals customer payment minus program debit.

The shared daily cap includes all open reservations and today's confirmed gross debits. The extra issuer ceiling counts pending debits and historical confirmed net loads across its program accounts. It does not automatically drop at midnight. This conservative sandbox measure never infers releases from card spending. It does not value a live prefunding account or collateral.

A transaction stores the source key, quote, operation and reservation before a single attempt. The initial acknowledgement cannot settle the load. A timeout keeps the card locked. Replaying a command never issues a second debit. An authenticated lookup by original operation reference may recover a lost transfer ID. When that lookup is unavailable the reservation stays open. Never resubmit the operation on a backup route.

A matching final status and an independent statement are required for settlement. A failure needs a zero-debit, zero-fee, zero-credit statement. Missing evidence, partial charges and contradictory statuses leave the reservation unresolved. [Signed events](../src/finance/issuers/inbox.ts) only populate the inbox.

Use [auditFunding](../src/finance/issuers/audit.ts) for a complete, quiet test account. Supply a paginated normalized export of all funding outcomes including zero-debit failures. The check rejects changing snapshots, cursor cycles, duplicates, missing rows, unmatched transfers and ledger discrepancies. Its bound is 10,000 outcomes. It reports totals and never changes balances. The five-row admin widget is unsuitable for this comparison.

## Operational limits

No production scheduling, deposit screening jobs, wallet signing or customer money flows have been connected to the program service. Screening evidence is supplied synthetically. This is a test reservation journal. Live operations still require a customer ledger with balanced postings, protected custody, adequate collateral, approved product rights, commercial terms, provider-specific authentication, real statement coverage, handling of refunds and disputes, and device tests for Business. Verify production database behavior separately. No local run establishes those facts.
