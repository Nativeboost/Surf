# Business pilot and account reconciliation

The pilot is disabled by default. A verified owner can choose one pilot card. With both invitations, they can select Flex+ at its catalog price or buy Business for 5 USDT. The pinned Business owner can top up an active card before or after adding it to Apple Wallet. The owner chooses the amount for each top-up. There is no preset amount or lifetime top-up count. The public prices, OTP registration policy, previous sponsored Flex+ cards and existing paid Flex+ invitation remain separate. No customer identifiers belong in the repository or the report.

## Direct issue for a signed Business receipt

The optional direct path uses the 5 USDT already held at the dedicated Surf address. IZIPAY charges the [corporate balance](https://izipay.me/api-docs/). The deposit stays on the receiving address. This path does not request another screening provider or sign a TRON transfer.

1. Apply `database/finance/003-business-receipt.sql` after 002 as the ledger owner. Keep the customer ledger, Tatum reader, wallet backup and the existing public mandate available. Confirm that the [two signed reviews](business-manual-review.md) are valid for this payment. The reviewer must be distinct from the payer. A Tatum address result alone cannot approve a payment.
2. Check the owner, quote, issuer balance, subsidy budget, limits and webhook. The pinned Worker defaults to `SURF_BUSINESS_DIRECT_ISSUE=verify`. This reconciles the signed receipt, blocks new checkouts and leaves new issuer requests off. Set `SURF_BUSINESS_DIRECT_ISSUE=true` only after confirming the reviews and authorizing a real issuer debit. The server signs the issuer request with the configured IZIPAY credential. It never signs as a human reviewer. A signed receipt in `waiting` or `waiting_gas` is eligible only with one matching allocation, no outgoing transfer, no conflicting payment and no prior issue attempt. In-flight sweeps keep their original reconciliation.
3. Check Sales for `business_received` followed by a confirmed issuer response. The ledger records custody independently from treasury collection. If the result is uncertain, reconcile the original order and never submit a second order.

Returning to `verify` pauses new issuer requests on custody orders. Explicit `false` keeps the legacy treasury path for uncollected payments. Their status checks continue. A daily read after a terminal issuer outcome records a later treasury transfer only if it exists. Refunds still require actual treasury evidence. Flex+ and top-ups keep their existing controls.

### Applying production settings

The operator controls `SURF_BUSINESS_DIRECT_ISSUE` in the production Worker dashboard. Keep it out of the committed `vars`. Wrangler uses [keep_vars](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth) to retain dashboard variables across code releases. Remove obsolete dashboard variables there explicitly.

Strapi reads its environment at container start. A Worker version at 100% can still route to an older running CMS process. After a flag change, verify the start time of the **cms** instance and the effective mode in Risk & Compliance. Roll out the container if needed. This applies to pausing as well as enabling issuance. Check the original order in Sales after the scheduled reconciliation. Never retry by creating a second order.

## Dashboard states before activation

The dashboard accepts simulated sales, Nile transfers and test top-ups only when `SURF_PROVIDER_MODE=sandbox` and neither invitation identifier matches the caller. In other modes the server rejects test requests and omits test data without deleting it. A public catalog price does not authorize a live order.

- Set the private `SURF_BUSINESS_PILOT_EMAIL` binding on the production CMS Worker independently of issuer credentials. A verified match can see a pending $5 price and their account reference. Both the mobile plan selector and the one-time fee use that price. There is no pay action at this stage.
- Compare the reference with the independent identity audit below. Pin `SURF_BUSINESS_PILOT_SUBJECT` only after verification. Either mismatched identifier blocks checkout. The email alone never authorizes a financial action.
- A pinned owner with both invitations can review either order before a quote is available. The order review cannot create an invoice. The Flex+ price comes from the catalog and only Business receives the subsidy. Changing the Flex+ invitation also changes who can sign up with an email code.
- After the financial checks, a server quote replaces the pending offer. The enabled checkout must show one card and only 5.00 USDT on TRON mainnet. An unavailable quote, stale URL or out-of-date client must not create a simulated sale. Keep real orders and payment evidence accessible for reconciliation.

## Reconcile before enabling

Run the operator check after compiling Strapi. Supply temporary, read-only database roles for the pinned identity service and CMS in `SURF_AUDIT_IDENTITY_URL` and `SURF_AUDIT_CMS_URL`. Use the reporting key `IZIPAY_LIVE_KEY` and its configured signing secret for the same IZIPAY business account. Provide the verified addresses in `SURF_AUDIT_EXISTING_EMAIL` and `SURF_BUSINESS_PILOT_EMAIL`. Supply the independently verified customer subject as `SURF_BUSINESS_PILOT_SUBJECT` in the operator process. Keep these values in the secret store.

```sh
node scripts/pilot-audit.cjs --read-only
```

The command looks up two unique, verified, unblocked identities. It uses read-only transactions and the paginated IZIPAY card list. The full card endpoint is never requested. Output contains counts, an optional match type and a subject check. The command cannot link, activate, delete or charge anything.

- Expect a unique active match under `existing`. A sponsored match uses the earlier pilot reference and ID. A paid match uses the order reference and the issuer ID stored with the provider prefix. A missing reference, multiple candidates or a partial match require operator review. Check the old pilot event log if needed. Never repair ownership using a suffix alone.
- Expect `business_subject_matches` to be true. Review all real network orders and existing issuer cards before invitation. An existing or uncertain issuance requires reconciliation. The audit is a snapshot and does not reserve a slot or enable live traffic.
- The business subject alone hides test sales, simulated top-ups, Nile orders and simulated activations in the CMS account API. Sign out and back in to clear a previously loaded portfolio. Restoring a sandbox view requires a sandbox environment and no matching invitation identifier. Keep it set when disabling only financial actions.

## Select the issuer credentials

By default paid orders require a dedicated Live pair. For a single Business owner an operator may instead select the existing signed Live pilot pair without copying its secrets. Keep payment and funding switched off during setup. Do not switch credentials with pending orders or another active paid invitation.

1. Confirm the Live mask in the IZIPAY dashboard. Use the first 18 visible characters (including the Live prefix), three ASCII dots and the last four characters. The mask selects a credential. Only a successful signed request verifies authentication.
2. Set the private Worker secret `SURF_IZIPAY_BUSINESS_KEY_PIN` to `v1:<mask digest>:<owner digest>`. Use lowercase SHA-256 hex of the UTF-8 mask and, separately, of the verified subject followed by a single LF and the lowercase verified email. Do not store the owner, mask or digests in source control. Leave both dedicated issuance credentials unset.
3. Require `keyMaskMatches`, `keyOwnerMatches`, `businessKeyBound`, `balanceRead` and `cardListRead` in the one-time check. Verify the independent webhook, mail and financial controls below. The pin alone cannot enable payments. Live read access does not prove issue or funding permission.
4. With the pin present, only the selected Business owner can use this pair for paid orders. A conflicting credential, invalid pin or changed identity blocks paid operations. To revert, close sales and reconcile outstanding orders before removing the pin. Configure a dedicated pair before offering paid Flex+.

## Financial controls

Leave `SURF_BUSINESS_PILOT_ENABLED` off until the operational checks and AML approval are complete. Review the Postgres ledger migrations, Tatum reader, treasury, AML screening, signed webhooks and mail delivery described in [finance.md](finance.md). Confirm the live IZIPAY account, Apple Pay Mastercard program, card quota, TRC-20 pricing, issuer float and delivery of issuer codes to the cardholder. Both verified owner identifiers and the Business switch are required for the pinned owner. With dedicated credentials, matching the Flex+ invitation as well allows a choice of products. The one-card rule still applies and funding follows the product of the issued card.

1. Configure the maximum **Surf contribution** per order in `SURF_BUSINESS_SUBSIDY_MAX_CENTS`. A blank, zero or invalid value closes subsidised checkout. The limit is separate from the amount the owner pays. For example, an $8 issuer quote against a $5 retail price requires at least 300 cents of subsidy and `SURF_IZIPAY_MAX_ISSUE_CENTS` of at least 800. Verify actual fees with IZIPAY first. Issue and funding budgets must cover the full issuer debit.
2. After preflight and AML approval, enable the ledger and issuance. For the pinned Business invitation, configure funding limits and the tariff up front. Enable `SURF_PAID_IZIPAY_TOPUP_ENABLED` separately when ready for funding. Wallet setup does not affect this switch. Dedicated credentials still require funding to be enabled at purchase. The CMS checks for existing local and issuer orders, valid tariffs and a sufficient balance for the card alone. It never quotes or reserves a future load amount. The customer pays exactly 5 USDT. Issue only after a verified payment, screening and either a confirmed treasury transfer or the signed direct receipt described above.
3. Wait for an active card in **Cards**. For the pinned Business owner, **Add money** and **Set up Apple Pay** are independent. To use Apple Wallet, choose **Set up Apple Pay** and enter the Surf email code. For an eligible 5240 card the issuer opens a ten-minute setup window. Add the card manually on the iPhone and enter the issuer code only in Wallet. After Wallet shows the card, return to Cards and choose **I’ve added this card to Apple Wallet**. The CMS records the owner's statement as `wallet_owner_acknowledged` after successful setup initiation. The issuer's code delivery does not prove enrolment. This acknowledgement survives reload. Only Business with dedicated credentials requires Wallet acknowledgement before funding. Every funding order still requires the active card, matching owner, approved terms, limits and AML checks.
4. In **Add money**, enter the gross USDT amount with up to two decimals. The existing minimum is 5 USDT. Set `SURF_IZIPAY_MAX_TOPUP_CENTS` to the approved customer ceiling and `SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS` to the approved daily issuer budget. Surf charges 350 basis points rounded half-up to cents. For example, 12.34 USDT credits $11.91 and 40.01 USDT credits $38.61. The server computes the exact IZIPAY debit using current fees. It rejects unsupported quotes, inadequate liquidity and exhausted budgets. The daily budget is checked again under lock before submission. Only one order per owner can be pending at once. Start another with a fresh invoice after settlement.

For each order Surf covers the positive difference between the issuer debit and customer payment at the checkout conversion of 1 USDT to 1 USD. The private event log records `reservedSubsidyCents` and on settlement `settledSubsidyCents`. Reconcile each amount against the immutable ledger. Compare `issue_revenue` to `issuer_fee`, or `topup_settled` to `card_funded` plus `topup_provider_fee`. Divide USDT micro-units by 10,000 for cents. No extra movement is due from the owner. A change in live terms that breaks the quote blocks submission for review.

On PostgreSQL startup Strapi adds the private columns and validates replacement evidence checks before dropping the legacy amount constraint in the same transaction. Deploy during low traffic. Disable the pilot switch to stop new Business invoices, retain both identity bindings and the upgraded schema, and continue receipt reconciliation. Review any in-flight or uncertain submissions manually. Never replay an ambiguous debit. Avoid rolling back to binaries that restore the retired checks.

## Local verification

Use an empty disposable PostgreSQL database named `surf_customer_ci` on localhost and supply its connection via `SURF_TEST_POSTGRES_URL`. Use a fresh disposable database for each checkout suite. The tests supply fake IZIPAY, Tatum and AML responses and run the real application and database code.

```sh
node_modules/.bin/tsc -p tsconfig.json
node --test tests/finance-check.cjs
node tests/customer-checkout.cjs --container-postgres --business-pilot
```

The fixture checks the old constraint upgrade, wrong identity, provider cost, insufficient liquidity, pending issuer orders, invoice replay, concurrent processing, issue reconciliation, fee rounding, final ledger balance, a first credit before Wallet setup, acknowledgement after reload, repeated variable top-ups after setup, subsidy reconciliation, daily budget exhaustion and reversible test visibility. It also checks a mismatch of the issuer reference with matching card suffix. Real provider acceptance and production notification delivery require separate evidence.

[Scorechain](scorechain-live.md) is mandatory for new IZIPAY invoices. A disabled or incomplete policy keeps both purchase and funding closed. The Business and issuer switches remain independent.

The signed, one-time readiness check returns only booleans. `scorechainConfigured` confirms that the current container parsed a required policy. `scorechainTronFull` checks chain coverage through a single GET when a key is present. Neither confirms scoring credits. `issueConfigured` and `businessFundingConfigured` describe local settings. `businessQuoteAvailable` compares the current read-only Business offer with 5 USDT. These flags do not establish write permission or submit a payment. Treat missing flags as an older or unverified release.

## Read-only check of the earlier issuer connection

For operators with Worker access, the scheduled CMS job can verify the existing pilot key without exporting it. This does not replace the identity audit above or confirm write permissions. It never changes the checkout switches. No setting is required for normal operation.

1. Check the existing pilot email, Business invitation and the signed pilot credentials are configured. Monitor the private Worker logs for `Surf issuer readiness`. Start a filtered tail before arming the check.
2. Create a temporary Worker **secret** named `SURF_IZIPAY_PILOT_CHECK` containing five colon-separated fields in order. Use a ten-digit expiry in Unix seconds up to 15 minutes ahead, the four-digit suffix to reconcile, expected Apple Pay issuance price in cents, top-up commission in basis points and TRC-20 fee in cents. Never commit these values. Use a later expiry for any new request.
3. The scheduler claims the check once. The Worker signs the temporary setting on the internal request so a warm container sees the correct expiry. The scheduled event logs the allowlisted result returned by the Durable Object. The container uses signed GET requests for balance and paginated card summaries only. Worker diagnostics contain boolean checks only. A missing result or a failed read is inconclusive. Remove the temporary secret afterwards. Never evaluate issuance or top-up permissions with a live test debit.

`priorLinked` requires a unique active card for the existing pilot email and an issued Surf row with matching order reference, issuer ID and suffix. `noIssuerDuplicate` and `noLocalOrders` concern the separate invitation. Only interpret `invitedActive` and `invitedOther` after a complete card list read. Either one blocks another pilot order. Check that the container returns `dualInvitation`, `flexListed` and `businessListed` before confirming the two-plan release. Missing flags indicate an older container or an incomplete check. `ledgerSchema` only checks for schema markers and `receiving` checks configuration, not settlement. `invitation` checks the configured identifiers, not the caller's identity. For historical key attribution verify the issuer API Logs record. For live orders the selected credentials, funding, limits, email delivery and AML requirements still apply.

If the CMS check fails after the scheduled claim, the same Worker attempts a signed account summary followed by one card-list page only on successful balance access. This returns a separate set of booleans marked `cmsUnavailable`. A matching suffix and email are issuer-side observations only. They do not establish the historical key, Surf ownership, issuer write privileges or operational readiness. For an incomplete page the duplicate and match checks stay false. A false funding or pricing flag without available terms is inconclusive.

## Managed IZIPAY webhook

An operator may register the paid subscription without exporting the pilot key or changing its checkout role. The scheduled job is disabled by default. It cannot issue a card, initiate funding, return credentials, or update/delete subscriptions. The only destination is `https://surf.cards/dashboard/issuer-webhooks/izipay` and the only events are `card.issued`, `card.failed`, and `card.transaction`. No wallet codes are requested. The paid issuer credentials, budgets and screening policy remain independent.

1. Keep sales closed. Stage a short-lived Worker secret `SURF_IZIPAY_HOOK_JOB` containing `inspect:<unix expiry seconds>:<prior card suffix>`. Use a ten-digit expiry less than 15 minutes ahead and four digits for the existing card. Monitor the private scheduled log for `Surf webhook status`. Inspect will not register anything. A complete card list, active prior card and matching holder are required. Listing the webhooks verifies access to that endpoint only.
2. For an authorized installation, configure a persistent Worker secret `SURF_IZIPAY_HOOK_STORAGE_KEY` containing 32 fresh random bytes encoded as 64 lowercase hex characters. Keep it separate from the API credentials. Never overwrite this key or delete the cms Durable Object. The DO stores the one-time signing secret sealed with AES-GCM. A pre-existing manually configured `IZIPAY_FLEX_WEBHOOK_SECRET` takes priority and blocks installation.
3. Set the temporary job to `install:<new expiry>:<prior card suffix>` with a later expiry. The job rechecks registrations and never replaces an existing callback. A durable intent precedes the POST. An uncertain result requires manual reconciliation with IZIPAY. Do not clear that intent or retry a creation blindly. One graceful CMS restart can occur after successful registration so the running container can receive the secret. Use a maintenance window.
4. Repeat inspect with a later expiry. Require `active`, `secretPresent` and `cmsVerified`. The last check uses a signed internal unsupported event, ignored before any database insert. Confirm real delivery separately. Remove the temporary job, retaining the wrapping key. If the CMS or subscription is unavailable leave checkout disabled. Rolling back to code without managed subscriptions will stop receipt of these events unless the manual binding is supplied.

## Private email for card details and Apple Pay setup

If an authenticated SMTP URL is configured, it remains authoritative. For the
pinned invitation without SMTP, the CMS can use a Cloudflare Email Service
binding. This is separate from login and IZIPAY's own wallet verification.
Verify the notify subdomain is onboarded. The binding restricts the sender to
`cards@notify.surf.cards`. The private handler takes the recipient exclusively
from the invitation and accepts only fixed templates. Strapi encrypts each
message to an internal host intercepted by the container, with a separate
32-byte random `SURF_PILOT_MAIL_KEY` in lowercase hex stored as a Worker secret.
No public send URL is registered. No delivery fallback occurs on an error.

1. Keep payments off. Verify `mailRoute` on the signed readiness check after
   the container has loaded the settings. It checks the private channel only
   and cannot send an email. SMTP users should verify their transport separately.
2. Only with explicit approval for a test message, set a short-lived Worker
   secret `SURF_PILOT_MAIL_TEST` to the Unix expiry in seconds (within 15
   minutes), a colon and the lowercase SHA-256 hex digest of the exact lowercase
   invited email address. Treat this digest as private. Each expiry is claimed
   at most once. A single fixed delivery check contains no code or payment link.
   Check the scheduled event and remove the temporary secret. An accepted
   message does not prove delivery. Do not retry an ambiguous result.
3. Only after the owner confirms delivery, set `SURF_PILOT_MAIL_VERIFIED`
   to the same private digest as a Worker secret. Verify the container
   and Worker agree on the pinned recipient. A warm container can retain its
   old environment after a Worker secret update. If needed, roll out the
   container using the normal release process and run a fresh signed check.
   Require both `mailRoute` and `mailVerified`. The latter verifies both ends
   without sending another message. Check `topUpLimitsReady` for valid configured
   limits and `businessEnabled` for invitation eligibility. Neither flag opens
   payments or confirms that the issuer will accept a funding request.
   Changes to the invitation require fresh confirmation. Remove the verification
   secret and keep sales closed on a delivery problem.

No mail setting enables issuance, changes issuer credentials, selects AML
thresholds, or sets a funding budget.
