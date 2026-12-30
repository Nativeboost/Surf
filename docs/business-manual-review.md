# Surf Card · Business purchase review

This is a single-use workflow for one previously pinned invitation, one Business card and exactly 5 USDT on TRON mainnet. Funds remain on the isolated receiving address until both decisions are signed and independently verified. No admin session or customer API can declare a transaction clean. A reviewer is responsible for the actual analysis. The service checks the signature, binding and chronology, and cannot establish that an external report is truthful.

## Reserving the invoice

The assigned operator can select **Выставить счёт Business · 5 USDT** once in the Business panel for the pinned pilot. The server reads live IZIPAY terms, verifies availability and reserves the next dedicated TRON index after checking its history. The invoice number, owner digest, price, address and treasury commitments, issuer terms and operator ID persist in the Strapi store under the deposit allocation lock. Retries reuse the reservation. Other orders skip that index.

Before disclosing a payment address, register the reviewer’s key in Strapi and bind the matching public mandate separately in the production Worker. The enrollment identifies the reviewer. It does not approve a payment. A missing key, invalid proof, mismatched binding or disabled reviewer prevents the reserved checkout from opening or showing its QR. For an existing clean, unpaid reservation, enrollment leaves the original expiry unchanged. Continue monitoring any address already disclosed to a customer.

Surf prepares the collection fees before checkout. With a bound reviewer, valid issuer terms and an unused reservation, only the designated operator can see the new TRON address under **Только TRX от Surf** in Risk & Compliance. Use Surf funds for the TRX shortfall shown there. Never send USDT for this step. The panel only reads the balance. It does not transfer money. No customer payment window is running yet. Check the status again after confirmation. The destination disappears from the operator panel once funded or opened.

The customer quote and both opening paths require a confirmed TRX balance covering the configured collection fee limit at this exact reserved address. This ceiling is a readiness check for the pilot. Actual usage may be lower and the collector checks resources again after receipt. An unknown balance or mismatched address leaves the window closed. The customer pays 5 USDT. Only the verified customer receives the payment QR via **Get a card** or **Pay 5.00 USDT**. The operator can open the same 30-minute window when the customer is ready. The service rechecks the issuer offer, wallet commitments, reviewer and address history. A previous hold cannot be replaced.

The receipt stays in the customer deposit hold account. Neither collection nor issuance is possible with only an intake marker. The reviewer signs a payer decision and a separate transfer assessment within 24 hours of the confirmed transfer. Late, disputed and rejected transfers require manual resolution. Refunds are not automatic. Never ask for a repeat transfer.

## Customer checkout

The Business payment screen preselects USDT on TRON mainnet. It shows the signed-in customer's review status and reference when available. Only an explicit request submits a case to a staffed queue. The Pay button requires a live quote. Status refreshes cannot create an invoice or submit a request. An open order links back to its original invoice.

Existing request references remain in the Strapi case store for **Risk & Compliance → Business**. The manual policy, mandate, receiving configuration and assigned reviewer's role must be valid to submit a request. A paused request retains its reference. No request or status update can approve an account, allocate an address or issue a card.

## Deposit address and Tatum

Surf derives a unique TRON address for each invoice from the configured receiving account. After committing a new Business reservation, the server immediately checks address history through Tatum using the scheduled worker's lease. If that read fails, the worker can retry. Only an unexpired invoice in the awaiting state can show the address and QR. Reloads keep the same invoice. Never send funds to the treasury address shown in operations. Checking payment reads the stored order. The final step opens only after issuance.

For the pinned 5 USDT Business purchase, the worker checks the actual sender from the confirmed USDT Transfer log with [Tatum's address API](https://docs.tatum.io/reference/checkmalicousaddress). Each address lookup costs one credit. Opening the checkout, refreshing the QR and polling an unpaid invoice make no address screening requests. The worker uses the existing mainnet key. It accepts no sender input from the customer.

A list match or an inconclusive response puts the receipt on hold in Live Sales. The receipt claim and ledger entry remain attached to the order. This hold stops collection and issuance without automatic paid retries. The payment event stores the outcome without the provider payload. Investigate the original receipt before further action. Never request a second transfer.

A negative match means the address was absent from Tatum's lists. The [coverage guide](https://docs.tatum.io/docs/fraud-detection-compliance) does not establish TRC-20 transaction risk by transaction hash, token contract and transfer direction. The original payer and transaction checks remain required.

## Responsibilities

* Compliance must first authorize the procedure, jurisdiction, data sources, evidence retention, handling of suspicious or unmatched funds and escalation owner. Keep records in an access-controlled case system. Never put identity documents, issuer credentials or private keys into Strapi.
* The designated reviewer controls the signing key on a trusted device. The Cloudflare binding `SURF_BUSINESS_AML_MANDATE` contains the public mandate. Existing document-based mandates carry a `policy` SHA-256 digest. The single Business pilot instead carries the explicit `pilot` scope and `proof` of key possession. Each variant has a matching invitation digest in `owner`, numeric Strapi `reviewer` ID and a public P-256 key in DER, encoded as standard base64 in `spki`. Use separate production and test authorities. A customer cannot be the reviewer. Limit permission to change the mandate separately from admin access.
* For surf-account-6, the reserving operator and reviewer use one Strapi account in **Risk & Compliance → Business**. Only the active, unblocked admin with ID 1, the pinned email digest and the sole super-admin role can manage this invoice, register a key or submit a review. Other super-admins can check setup status. The customer is a separate identity. The former reviewer's signatures cannot be reassigned. A different reservation owner or an unexpected registration requires investigation.
* Keep the mandate available through reconciliation. New manual admissions require explicit manual enrollment and cannot coexist with an active or partially configured commercial screening policy. A provider failure never selects manual review. Existing orders retain their screening policy. Flex+, reloads and general checkout still require Scorechain.

## Reviewer setup in Strapi

1. In **Risk & Compliance → Business** the operator can inspect the reviewer role, account, receiving settings, issuer configuration and mandate. The panel may read a fresh issuer quote and the network balance for the reservation. Status checks do not open a payment window or initiate a transfer.
2. Stay signed in as the same assigned admin on a trusted device. In **Risk & Compliance**, enter and confirm a signing password and select **Подключить устройство**. The browser opens the existing local key or creates one if the slot is empty. It reads the encrypted key back, verifies a proof of possession, starts a download of the encrypted backup and registers the public key and proof directly in Strapi. Verify that the backup was saved, and keep its password separately. If the browser blocks the download, retain the browser profile and its storage. Keep private backups and passwords off the server. To reuse a previous backup or public registration file, select **У меня уже есть файл** instead.
3. The Strapi server derives the owner from the pinned invitation and verifies a P-256 ECDSA signature (SHA-256, P1363) over the compact UTF-8 array `["surf-business-pilot-tron-5-v1",owner,1,spki]`. This proof binds the reviewer key for one Business card at 5 USDT on TRON. No procedure file is required for this scope. It asserts no document approval or risk decision. The enrollment is write-once and cannot replace a prior order or payer review.
4. The operator retrieves the public registration from **Данные для Cloudflare** in the same panel, compares the key identifier with the one on the signing device and installs it separately in the Worker binding. The first signed decision occupies the same write-once slot used for offline decisions. Settlement requires the independent pin. The server rechecks the approval against the pinned key, owner, current treasury and time window. A hold, expired decision or mismatch keeps funds on hold. Never request a second decision to replace a hold.
5. With the pinned reviewer, an unsigned reserved invoice waits for a real receipt. After finality, sign the payer review and then the exact transfer review with the same key. For each stage, select the three evidence files and the decision, and sign locally. The encrypted backup can be imported on the reviewer's device. The evidence files stay local. Older pre-authorized orders keep their original signature and timing requirements.

### Recovering a missing registration

Open **Risk & Compliance** on `cms.surf.cards` as the designated admin. Check for **Оператор и проверяющий**, the current server check time, invoice reference and key identifier. The identifier is a short checksum for comparison only. The server checks the full public key and proof. If the panel cannot read the record, it must report that error. A read error cannot establish that the key is missing.

If the production database confirms there is no registration, the designated reviewer can choose **У меня уже есть файл → Восстановить мандат**, select the original public `mandate.json` locally and choose **Подтвердить восстановление**. The browser verifies the account, pilot, reviewer and signature before submitting only the public key and proof to the existing reviewer endpoint. It reads the record back before confirming success. The same panel shows the verified registration for Cloudflare. Keep the encrypted private backup and password on the reviewer's device. Never send them in chat. A different key, duplicate records or a conflicting binding require investigation.

Recovery does not start the timer, approve a payment or replace either signed review. After binding, check the replacement address resources and quote before inviting payment.

### Returning after the payment window

When the window closes, stop all payment attempts. The scheduler checks for transfers made during the window for at least 15 more minutes. The checking state alone does not establish a receipt. Once the server confirms expiry without a transfer, the designated operator uses **Подготовить новый счёт без запуска таймера**. This reserves a fresh reference and address. Prepare the network fees on the new address before the customer opens the invoice. A retry of a stale purchase request can reserve the same successor but cannot open it without its own confirmed balance. Never reuse the old address.

Renewal checks the owner, reviewer, quote, wallet, absence of claims and confirmed TRC-20 history. A failed history read blocks renewal. The old row stays expired, linked to its successor and monitored for late transfers. A detected late deposit requires manual investigation. Do not pay twice. Never delete an expired record or reuse its address.

## Two signed records

1. Before allowing settlement, verify identity, authority over the source of funds, origin of funds, sanctions and other risk factors under the approved procedure. Compare the owner, treasury, token, policy and order terms with the case. Record the decision in the external case system. For a held receipt, both reports must follow receipt and the payer report must precede or coincide with the transfer assessment. Older pre-authorized invoices retain their original timing checks. Normal issuer, wallet, mail, subsidy, limits and ledger checks still apply.
2. After finality, the service places the exact transfer on hold. It obtains the sender from the actual USDT Transfer log and reads the history again on submission. Compare the transaction, sender, source attribution and exposure including indirect risk to the verified payer. Unresolved, third-party, sanctioned or ambiguous sources require a hold. Sign a distinct transaction assessment within 24 hours of the receipt. The receiving wallet, network, order, destination, log index, sender, amount and time are bound to the verification.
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

Keep the held-receipt database constraint during rollbacks. Older builds that require a payer signature at insertion cannot start against pending held rows. Do not delete payment records or remove constraints.
