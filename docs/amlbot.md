# Surf Card · AMLBot transaction checks

The [automatic Business pilot](business-pilot.md#automatic-receipt-for-one-business-card)
uses this client for a 5 USDT deposit on TRON. A Tatum sender lookup alone cannot release funds.
The transaction response must match the invoice, transaction, receiving address, token and amount.
Missing or contradictory results stop issuance. Preserve all original requirements for legacy receipts.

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
   for legacy reconciliation when previously enabled. New automatic
   Business purchases also require the dedicated opt-in and ledger upgrade.
4. Verify one authorized pilot transaction in the Strapi live sales timeline.
   Check that the advanced response identifies TRX, the same transaction and
   receiving address, the USDT contract, six decimals and raw token amount.
   Verify the UID and score against the dashboard before extending rollout.
   Do not use production transfers in CI.

## Run the payment cycle on always-on Strapi

Leave `SURF_LIVE_SCHEDULER` unset for external scheduling. To run without a
Cloudflare trigger, use one continuously running Strapi process with
`server.cron.enabled` enabled (the production config enables it). The overlap
guard is process-local. Stop the previous scheduler and any other replicas
before switching. Verify the database, wallet configuration, signing secrets
and pending orders first. This job can spend AMLBot credits and move real
USDT into treasury, including collections for older unscreened orders.

1. Supply `TATUM_API_KEY`, `AMLBOT_ACCESS_ID` and `AMLBOT_ACCESS_KEY` as
   server secrets. Set `AMLBOT_REVIEW_PERCENT=60` and
   `SURF_LIVE_SCHEDULER=strapi`. Set `AMLBOT_ENABLED=true` only when ready.
   Restart Strapi after configuration changes.
2. Strapi rejects the external live-deposit trigger in this mode. Missing
   credentials, invalid AML settings or a disabled flag pause the cycle
   and prevent new pilot invoices. Existing holds remain in place.
3. In Live Sales check the scheduler mode, configuration and last completed
   cycle after two minutes. The timestamp resets on restart and measures
   task completion only. Check individual payment events for provider
   results. A busy cycle skips the next tick.
4. To switch back, stop the local process, unset `SURF_LIVE_SCHEDULER`,
   retain screening settings and restore the signed external trigger.
   Verify progress on pending invoices before reopening the pilot.

This option covers deposit reconciliation only. It does not migrate hosting,
frontend routing or other scheduled jobs.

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

With external scheduling, disable the flag to stop new enrollment. Keep credentials available while
draining enrolled invoices. The required marker persists across restarts and
flag changes. Previously received orders without a marker keep their original
flow. Avoid rolling back to pre-screening code while holds exist.

## Local verification

Run `npm run build`, `node --test tests/finance-check.cjs`,
`node tests/customer-checkout.cjs` and `npm run check --prefix cloudflare`.
The checkout tests use isolated local data, mock Tatum and Scorechain responses
and disposable signing keys.
