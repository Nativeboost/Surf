# Surf Card issuer API v1

The Finance console reads a [versioned OpenAPI contract](issuer-api-v1.openapi.yaml).
Each upstream API has an adapter behind this boundary. IZIPAY Business is one
registered issuer. The internal name describes a routing role and implies no
claim about the bank of record.

## Access and discovery

Both routes require a Strapi administrator session with the super administrator
role. Responses use private, no-store caching. Keep these routes inside the admin
application. Never distribute Strapi administrator tokens to partners or clients.

1. Read `GET /surf-finance/v1/issuers`. No upstream call is made.
2. Read `mode`, `routes` and the desired issuer's `reporting`, `reports` and
   `transactionsScope`. Only `configured` permits a request. It means that a
   local key is present and passes the adapter's format checks. Verify the
   upstream account with a read before relying on it.
3. Read `GET /surf-finance/v1/issuers/{issuer}/{report}`. Select the ID explicitly.
   For card-scoped transactions pass exactly one `cardId` from the same issuer's
   cards report. Use the external ID without the database namespace. Other
   reports accept no parameters. The server controls mode, credentials and host.

| Report | USDT Crypto Card | [IZIPAY Business](https://izipay.me/api-docs/) |
| --- | --- | --- |
| balance | Wallet and aggregate totals | Account USD and issued count |
| cards | First five cards | First five issued cards |
| transactions | Account scope | Card scope, requires cardId |
| bins | BIN capabilities | Unavailable |
| terms | Unavailable | Product pricing and account limits from GET /balance |
| gatewayBalance | Unavailable | Explicitly enabled, manual live read of GET /gateway/balance |

The payment gateway has its own balance. The four monetary fields in
`gatewayBalance` are integer USD cents. `feePercent` is a percentage.
See [incoming notifications and gateway reporting](card-providers.md#payment-gateway-notifications)
for the independent opt-ins. No report runs when the webhook inbox opens.

A sandbox example using synthetic identifiers and amounts follows.

```http
GET /surf-finance/v1/issuers/izipay/transactions?cardId=card_example
```

```json
{
  "apiVersion": "v1",
  "issuer": "izipay",
  "mode": "sandbox",
  "report": "transactions",
  "data": [
    {
      "id": "tx_example",
      "merchant": "Example",
      "date": "2026-05-03T10:00:00Z",
      "amount": -12.4,
      "currency": "USD",
      "type": "purchase",
      "status": "SUCCESS"
    }
  ]
}
```

Amounts in balance, card and transaction reports use major currency units.
Transaction types, status labels and signs reflect the upstream feed. History is
a preview of up to five rows. Use a separate reconciled ledger for accounting.
The projections omit full card numbers, CVVs, keys, owner details and raw bodies.

For the IZIPAY test mapping, Flex+ uses `mastercard_online` with the documented
online price fields (`visa_*`). Business uses `mastercard_applepay` with the
wallet tier (`mastercard_*`). `issueCents` is integer USD cents. A
`topUpPercent` of 2.5 means 2.5%. These terms exclude network charges. Verify
the assigned card range and final fee on each receipt. A missing metric is
`null`. A daily card cap of zero means unlimited issuance. These limits do
not control spending on a customer card.

## Configuration and failure handling

`SURF_PROVIDER` selects the default issuer. Configure extra reporting access
with `SURF_REPORTING_ISSUERS` as a comma-separated list of registry IDs.
For example, a live reporting deployment with default `usdtcryptocard` may
allow `izipay` as an extra read source. Keys stay separate. The environment
is common to all reports. In demo mode the catalog describes live capabilities
and all issuer requests are denied. Local simulations remain separate.

Selecting a report never changes product routing, historical card ownership,
command destinations, webhook authentication or the customer data path.
The existing [routing and sandbox settings](card-providers.md) still apply.
Only the explicitly selected sandbox issuer can receive test commands or send
signed test events. Event handling stores an inbox record only.

| HTTP | Handling |
| --- | --- |
| 400 | Fix the card ID or remove unexpected parameters. |
| 401, 403 | Check Strapi identity, permissions, reporting allowlist and environment. |
| 404 | Refresh issuer and report names. |
| 422 | Hide an unsupported report. |
| 502 | Upstream request or response validation failed. No automatic fallback. |
| 503 | Check issuer IDs and credentials on the server. |

## Adding an issuer and assessing readiness

1. Implement `IssuerAdapter` in `src/finance/issuers`. Keep constructor and
   credential checks offline. Pin upstream origins and explicitly map and
   validate responses. Declare card or account scope. Expose only implemented
   optional methods. Never expose a test write method to live or customer code.
2. Add a stable ID in `registry.ts` with its name, documentation, products,
   factories and optional signed sandbox webhook support. The ID union,
   selector and catalog follow the registry. Forward any new secret bindings
   only to the server. Preserve historical IDs and immutable product mappings.
3. Run the local checks in [card-providers.md](card-providers.md) with sanitized
   fixtures. Test errors, malformed replies, wrong account and card references,
   duplicate callbacks and unresolved operations. Confirm existing cards
   continue to resolve to the saved issuer.
4. Before sign-off, verify a dedicated test account, scopes and signing settings
   with the issuer. Compare balance, terms, issued card and history to the portal.
   Exercise test issuance, funding, status reconciliation, freeze and unfreeze
   where available. Check signed callback delivery, duplicate handling and a
   timeout without reissuing the debit. Record any sandbox-only limitations.

The v1 surface is read-only. Live issuance, real funding, wallet provisioning,
withdrawals, limit enforcement and automated settlement require separate
authorization, controls and end-to-end verification. Product eligibility alone
does not prove wallet enrollment. A passing fixture run establishes local
compatibility only.
