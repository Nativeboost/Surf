# Flex+ · IZIPAY Sandbox

This branch extends the existing **staging dashboard**. It does not deploy it or modify the separate private integration console. The order reference identifies a sandbox issuance request. The pilot does not collect customer payments, check AML, post to treasury or update customer balances.

## Rehearse without a server

Download [izipay-dashboard.html](../cloudflare/izipay-dashboard.html) and open it as a local file. A yellow banner identifies offline mode. All data disappears on reload. No account, passcode or network is used.

1. Choose **Order & issue Flex+**.
2. Choose **Top up test card**. The example credits $7.70 of $10 test USD.
3. Choose **Simulate $1 at OpenAI**. The first state is pending.
4. Choose **Check purchase again**. The simulated card balance becomes $6.70.

**Export issuer evidence** creates a redacted issuer-only report (`surf.flex.issuer.v1`) with source, order alias, last four, amounts and confirmation state. It is separate from the customer order import. Offline mode alone also offers a **PRACTICE-ONLY** fixture in the integration console's `surf.flex.v1` format. Use it in an isolated practice workspace only. Its transaction references, payment, clearance, treasury, 2300 bps arithmetic and balances are fictional. The connected dashboard never manufactures those fields. Do not use practice data as sign-off or overwrite a real snapshot.

## Read existing data without a deployment

Sign in on the test dashboard and save its same-origin GET response from `/api/izipay-staging-dashboard` as a local JSON file. With the downloaded HTML open locally, choose **Read an existing staging snapshot**. The reader accepts up to 100 operations in a 256 KB file, including the earlier `{items}` response. It discards provider IDs after joining the records. The file is never uploaded. A file cannot enable commands or produce a practice order. Earlier records provide no independent proof of product, signatures, payment, purchase or current balance. Do not commit the file.

## Verify a test card on staging

Use only the isolated IZIPAY test account and existing staging bridge. Check subscriptions for `card.issued`, `topup.completed` and `card.transaction`. Use the dashboard session form. Never enter provider credentials into the browser or put them in a report.

* Refresh **Cards**. Select an existing, eligible virtual Flex+ order if present. Its program is identified by reconstructing the original dashboard command fingerprint. The view covers the last 100 dashboard operations and 250 relevant verified events. A missing row is inconclusive.
* If a new test order is required, issue it once. Wait for the signed issuance notification. Fund once with $10 in sandbox account funds. The credited amount comes from the issuer. A signed top-up without a transfer ID needs a unique match by card, time window, currency, gross and net.
* Simulate one $1 test purchase. The server checks the sandbox account flag, funding receipt, previous purchases and card balance, then reserves the card in the existing operations table before submitting. A duplicate request cannot submit another purchase. The dashboard supports a single top-up and first purchase per card for this test.
* Use **Check purchase again** after webhook delivery. This repeats issuer reads only. Settlement requires matching transaction ID, successful USD debit, merchant, final signed transaction notice and an independently read card balance equal to the amount credited less $1. A cached balance can require a later check.
* A missing POST response leaves the reservation in place. Check the provider record manually. Do not remove the lock or replay the POST. A reversal or inconsistent data requires review. Full history pages, older cards outside the first 100 issued cards and missing evidence block automatic verification.

## Offline checks

With the locked dependencies installed, run `npx --no-install tsc -p tsconfig.json` followed by `node --test tests/issuer-kit/flex-journey.cjs tests/issuer-kit/flex-dashboard.cjs`. The tests use stubs. Separately validate the staging bundle with `cd cloudflare && npx --no-install wrangler deploy --config ../wrangler.izipay-staging.jsonc --dry-run`. No release is part of these checks.

[IZIPAY API and webhook reference](https://izipay.me/api-docs/)
