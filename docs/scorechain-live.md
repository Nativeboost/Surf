# Surf Card · Scorechain for incoming USDT

This uses the commercial [Scorechain Risk Scoring API](https://tech-doc.api.scorechain.com/risk-scoring) for new paid IZIPAY card orders and top-ups on TRON mainnet. The [sandbox](scorechain-sandbox.md) remains a separate control with a fixed OFAC example. Never use the [free non-commercial sanctions service](https://www.scorechain.com/developers/free-sanction-api) or its credentials on customer data.

## Approval and configuration

The integration is off by default. A release does not authorize AML rules, start the pilot, grant an issuer budget or authorize paid API use. Keep new paid orders closed during setup. Verify the merchant's commercial entitlement, billing and transaction coverage. Record the agreed threshold, risk indicators, data sharing, review owner and escalation process before switching on. Scorechain is the only automated AML provider for new IZIPAY purchases and top-ups. A separately mandated [single Business review](business-manual-review.md) uses two signed assessments and cannot replace a pending or failed Scorechain check. Keep [legacy credentials](amlbot.md) only for previously enrolled receipts.

Use the production CMS Worker `surf-strapi-cms` in Cloudflare Workers & Pages. Store all three values as **secrets** in Settings → Variables and Secrets so independent Worker deployments preserve them. Applications running outside Cloudflare must use server-side secrets in the Strapi environment. Do not expose any of these values to the public storefront.

| Name | Purpose |
| --- | --- |
| `SCORECHAIN_MODE` | Set `off` while staging access. Use `required` only after approval. |
| `SCORECHAIN_API_KEY` | A dedicated commercial Scorechain key with access to the blockchain list and transaction risk scoring. |
| `SCORECHAIN_MIN_SCORE` | Approved integer from 1 to 100. A higher score means lower risk. No threshold is inferred from AMLBot. |

1. Confirm a backup, the nullable private `aml_provider` and `scorechain_minimum` fields on the live deposit table and that all CMS instances run the same version. Quiesce new orders before changing policy. Keep reconciliation of earlier orders running.
2. Stage the secret key and explicit `off` mode together. After deploying the settings, verify that the Strapi container picked them up. In Risk & Compliance choose **Проверить подключение**. This super-admin action makes one [GET /v1/blockchains](https://tech-doc.api.scorechain.com/blockchains) with no transaction or customer data. Expect a non-test TRON entry with FULL coverage. This only checks that endpoint. Confirm commercial scoring rights and remaining credits separately.
3. Only after approval, set the agreed minimum and `required` mode. Verify the running policy in Risk & Compliance and Live Sales. Missing key, malformed settings and unknown modes prevent new paid invoices. An unset or disabled policy closes new Scorechain purchases and top-ups, even with valid AMLBot credentials. Keep issuance and funding closed when mandatory screening is unavailable. Never turn off screening to release a hold.
4. For an independently authorized pilot order, check the analysis ID and actual result against Scorechain, the exact Tatum receipt and the recorded payment events. Check an authorized top-up separately. Keep broader traffic closed until these checks pass.

## Receipt and settlement

Each new Scorechain invoice records `aml_provider=scorechain` and its minimum at creation. Only a finalized, exact USDT receipt in the existing scheduler can reach the Scorechain POST. The outgoing fields are the transaction hash, TRON, the official token contract, TRANSACTION and INCOMING. Neither the customer's email nor card data are sent. Scorechain scores the transaction as a whole. The receiving address, amount and log index are verified locally and tied to that analysis. Only selected evidence is saved, including the analysis ID, score and pinned minimum.

The implementation holds transactions with high, critical or unknown severity, blocked counterparty types, blocklist exposure, returned risk indicators, missing or conflicting results or scores below the pinned minimum. Review this implementation against the approved policy before use. For a legacy row with a null provider, preserve its original AMLBot obligation. If the legacy row also has a pinned Scorechain minimum, both decisions must pass. A pending AMLBot lookup reuses saved Scorechain evidence. Do not backfill the provider on existing rows. The risk check cannot issue a card, release treasury funds or initiate a top-up on its own.

## Failure and rollback

On an ambiguous request, timeout, unexpected response, missing key or lost evidence, inspect Live Sales and the provider record. Do not automatically submit another paid analysis or overwrite evidence. No automatic refund or manual override is introduced. Pause new paid sales and funding before rollback. Preserve columns, keys and the screening-capable worker until all enrolled receipts are reconciled. Switching off blocks future orders. For a standalone Strapi scheduler, keep credentials and the required mode active for reconciliation and use the pilot switches to stop new orders. Do not run older binaries against enrolled orders. Previously issued invoices retain their original obligations.
