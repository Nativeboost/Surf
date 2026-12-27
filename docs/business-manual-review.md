# Surf Card · Business purchase review

This is a single-use workflow for one previously pinned invitation, one Business card and exactly 5 USDT on TRON mainnet. Production stays closed without an independent AML mandate and a signed payer report. No admin session or customer API can declare a transaction clean. A reviewer is responsible for the actual analysis. The service checks the signature, binding and chronology, and cannot establish that an external report is truthful.

## Customer request

On the pinned Business checkout, **Request review** saves one reference in the Strapi case store. Before accepting a new request, the server checks the manual policy, mandate, receiving configuration and assigned reviewer's active finance access. If the queue is unavailable, checkout shows **Review unavailable** and preserves any existing reference. Once the queue recovers, the same request resumes automatically. Finance can find the reference under **Risk & Compliance → Business** even while the reviewer is unassigned.

Checkout refreshes the portfolio every minute while visible and when the customer returns to the tab. Only a live server quote opens the payment method. Refreshing or submitting a review request cannot approve an account, allocate a deposit address, submit a transfer or issue a card.

## Responsibilities

* Compliance must first authorize the procedure, jurisdiction, data sources, evidence retention, handling of suspicious or unmatched funds and escalation owner. Keep records in an access-controlled case system. Never put identity documents, issuer credentials or private keys into Strapi.
* The independent authority controls the signing key outside Surf. The Cloudflare binding `SURF_BUSINESS_AML_MANDATE` is a JSON record with the approved `policy` SHA-256 digest, `owner` matching the existing invitation digest, numeric `reviewer` Strapi admin ID and `spki` (standard base64 of the P-256 public key in DER). Use separate production and test authorities. A customer cannot be the reviewer. Limit permission to change the mandate separately from admin access.
* The assigned super-admin uses **Risk & Compliance → Business → Проверить статус**. Only this admin sees the case facts and can import a signed result for the current stage. The browser provides no payment destination, payer address, amount or reviewer identity.
* Keep the mandate available through reconciliation. New manual admissions require explicit manual enrollment and cannot coexist with an active or partially configured commercial screening policy. A provider failure never selects manual review. Existing orders retain their screening policy. Flex+, reloads and general checkout still require Scorechain.

## Two signed records

1. Before any invoice, verify identity, authority over the source of funds, origin of funds, sanctions and other risk factors under the approved procedure. Compare the owner, treasury, token, policy and order terms with the case. Record the decision in the external case system. The signed payer report must cover the full invoice window and is valid for a maximum of 24 hours. The customer starts checkout. Normal issuer, wallet, mail, subsidy, limits and ledger checks still apply.
2. After finality, the service places the exact transfer on hold. It obtains the sender from the actual USDT Transfer log and reads the history again on submission. Compare the transaction, sender, source attribution and exposure including indirect risk to the pre-screened payer. Unresolved, third-party, sanctioned or ambiguous sources require a hold. Sign a distinct transaction assessment within 24 hours of the receipt. The receiving wallet, network, order, destination, log index, sender, amount and time are bound to the verification.
3. A positive transaction review only queues normal reconciliation. Treasury confirmation, ledger backing, daily budget and issuer guards still apply. The import never calls the issuer or signs a transfer. **Live Sales** shows the payment and subsequent issuance separately. A hold cannot be overwritten via the review endpoint. Escalate any rejection, expiry, key change, disputed deposit or failure to Compliance. Do not retry a transfer or clear an order by editing the database.

## Data contract for the independent authority

For each stage, the protected endpoint returns `facts` and `scope`. Verify the facts independently. Scope is the lower-case SHA-256 digest of the ordered UTF-8 JSON facts from the server, with no whitespace. The returned subject is for case lookup and must match the owner digest. The signed report file contains exactly seven fields.

| Field | Meaning |
| --- | --- |
| scope | Matching stage digest |
| at | Decision time in epoch milliseconds |
| decision | pass or hold |
| sanctions | SHA-256 of the dated sanctions screening report |
| source | SHA-256 of the identity and funds file, or of the source attribution report for the actual receipt |
| assessment | SHA-256 of this stage's risk analysis, disposition and analyst record |
| signature | Standard base64 P-256 ECDSA signature, SHA-256, IEEE P1363 encoding |

The signed bytes are the compact UTF-8 JSON array `["manual_business_v1",scope,at,decision,sanctions,source,assessment]` with values in that order. Use three distinct evidence files per review. Retain the files, approved mandate and signature audit outside the application. There is no signing service in this repository.

## Deployment and rollback

The PostgreSQL v2 check retains the Scorechain requirements and validates the manual evidence shape. A partial unique index prevents a second manual invoice. The replacement is installed before retiring the older constraint. Do not roll back to a binary that cannot interpret a pending manual order. Pause new purchases, retain the verification key and reconcile enrolled orders first. Never change an order's provider to resolve an incident.
