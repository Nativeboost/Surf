# AMLBot screening for Surf Card

This integration covers real USDT TRC-20 payments for card purchases in the
TRON mainnet pilot. It excludes simulated funding, Nile, card merchant
authorizations, gifts, and existing settled purchases. The default is off.

## Configure the Strapi Worker

Use the [AMLBot Web API](https://docs.amlbot.com/webApi/introduction) with a
Business account provisioned for advanced transaction checks. A dashboard
password cannot sign API requests. Each initial check costs one credit under
the [published API terms](https://docs.amlbot.com/webApi/requests).
The outgoing request shares the transaction hash and receiving address,
chain, direction, mode, API ID and signature. It contains no customer profile.

1. Retain the existing Tatum mainnet setup and two-minute Cloudflare cron.
   Set Worker secrets `AMLBOT_ACCESS_ID` and `AMLBOT_ACCESS_KEY` on
   `surf-strapi-cms`. Use Cloudflare's secret inputs, never frontend variables.
2. Wrangler sets `AMLBOT_REVIEW_PERCENT` to 60. A score of exactly 60%
   triggers review. Any positive sanctions signal triggers review even at
   a score of zero. Keep this non-secret setting in `wrangler.jsonc`.
3. Deploy the Worker and Strapi container together. Verify database backup,
   schema sync and admin access. Configure bindings on the deployed version
   and ensure the container restarts with them. Set `AMLBOT_ENABLED=true`
   only for the intended pilot. Missing required settings with this flag
   enabled stop the creation of new mainnet invoices.
4. Verify one authorized pilot transaction in the Strapi live sales timeline.
   Check that the advanced response identifies TRX, the same transaction and
   receiving address, the USDT contract, six decimals and raw token amount.
   Verify the UID and score against the dashboard before extending rollout.
   Do not use production transfers in CI.

## Payment handling

Tatum confirms a solid receipt and the pinned USDT Transfer event. Exact,
on-time payments enter the queue. Overpayments require existing reconciliation
approval first. Ambiguous, incomplete, multiple or late transfers remain in
the existing review flow. The queue waits at least five minutes from the
transfer timestamp. Only the internal scheduled job submits paid requests.
It saves the UID and polls the free recheck endpoint on subsequent runs.

Activation, purchase totals and treasury collection require clearance for
screened orders. At or above the threshold, a blacklist flag, or positive
exposure to sanctions, terrorism financing, stolen coins, ransom, mixers or
scams, the transfer enters manual review. Invalid or incomplete results
(including missing numeric scores), missing credentials, exhausted retries
and ambiguous initial submissions also hold the payment. A hold never
automatically sends funds back or creates a second paid check.

Use the Strapi reconciliation queue to assign the case and inspect the UID,
reason, score and timeline. Verify ambiguous submissions with the provider
before considering another check. There is no automatic release or admin
override for AML holds. Never edit payment records directly. Escalate held
orders for a separate compliance decision.

To stop new enrollment, disable the flag. Keep credentials available while
draining enrolled invoices. The required marker persists across restarts and
flag changes. Previously received orders without a marker keep their original
flow. Avoid rolling back to pre-screening code while holds exist.

## Local verification

Run `npm run build`, `node --test tests/finance-check.cjs`,
`node tests/customer-checkout.cjs` and `npm run check --prefix cloudflare`.
The checkout tests use isolated local data, mock Tatum and AMLBot responses
and disposable signing keys.
