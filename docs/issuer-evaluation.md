# Evaluating a card issuer

Use one copy of this table per offer and per card program. Record a dated
provider source or a sanitized sandbox result for each answer. Leave unknown
items open. Never put keys, customer data, raw callbacks or commercial terms
from private contracts in the repository.

| Question | Flex+ | Business | Evidence to request |
| --- | --- | --- | --- |
| May Surf distribute these cards in the target countries? | Open | Open | Written issuer approval, entity and KYC/KYB requirements, supported regions |
| Which product, BIN and network are assigned? | Open | Open | Product catalog and sample issued card with only its last four digits |
| Can cardholders add the card to Apple Pay? | Optional | Open | Provisioning test for this program, country and device |
| Can cardholders add the card to Google Pay? | Optional | Open | Separate provisioning test, including verification and token removal |
| How are 3DS and secure card details handled? | Open | Open | Hosted display, challenge flow and PCI responsibilities |
| Is testing isolated from real funds? | Open | Open | Sandbox credentials, environment markers, read-only scopes, rotation and signing |
| Can each card be traced to exactly one order? | Open | Open | Stable IDs and merchant references, lifecycle, freeze and closure rules |
| How are deposits and card balances reconciled? | Open | Open | Funding rail, currency, precision, settlement times, pending and spendable balances, statements |
| What happens on a timeout or a duplicate? | Open | Open | Idempotency window, transfer lookup, reconciliation and manual escalation |
| Can we verify and replay events safely? | Open | Open | Signed raw body examples, timestamp tolerance, unique IDs, retry order and retention |
| What can block a transaction or a top-up? | Open | Open | Limits by operation, card, day and account, AML holds, refunds and disputes |
| What is the total cost? | Open | Open | Setup, monthly minimum, issuance, top-up, per-card fees, FX, chargebacks and reserve terms |

Compare the same volume and period in each quote. Separate refundable prefunding
and held reserves from fees. Ask for a worked example with the gross debit,
fees and net credit in the settlement currency. Record which limits apply to
the cardholder and show the actual spendable balance separately from funds on hold.

## Rehearse the adapter offline

From the repository root with dependencies installed, run these commands.

```sh
npm run build
npm run issuer:contract
```

The financial CI suite runs the same checks. The examples use synthetic data.
The two existing reporting adapters use their live **read** mappings with fake
tokens and an intercepted HTTP transport. The candidate has no transport, no
cardholder details and no command methods. Its test-only ID is absent from the
[registry](../src/finance/issuers/registry.ts). No environment setup is needed.

1. Copy [candidate.ts](../tests/issuer-kit/candidate.ts) into the test folder
   under a new name. Map a sanitized provider response into the shared
   [contract](../src/finance/issuers/contract.ts). Specify currency, major or
   minor units, timestamp format and account or card transaction scope.
2. Add a case in [fixtures.cjs](../tests/issuer-kit/fixtures.cjs). Use the
   same scenario across issuers, including the frozen card ending in 0042,
   USD 7.01 card balance, USD 123.45 account balance and USD −1.09 purchase.
   Supply the expected optional totals and transaction status. Use an empty
   routes object for a local mapper. For an HTTP adapter, register each exact
   GET URL and synthetic response in call order. The stub rejects extra calls.
3. Add negative cases to [contract.cjs](../tests/issuer-kit/contract.cjs)
   for this format. Include mismatched card IDs, unsupported currencies,
   malformed amounts and invalid states. Rebuild after TypeScript changes.
   Run `node --test tests/finance-check.cjs` before proposing registration.
4. Review [routing and sandbox controls](card-providers.md) separately.
   A passing reporting test says nothing about production authorization,
   wallet eligibility or funding safety. Keep the existing issuer on every
   historical card and unresolved order. Keep real writes disabled.

For program-level onboarding, run [the offline Strapi suite](issuer-offline.md). It covers issuance, card controls, screening evidence, funding reservations, failure recovery and statement reconciliation in a disposable database.
