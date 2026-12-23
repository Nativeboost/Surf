# Surf Card issuer adapters

The server supports two adapters, `usdtcryptocard` and `izipay`. The offline
simulator has no network access. Production money movement stays disabled.
No customer website password or browser session is used.

See the [internal reporting API](issuer-api-v1.md) and its
[OpenAPI 3.1 contract](issuer-api-v1.openapi.yaml) for multi-issuer reads.

## Routing

| Setting | Default | Scope |
| --- | --- | --- |
| SURF_FLEX_ISSUER | usdtcryptocard | New Flex+ orders (`virtual-card`) |
| SURF_BUSINESS_ISSUER | usdtcryptocard | New Business orders (`apple-google-pay`) |
| SURF_PROVIDER | usdtcryptocard | Reporting widgets and explicit sandbox commands |
| SURF_REPORTING_ISSUERS | empty | Additional comma-separated IDs for super-admin reports only |
| SURF_PROVIDER_MODE | demo | demo, sandbox or live reporting |
| SURF_ISSUER_SANDBOX_COMMANDS | false | Test writes require true and sandbox mode |
| SURF_SANDBOX_DAILY_LIMIT_CENTS | 1000000 | Shared daily gross test funding cap in USD cents. Zero pauses new reservations. |

A new mainnet invoice saves the provider from the server product map. A retry
uses the stored route. Existing rows with no provider stay on USDT Crypto Card,
even if the product mapping changes. Never set a historical provider based on
the current default. Unknown providers fail closed. Keep one account per provider
and environment. Do not repoint keys at another account while there are existing
cards or unresolved operations.

Store card identifiers with `storedCardId(provider, externalId)`. Legacy rows
retain raw IDs. IZIPAY uses `izipay:<externalId>`. Keep the existing unique index.
Cardholder access requires a confirmed issued order owned by the authenticated
customer and a one-use email challenge. Recheck the issuer's reference, card ID,
network, suffix and status before revealing details. Only the legacy issuer
uses a separate details endpoint and BIN check. IZIPAY returns sensitive
fields on single-card reads. Do not log HTTP bodies or forward full responses.

## Provider access

See the [IZIPAY Business API](https://izipay.me/api-docs/) and
[Business portal](https://business.izipay.me/clients/login.php). The v1 base
is `https://izipay.me/api/v1`. The documented public health endpoint has no
authentication. Other calls use HTTPS Bearer keys and optionally HMAC-SHA256
over timestamp, method, path including query and the exact body, joined by LF.
Enable mandatory signing at the issuer after provisioning the matching secret.
Keep clocks synchronized. Do not retry writes on signature or transport errors.

Configure server secrets separately on each Strapi deployment. Worker bindings
are forwarded to its container. Never use VITE variables for credentials.

| Scope | Key | Optional request signing secret |
| --- | --- | --- |
| Test account | IZIPAY_SANDBOX_KEY (`izpk_test_`) | IZIPAY_SANDBOX_SIGNING_SECRET |
| Reporting | IZIPAY_LIVE_KEY (`izpk_live_`) | IZIPAY_LIVE_SIGNING_SECRET |
| Cardholder details | IZIPAY_CARD_KEY (`izpk_live_`) | IZIPAY_CARD_SIGNING_SECRET |

The legacy adapter keeps SURF_PROVIDER_TOKEN for widgets and
SURF_ISSUER_PILOT_TOKEN for details. No cross-provider fallback is permitted.
The reporting mode does not change existing cardholder access.

## New IZIPAY live account

After IZIPAY approves live access, confirm that the selected account owns any
existing live IZIPAY cards and pending operations that Surf expects to access.
If there are records from another account, add account-specific routing before
switching credentials. Keep the existing sandbox bindings and callback on
their own deployment.

1. In the approved backend environment, provision `IZIPAY_LIVE_KEY` and
   `IZIPAY_LIVE_SIGNING_SECRET` from the new IZIPAY account. Use Worker secrets
   with the Cloudflare Container deployment. Keep the
   `IZIPAY_CARD_KEY` and `IZIPAY_CARD_SIGNING_SECRET` pair separate for
   existing cardholder-details access. Use that pair only when it is needed.
2. With `SURF_PROVIDER_MODE=live`, add `izipay` to
   `SURF_REPORTING_ISSUERS` to allow a super-admin to read
   `/surf-finance/v1/issuers/izipay/terms` and
   `/surf-finance/v1/issuers/izipay/balance`. These only call `GET /balance`.
   Compare the returned issuance prices, top-up rates and limits with the
   agreed commercial terms, and confirm the eligible products and regions
   with IZIPAY. Leave the existing product selectors in place.
3. If live card events are needed for reconciliation, prepare an exact,
   public HTTPS callback route for `POST /api/issuer-webhooks/izipay/live`
   to this backend. Keep the CMS under Access and expose only the exact
   callback on the intended API host. The route and the IZIPAY subscription
   must be configured separately during rollout. Confirm the callback can
   acknowledge a signed delivery within IZIPAY's 15-second timeout.
4. Subscribe the approved live account to `card.paid`, `card.issued`,
   `card.failed`, `card.transaction`, `topup.paid`, `topup.completed` and
   `topup.failed`. Provision the callback's dedicated
   `IZIPAY_LIVE_CARD_WEBHOOK_SECRET` and enable
   `SURF_IZIPAY_LIVE_CARD_INBOX=true` only for that backend. The endpoint
   returns 404 unless opt-in, live mode and the dedicated secret are present.
   Verify delivery in **Settings → Вебхуки эмитента → Карты · Live**.

The live card inbox stores verified evidence and rejects sandbox events.
It does not issue cards, activate orders, update balances or move funds.
SSL, signature and event validation still apply when replaying a delivery.
To pause reception, turn off `SURF_IZIPAY_LIVE_CARD_INBOX` and disable that
subscription in IZIPAY. Live issuance and top-ups need a separate rollout
with asynchronous status handling, idempotency, ledger reconciliation and
product approval.

## Test path

1. Run `npm run build`, `node --test tests/finance-check.cjs`,
   `node tests/customer-checkout.cjs` and `npm run issuer:check` locally.
   These checks use fixtures and an isolated database.
2. For a separate test deployment, set SURF_PROVIDER to izipay and
   SURF_PROVIDER_MODE to sandbox. Provision a test key in the secret store.
   Run `npm run issuer:check -- --sandbox` with the same server environment.
   This reads reporting data only. The explicit `--live` check requires live
   mode. The admin Finance panel shows the source and lets an operator choose
   an issued card to view transactions. It previews up to five cards. An
   unavailable aggregate or BIN list is displayed as unavailable.
3. Enable SURF_ISSUER_SANDBOX_COMMANDS only for authorized testing. Use a Strapi
   super-admin session to POST JSON to `/surf-finance/issuer/sandbox`.
   Generate a fresh 32-character lowercase hex operationId per intent and keep
   it for status reads. Replace the example IDs and card IDs below.

```json
{"op":"issue","product":"virtual-card","operationId":"11111111111111111111111111111111"}
{"op":"fund","cardId":"card_test_1","grossCents":10000,"operationId":"22222222222222222222222222222222"}
{"op":"freeze","cardId":"card_test_1","operationId":"33333333333333333333333333333333"}
{"op":"unfreeze","cardId":"card_test_1","operationId":"44444444444444444444444444444444"}
```

Test issues use synthetic addresses. Flex+ requests `mastercard_online`,
Business requests `mastercard_applepay` (Apple Pay and Google Pay eligibility).
These are proposed mappings for tests. Merchant fees and pricing vary by
account. Use the issuer's actual brand. An empty type or `visa` may issue a
Mastercard. Sandbox freeze responses simulate the action without persisting
the frozen state at IZIPAY. No wallet provisioning, OTP forwarding, payouts
or permanent closure is implemented.

Test funding uses the issuer account balance on TRC-20 and accepts $5 to
$10,000 gross per test operation. The upper bound is local. Use the returned
net amount separately from the gross debit. Pending or uncertain results do
not count as completed. The local journal reserves an operation ID before
dispatch. A repeat returns its receipt, or reads the status of a pending
top-up by transfer ID. IZIPAY only replays successful top-ups for ten minutes
with an identical key and body. Never resend an unresolved transfer as a new
operation. A timeout leaves a durable lock for manual review. Reconcile with
issuer records before resolving a lock. There is no automatic unlock or
automated resubmission.

See the [Surf Card architecture and funding journal](surf-card-architecture.md)
for the shared budget, reconciliation API and recovery procedure.

## Signed sandbox events

On the intended test API host only, configure a dedicated
IZIPAY_SANDBOX_WEBHOOK_SECRET, separate from request signing. The callback
is `POST /api/issuer-webhooks/izipay/sandbox`. Keep CMS access controls in
place. Subscribe only to card.paid, card.issued, card.failed, card.transaction,
topup.completed, topup.paid, topup.failed, card.returned and balance.credited.
The last event is an account deposit. It does not indicate a gateway payment.

Signatures are verified against the original bytes before parsing. Sandbox
markers, matching signed timestamps and event names are required. Retries
are accepted within four hours. A unique provider and event key deduplicates
delivery, including across restarts. A conflicting payload for the same ID
returns 409. The inbox retains a digest and selected identifiers only.
The inbox does not apply ledger entries or bypass AML checks.

## Payment gateway notifications

Open **Settings → Вебхуки эмитента** at `/admin/settings/issuer-webhooks`
as a Strapi super administrator. The built-in **Webhooks** screen sends
Strapi changes to other services. It cannot register an incoming callback.
Opening the inbox reads only local data. The status describes Surf's receiver
configuration. It does not establish that an external subscription exists.

**Проверить локально** uses an ephemeral signing key to deliver one local
event twice to the same verification and storage code. The journal separates
`izipay-local`, `izipay-sandbox` and `izipay-gateway`. The example balance
comes from the [gateway balance documentation](https://izipay.me/api-docs/#gw-balance).
It is independent of the test event.

Both external capabilities default to off. No subscription is created by this
code. IZIPAY documents the payment gateway as live-only.

- **Inbound evidence.** The dedicated callback is
  `POST /api/issuer-webhooks/izipay/gateway` on the API host. It returns 404
  unless `SURF_IZIPAY_GATEWAY_INBOX=true` and a dedicated
  `IZIPAY_GATEWAY_WEBHOOK_SECRET` are both present. The API host must accept
  signed requests without redirecting to the admin login. Keep the CMS behind
  Access. Use the exact subscriptions `payment.confirmed`, `payout.pending`,
  `payout.completed` and `payout.failed`. The receiver expects `data.payment_id`
  or `data.payout_id` respectively. Verify these assumptions against a signed
  sample before enabling the receiver. Test-marked messages are rejected.
- **Manual snapshot.** The separate `SURF_IZIPAY_GATEWAY_REPORT=true`
  setting also requires live reporting mode, an allowed issuer and its existing
  reporting credential. Only the explicit balance request reads
  `GET /gateway/balance`. No notification triggers this read. No payment or
  payout operation is available.

The receiver verifies HMAC-SHA256 over the original JSON bytes, checks the
event type and timestamp, and persists a minimal record before acknowledging
with 204. A repeated delivery with the same bytes gets 204. Reusing an event
ID with changed bytes gets 409. Unsupported events including one-time codes
are discarded. No receipt changes customer data, AML decisions or balances.

## Adding an issuer

Start with the [issuer evaluation and offline adapter tests](issuer-evaluation.md).

Implement `IssuerAdapter` in `src/finance/issuers`, add the provider ID and
register its factory. Map supported features only. Keep provider URLs fixed,
validate response IDs and strip sensitive fields. Add fixture tests for
wrong accounts, error envelopes, uncertain debits and unsupported methods.
Live issuance and daily funding require a separate reviewed implementation
with provider approval, production reconciliation, AML clearance, custody
limits and operator controls. The daily funding simulator stays offline.
