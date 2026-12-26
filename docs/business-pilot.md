# Business pilot and account reconciliation

This branch is disabled by default. The demonstration uses an existing identity for a single Business purchase of 5 USDT and a single top-up of 25 USDT gross. The public prices, OTP registration policy, previous sponsored Flex+ cards and existing paid Flex+ invitation remain separate. No customer identifiers belong in the repository or the report.

## Reconcile before enabling

Run the operator check after compiling Strapi. Supply temporary, read-only database roles for the pinned identity service and CMS in `SURF_AUDIT_IDENTITY_URL` and `SURF_AUDIT_CMS_URL`. Use the reporting key `IZIPAY_LIVE_KEY` and its configured signing secret for the same IZIPAY business account. Provide the verified addresses in `SURF_AUDIT_EXISTING_EMAIL` and `SURF_BUSINESS_PILOT_EMAIL`. Supply the independently verified customer subject as `SURF_BUSINESS_PILOT_SUBJECT` in the operator process. Keep these values in the secret store.

```sh
node scripts/pilot-audit.cjs --read-only
```

The command looks up two unique, verified, unblocked identities. It uses read-only transactions and the paginated IZIPAY card list. The full card endpoint is never requested. Output contains counts, an optional match type and a subject check. The command cannot link, activate, delete or charge anything.

- Expect a unique active match under `existing`. A sponsored match uses the earlier pilot reference and ID. A paid match uses the order reference and the issuer ID stored with the provider prefix. A missing reference, multiple candidates or a partial match require operator review. Check the old pilot event log if needed. Never repair ownership using a suffix alone.
- Expect `business_subject_matches` to be true. Review all real network orders and existing issuer cards before invitation. An existing or uncertain issuance requires reconciliation. The audit is a snapshot and does not reserve a slot or enable live traffic.
- The business subject alone hides test sales, simulated top-ups, Nile orders and simulated activations in the CMS account API. Sign out and back in to clear a previously loaded portfolio. Removing the subject restores that history. Keep it set when disabling only financial actions.

## Financial controls

Leave `SURF_BUSINESS_PILOT_ENABLED` off for the initial deployment. Review the Postgres ledger migrations, Tatum reader, treasury, AML screening, signed webhooks and mail delivery described in [finance.md](finance.md). Verify Business program support, actual merchant fees, available balance, TRC-20 network fees and daily limits. At 350 basis points the 25 USDT gross quote produces $24.12. A $25 net request is outside this pilot.

For the existing invited customer, the CMS verifies both the subject and the address from the identity API. The subject must be distinct from the existing card owner and the email must differ from any paid Flex+ invitation. No signup policy changes are needed. The dedicated switch is in addition to the existing ledger, issuance, top-up and budget gates. The issuer fee ceiling is the lower of $5 and the configured maximum. The account must support the Apple Pay Mastercard program. Before creating an invoice the CMS checks the issuer's card list for pending or issued orders, quotes both operations and checks the combined balance. The top-up quote includes the provider network fee. Missing terms or a changed retail rate block checkout. The quote does not reserve funds. The CMS checks the issued card and retrieves current terms again before funding.

At startup with the financial switch enabled the CMS validates the revised evidence constraint before retiring the old Flex-only check in one transaction. Schedule this change during low traffic. Disable the switch to stop new Business requests, keep the upgraded schema and continue receipt reconciliation. Review any in-flight or uncertain submissions manually. Never replay an ambiguous debit. Older binaries with a Flex-only constraint must not be rolled back over paid Business rows.

## Local verification

Use an empty disposable PostgreSQL database named `surf_customer_ci` on localhost and supply its connection via `SURF_TEST_POSTGRES_URL`. Use a fresh disposable database for each checkout suite. The tests supply fake IZIPAY, Tatum and AML responses and run the real application and database code.

```sh
node_modules/.bin/tsc -p tsconfig.json
node --test tests/finance-check.cjs
node tests/customer-checkout.cjs --container-postgres --business-pilot
```

The fixture checks the old constraint upgrade, wrong identity, provider cost, insufficient liquidity, pending issuer orders, invoice replay, concurrent processing, issue reconciliation, fee rounding, final ledger balance, repeated top-up refusal and reversible test visibility. It also checks a mismatch of the issuer reference with matching card suffix. Real provider acceptance and production notification delivery require separate evidence.
