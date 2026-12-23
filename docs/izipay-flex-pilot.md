# IZIPAY Flex+ live pilot

The pilot runs on the standalone `surf-cards-izipay-flex-pilot` Worker and
its own SQLite Durable Object. Deploy only `wrangler.izipay-flex-pilot.jsonc`.
The Worker uses its own `workers.dev` hostname and does not route any Surf
Cards site traffic.

Configure these Worker secrets:

| Secret | Source |
| --- | --- |
| `IZIPAY_LIVE_KEY` | New IZIPAY account's live key |
| `IZIPAY_LIVE_SIGNING_SECRET` | Signing secret for that key, if configured |
| `IZIPAY_LIVE_CARD_WEBHOOK_SECRET` | Signing secret for the new pilot subscription |
| `FLEX_PILOT_OPERATOR_KEY` | Independent, randomly generated operator credential |

Use the operator credential as a Bearer token for `GET /operator/terms` and
`GET /operator/events`. The terms route calls only `GET /api/v1/balance`.
It shows IZIPAY's Online Card terms. Both operator routes deny unauthenticated
requests. Issuance, top-ups and other financial writes are unavailable.

After checking the Worker and its account terms, register
`POST /api/issuer-webhooks/izipay/live` at the new Worker's HTTPS origin.
Subscribe only to `card.issued`, `card.transaction`, and `topup.completed`
for this stage. Store the returned signing secret through Worker Secrets.
The callback verifies raw bytes, rejects sandbox events and filters events
before persisting. A signed issuance associates a card only when the client
reference belongs to the pilot and the masked number matches the Online
Mastercard range. Subsequent events are accepted only for associated cards.
The journal retains identifiers and timestamps for reconciliation.

For a deployment check without a real card, send a signed fixture with a
non-pilot reference. Expect 204 and an empty journal. Expect 401 from the
same payload with an invalid signature. Use IZIPAY's webhook list to verify
the new subscription independently. A real issuer delivery requires a later
approved operation or a provider-generated test event.

For local checks run:

```bash
./cloudflare/node_modules/.bin/wrangler deploy --dry-run \
  --config wrangler.izipay-flex-pilot.jsonc --outdir .tmp/izipay-flex-pilot
node --test cloudflare/izipay-flex-pilot.test.mjs
```
