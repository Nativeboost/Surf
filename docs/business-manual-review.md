# Surf Card · Business purchase review

This is a single-use workflow for one previously pinned invitation, one Business card and exactly 5 USDT on TRON mainnet. Funds remain on the isolated receiving address until both decisions are signed and independently verified. No admin session or customer API can declare a transaction clean. A reviewer is responsible for the actual analysis. The service checks the signature, binding and chronology, and cannot establish that an external report is truthful.

## Scope of the controls

The reserved invoice, 24-hour review window, local P-256 reviewer key, separate payer and transfer signatures and restriction on reviewing your own payment are Surf pilot controls. The same assigned Strapi administrator may reserve the invoice and perform both reviews for a different customer. The internal signing key is unrelated to the IZIPAY API secret or the receiving wallet.

The [IZIPAY Business API](https://izipay.me/api-docs/) debits the partner balance when Surf selects `pay_currency=balance`. [IZIPAY terms](https://izipay.me/terms-conditions) §§4 and 11 allow source inquiries and refer to separate partner terms. A [Tatum address lookup](https://docs.tatum.io/reference/checkmalicousaddress) describes a wallet address. Neither interface establishes the origin of funds for a Surf receipt. Check the actual partner agreement, issuing program, operator jurisdiction and applicable rules before changing review policy. An exchange may have its own requirements for withdrawals.

## Reserving the invoice

The assigned operator can select **Выставить счёт Business · 5 USDT** once in the Business panel for the pinned pilot. The server reads live IZIPAY terms, verifies availability and reserves the next dedicated TRON index after checking its history. The invoice number, owner digest, price, address and treasury commitments, issuer terms and operator ID persist in the Strapi store under the deposit allocation lock. Retries reuse the reservation. Other orders skip that index.

Before disclosing a payment address, register the reviewer’s key in Strapi and bind the matching public mandate separately in the production Worker. The enrollment identifies the reviewer. It does not approve a payment. A missing key, invalid proof, mismatched binding or disabled reviewer prevents the reserved checkout from opening or showing its QR. For an existing clean, unpaid reservation, enrollment leaves the original expiry unchanged. Continue monitoring any address already disclosed to a customer.

Receiving 5 USDT requires no TRX on the Surf address. The [direct receipt path](business-pilot.md) verifies funds at that address independently of any later treasury transfer. Only the legacy collector checks resources for an outbound transaction. Never request an additional customer payment. The panel does not submit any transaction.

After both signatures, the original Tatum screening and a unique ledger allocation have been verified, an HTTP 402 on Tatum’s incoming history read permits a read-only check on [TronGrid mainnet](https://developers.tron.network/reference/select-network). It sends only public blockchain identifiers. The complete [USDT history in both directions](https://developers.tron.network/reference/get-trc20-transaction-info-by-account-address) must match a single transfer and the [solid receipt](https://developers.tron.network/reference/gettransactioninfobyid-1). The event records which node was used. Missing or partial results defer confirmation. Conflicting transfers stop processing. This fallback cannot approve a review, open a new invoice, initiate a transfer or enable issuer requests.

With a verified mandate and a current offer, the customer can choose **Get a card** in Cards, or **Pay 5.00 USDT** on the payment screen. Only the verified customer receives the address and QR. The reserving operator also has a separate action to open the same 30-minute window. Never start it before the customer is ready. The service checks the issuer offer, wallet commitments, active reviewer and address history again. A previous hold cannot be replaced.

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
3. The Strapi server derives the owner from the pinned invitation and verifies a P-256 ECDSA signature (SHA-256, P1363) over the compact UTF-8 array `["surf-business-pilot-tron-5-v1",owner,1,spki]`. This proof binds the reviewer key for one Business card at 5 USDT on TRON. No procedure file is required for this scope. It asserts no document approval or risk decision. Initial enrollment cannot overwrite an existing registration, order or payer review. Key replacement follows the separate procedure below.
4. The operator retrieves the public registration from **Данные для Cloudflare** in the same panel, compares the key identifier with the one on the signing device and installs it separately in the Worker binding. The first signed decision occupies the same write-once slot used for offline decisions. Settlement requires the independent pin. The server rechecks the approval against the pinned key, owner, current treasury and time window. A hold, expired decision or mismatch keeps funds on hold. Never request a second decision to replace a hold.
5. With the pinned reviewer, an unsigned reserved invoice waits for a real receipt. After finality, sign the payer review and then the exact transfer review with the same key. For a verified reserved receipt, review the three generated documents for each stage and sign locally. Legacy cases use the original file picker. The encrypted backup can be imported on the reviewer's device. The evidence files stay local. Older pre-authorized orders keep their original signature and timing requirements.

### Reports in Risk & Compliance

For a paid, pre-bound reservation, open **Risk & Compliance → Business → Плательщик**. The assigned reviewer sees the order, transfer, sender, deadline and recorded Tatum address result. Strapi looks up the original payment event and rechecks the solid receipt. Refreshing can incur TRON history and receipt reads. It never repeats the address screening call. Conflicting or unavailable evidence prevents approval. Escalate unresolved discrepancies without requesting a second payment.

1. For the verified 5 USDT reservation of `surf-account-6` under the one-card pilot mandate, the first report uses the dated Tatum result and Surf event ID for the exact sender on both stages. The form does not require a separate name-search file or reference and the signed record makes no assertion of a name search. The independent reviewer must compare the address and transaction, assess applicable restrictions and perform any additional checks required by law, issuer terms or procedure. Tatum alone cannot identify the payer or clear transaction risk. Hold unresolved cases. Other mandates retain their existing evidence requirements.
2. Open **Текст отчёта** to inspect each report. Confirm the payer’s link to the account, authority and origin of funds. For the transfer verify attribution to the payer and exposure. The TRON claim key identifies only the deposit. Use **Выбрать документ из досье** to reference the supporting evidence by SHA-256, or enter its existing non-personal case reference. Keep original records in the protected case system. Files up to 50 MB are read locally. Only file fingerprints can be restored in the same tab for the same receipt, key and stage during the review window. Keep names, identity numbers and credentials out of the form. Confirm findings only after checking the evidence. No decision is selected automatically.
3. Check **Обоснование решения**. Strapi drafts this section from the verified receipt and the stored Tatum address result. Confirm the UTC times, amount, transfer ID and log index. Edit the text as needed, then check **Текст отчёта**. Changes to checkboxes or evidence preserve the current text. Refreshing the page discards edits and generates a new draft. The form lists outstanding items under **Решение**. A hold requires a separate explanation in **Причина приостановки**.
4. Choose the decision and sign on the enrolled device. Save the local JSON bundle in the protected case system. It contains the public key, scope facts, three document texts and the signed decision. To reproduce the three SHA-256 values, hash each decoded `documents[i].text` as UTF-8 including its final newline in sanctions, source, assessment order. The server receives the existing seven-field decision. The file proves local signing, not server acceptance. Check the current status separately.
5. After a successful payer decision, review **Перевод** separately. Compare the two payer report digests shown automatically with the signed payer bundle. No finding or decision is copied into the next stage. A download can be retried on the same page before closing or reloading it. Keep signed bundles private.

### Checking a registered signing key

Open the paid case in the original browser profile on cms.surf.cards. **Ключ подписи** compares the local record with the full registered public key and owner. A matching public key does not establish possession. Use **Проверить ключ и пароль** for a local unlock check without saving a key or submitting a decision. **Скачать зашифрованную копию** requires the signing password and saves the encrypted backup only.

On another trusted device, use **Использовать резервную копию** and select the original `reviewer-private.json`. The chosen file takes precedence for this stage. A successful signing operation caches the verified key only in an empty slot. If storage is unavailable or holds a different key, select the backup again for the second stage. The receiving wallet backup and the public mandate cannot sign either decision.

If the password or all copies are lost, preserve browser storage, registration and the paid order. The original password cannot be reset. A verified replacement may be prepared before the first decision. A signed or expired case requires reconciliation. Never request a second payment.

### Recovering a signing key before either decision

For a confirmed reservation still awaiting the first decision, open **Восстановление доступа к подписи** and select **Зарегистрировать проблему с подписью**. The assigned operator can record one internal incident per receipt. Strapi verifies the active operator, existing public registration, independent mandate, reservation, transfer allocation and review window. Reload to verify the same incident number. Other authorized operators can see the reference and key label.

The incident is local to Strapi. It sends no notification and grants no authority. The operator can perform key recovery without a second Strapi login. The payment, review window, named authority and conflict-of-interest rule remain unchanged.

1. In **Восстановление доступа к подписи**, select **Перевыпустить ключ подписи** on the designated reviewer's trusted device. Use a new password of at least 16 characters, confirm it and select **Создать ключ и скачать копию**. The browser stores a second encrypted key separately and verifies it before transmitting only public material and proof bound to this incident, receipt and old key. Keep the encrypted backup separate from its password.
2. Check the new key label against the downloaded filename. Use **Скопировать новый публичный мандат** to set the existing `SURF_BUSINESS_AML_MANDATE` Worker binding through authorized Cloudflare administration. Never put a private backup or password there. Confirm the Strapi container has received the new configuration. Until activation, a mismatch blocks both keys. A pending proposal by itself has no authority.
3. Refresh the Business status. **Завершить замену ключа** appears only for the matching new Worker key. Check the label and confirm once. The server verifies the original grant and receipt, both public proofs, active operator and absence of any payer decision under the same lock as submission. It retains the old registration and activation record. If the receipt has changed, a decision arrived, or the window expired, stop and reconcile. Do not replace a signed decision or retry the customer payment.

In **Источник средств**, the reviewer can link the genuine evidence file, use its existing case reference, or document the records directly inspected, who controls the funds and their origin in the local payer report. Retain the underlying evidence in the protected dossier. The matching transfer can reuse the signed source report digest. Verify sender attribution and transfer risk separately. Changing either clears the source and risk confirmations and the selected decision. Review both findings again. The file stays local. A Tatum event, a TXID and an access incident number are not source records.

### Recovering a missing registration

Open **Risk & Compliance** on `cms.surf.cards` as the designated admin. Check for **Оператор и проверяющий**, the current server check time, invoice reference and key identifier. The identifier is a short checksum for comparison only. The server checks the full public key and proof. If the panel cannot read the record, it must report that error. A read error cannot establish that the key is missing.

If the production database confirms there is no registration, the designated reviewer can choose **У меня уже есть файл → Восстановить мандат**, select the original public `mandate.json` locally and choose **Подтвердить восстановление**. The browser verifies the account, pilot, reviewer and signature before submitting only the public key and proof to the existing reviewer endpoint. It reads the record back before confirming success. The same panel shows the verified registration for Cloudflare. Keep the encrypted private backup and password on the reviewer's device. Never send them in chat. A different key, duplicate records or a conflicting binding require investigation.

Recovery does not start the timer, approve a payment or replace either signed review. After binding, check the replacement address resources and quote before inviting payment.

### Returning after the payment window

Wait for the scheduler to finish the 15-minute settlement grace period. For the operator-reserved 5 USDT pilot with a bound key and no signed decisions, the buyer can request a fresh invoice after the server confirms expiry. The original operator can also prepare the replacement in advance using **Подготовить новый счёт без запуска таймера**. This reserves a new reference and address without starting the timer. Opening an old link must never show the expired QR.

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
| sanctions | SHA-256 of the dated screening report. For the reserved pilot it covers the Tatum address result and manual review of applicable restrictions. |
| source | SHA-256 of the identity and funds file, or of the source attribution report for the actual receipt |
| assessment | SHA-256 of this stage's risk analysis, disposition and analyst record |
| signature | Standard base64 P-256 ECDSA signature, SHA-256, IEEE P1363 encoding |

The signed bytes are the compact UTF-8 JSON array `["manual_business_v1",scope,at,decision,sanctions,source,assessment]` with values in that order. Use three distinct evidence files per review. Retain the files, approved mandate and signature audit outside the application. There is no signing service in this repository.

## Deployment and rollback

The PostgreSQL v2 check retains the Scorechain requirements and validates the manual evidence shape. A partial unique index prevents a second manual invoice. The replacement is installed before retiring the older constraint. Do not roll back to a binary that cannot interpret a pending manual order. Pause new purchases, retain the verification key and reconcile enrolled orders first. Never change an order's provider to resolve an incident.

Keep the held-receipt database constraint during rollbacks. Older builds that require a payer signature at insertion cannot start against pending held rows. Do not delete payment records or remove constraints.
