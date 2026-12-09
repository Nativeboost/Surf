# Surf Finance

Open **Finance** in the Strapi sidebar. The Strapi source reads the database. The demo selector uses synthetic records in memory. The window includes deposits registered in Strapi during the selected 7, 30 or 90 days and all financial legs attached to those deposits. Search and status affect the active table and CSV export. Summary cards cover the full window.

| Content type | Purpose |
| --- | --- |
| Treasury Wallet | Asset/network pool, public address, availability and rotation preference |
| Payment Address | Deposit address associated with a pool and order |
| Crypto Payment | Observed transfer, confirmation state and optional USD valuation |
| Conversion | Deposit conversion with gross, fee and net USD amounts |
| Card Funding | Credit linked to a conversion |
| Card Transaction | Purchase or refund linked to a funding record |
| Webhook Event | Provider event inbox and processing status |

USD ledger fields ending in Cents are integer minor units. Network expenses are recorded separately from the customer fee and the Surf margin. A missing USD valuation remains unknown. Reconciliation compares gross, fee, net and credited amounts across the links, and flags overfunding, inconsistent conversion arithmetic and failed operations. Card spending does not reduce the amount previously credited. Monetary states in Content Manager use the field entryStatus; existing payment and address database records retain their original status column.

The rotation switch saves the pool preference. On-chain listening, address assignment, execution of FX, card issuance and funding require a separately configured processor. This module records their results. Its report and rotation routes require a Strapi super administrator.

## Running the synthetic scenario

From the repository root run `npm ci`, then `npm run finance:demo`. The script compiles the backend, creates the fixture in the local SQLite file `.tmp/finance-top-up-demo.db`, and verifies its relationships. Run it again to check idempotency. Each fixture order, address, event, deposit and its dependent records are written within a transaction. No provider credentials are needed. To inspect that local database in Content Manager, set `DATABASE_CLIENT=sqlite` and `DATABASE_FILENAME=.tmp/finance-top-up-demo.db` in a local Strapi environment.

## Receiving stablecoins with Trust Wallet

Wallet Core validates public addresses locally. The operator creates or imports the company wallet on a company-controlled device, backs it up there, selects Receive for the intended asset and network and confirms the displayed address. In Finance → Treasury Wallets create a pool with addressSource set to trust_wallet. Only public receive addresses belong in this field. Address validation checks syntax and excludes configured token identifiers; the operator verifies control on the device. No seed, private key or signing API is used by the CMS.

The receiving table lists USDT and USDC on Ethereum, Solana, Avalanche C-Chain, Celo and Aptos, USDT on TRON, Binance-Peg BSC-USD on BNB Smart Chain and USDT0 on Arbitrum One. The Arbitrum deployment is listed at https://docs.usdt0.to/technical-documentation/deployments and BNB token metadata is published in the Trust Wallet smartchain registry. Native token identifiers come from https://tether.to/en/supported-protocols/ and https://developers.circle.com/stablecoins/usdc-contract-addresses. Legacy pools keep their existing source. When TATUM_API_KEY is configured in Worker secrets, the table reads the free Tatum alert capabilities catalog to check mainnet INCOMING_FUNGIBLE_TX for each chain. This lookup does not register a subscription or prove delivery. Aptos requires another monitoring path if it is absent from the catalog. Configure alerts only after confirming the public addresses and provisioning an authenticated receiver separate from the Access-protected CMS.

## Charts and issuer reads

Crypto Inflows shows a daily USD chart and a deposit count by network. The chart follows the same deposit registration cohort and rolling period as the KPI cards. Card receipts, gross top ups, credited loads and calculated Surf margin are grouped by the deposit registration day, even if the linked operation happened later. The date selector gives the exact USD value. Filters in the journal do not change the period-wide totals.

The issuer panel uses the server adapters for GET /wallet/balance, /cards, /transactions and /bins. Card and transaction previews show the first five rows; the BIN catalog includes wallet compatibility and 3DS enrollment support. The demo selector always serves fixtures. With the ledger selected, live reads require SURF_PROVIDER_MODE=live and SURF_PROVIDER_TOKEN in protected service settings. The issuer balance is independent of the Strapi ledger.

Run `npm run build && npm run issuer:check` to exercise all four adapters without networking. When issuer access is enabled, an operator can run `npm run issuer:check -- --live` with the two settings above. The check prints the mode and row counts only.

## Importing company USDT receive addresses

Open Finance → Treasury Wallets with the Strapi ledger selected. A super administrator can expand the USDT import form, enter public Receive addresses for individual networks and save them together. The addresses are stored in the CMS database. Each new pool starts with rotation disabled. The importer validates all entries before committing any change. Repeating a successful import preserves the original pool. A conflicting or disabled pool must be reviewed in Content Manager. Importing addresses does not create Tatum subscriptions or initiate transfers.

## Card sales

Open Продажи карт in the Strapi admin to see paid purchases and distinct customer references per catalog product. Live figures use confirmed Card Orders, excluding sandbox activations. A separate Test Card Sale collection stores simulations and TRON Nile test invoices. A simulation freezes the catalog price and quantity, selected network, treasury pool and a unique TEST-prefixed destination. Replaying the checkout request reopens the same invoice. Two independent purchases always receive different test destinations. Coming Soon products cannot be ordered.

The preview shows Awaiting payment until an operator simulates a matching USDT receipt for the invoice, network and amount. Confirmation sets the paid date once and displays Active in the sandbox preview. Test sales, buyer counts and badges are isolated from the live payment ledger. Simulations run entirely in Strapi. Treasury addresses stay within the protected CMS and are not included in checkout responses.

## Card purchases and top ups

In Finance → Top up select the product to preview the split, or open its catalog record to edit `topUpFeePercent`. The default customer fee is 3%. Each classified receipt freezes its retail rate in basis points. Virtual Card supplier cost is 1.5% and Apple & Google Pay supplier cost is 2% of gross. Fees are rounded half-up to the nearest cent per receipt. The residual of the retail fee after supplier cost is the Surf share assigned to treasury.

In Content Manager, set `paymentPurpose` on a Crypto Payment to `card_purchase`, `virtual_top_up_v1` or `apple_google_top_up_v1`. Only confirmed, classified receipts enter the corresponding cash-flow totals. Historical unclassified receipts remain visible for review. Selecting a tariff for an old receipt uses the rate effective at classification, so verify the historical terms first. The separate sales dashboard counts paid orders and unique buyers. Sandbox test-sale rows stay outside the ledger.

A 1,000 USDT top up at 3% has a nominal USD card credit of 970. The issuer budget including cost is 985 for Virtual Card or 990 for Apple & Google Pay. Surf's calculated share is 15 or 10 respectively, before network expenses. The journal shows actual card credits from credited funding entries. The calculator and ledger make no issuer or blockchain transfers. The issuer's documented `POST /cards/{card_id}/fund` accepts only the USD card credit as `amount`; the budget including cost is an internal settlement estimate.

## Customer payment step for a test card purchase

In Продажи карт create a test invoice or open an existing row. «Открыть шаг оплаты на surf.cards» opens the personal TRON Nile payment step at /dashboard/cards?step=payment&test=nile. Simulated invoices and previously issued links remain available under /dashboard/cards/pay-test/. The signed link grants access to this single test invoice. Keep the full link with the intended tester. On the public dashboard, visitors can select a card and quantity and choose the TRON Nile test payment option. An anonymous same-origin request creates one test invoice per random checkout attempt. The server assigns the price and receiving address. Refreshing or retrying reuses the same invoice. Production card payments and issuer operations stay separate.

| Participant | Responsibility |
| --- | --- |
| Strapi and PostgreSQL | Freeze the catalog price, quantity and network, assign a unique non-spendable TEST address, store the 19-hour deadline and record the matched receipt once. |
| Customer checkout | Show the QR and copyable address for the same invoice, exact USDT amount and time remaining. Poll the server for the paid or expired state. |
| Sandbox operator | Simulate a receipt in Strapi. Matching uses the receiving address, asset, network, exact amount and unique event ID. Identical purchase prices can be used concurrently. |
| Cloudflare Worker | Serve only the test screen, its two assets and the read-only invoice projection on the customer hostname. |
| Tatum | For Nile invoices, supply the finalized block height, TRC-20 transfer logs and solid transaction receipts. |

New invoices expire after 19 hours. Older rows without a deadline keep their original behavior. Confirming a purchase changes the sandbox card sale status. It creates no card balance top up.

### TRON Nile test transfer

The first public Nile order creates a dedicated server-side TRON wallet if none is configured. Wallet Core draws 256 bits of entropy, and Strapi stores only authenticated ciphertext for the recovery material. Future invoices use the encrypted extended public key and transactionally allocate a new receive index. Customer browsers receive only invoice details. On the live Cards screen, selecting USDT / TRON Nile replaces the QR preview and demo address inside the original payment panel. The monitor recovers a delayed starting block from the invoice creation time, validates the Nile chain ID and uses finalized receipts. Without a Tatum key it uses the public Nile TronGrid node.

For the optional owner-managed wallet flow, open the private admin page `/admin/surf-sales?wallet=nile` on the wallet owner's device. The isolated form uses the bundled Trust Wallet Core to generate a dedicated TRON account and download its encrypted keystore. Reopen the downloaded file with its password on the same page to connect the public account and create the first Apple & Google Pay Nile test invoice. The owner keeps the file and password. The browser decodes the customer QR and compares it with the invoice address. Reopening the same backup returns the same invoice.

In Продажи карт select **TRON Nile · тестовый USDT через Tatum**. Choose automatic allocation and enter the account-level extended public key from a dedicated TRON test wallet plus its first receive address. Wallet Core derives the external address at m/44'/195'/account'/0/index and compares index 0 with the wallet before enabling issuance. Strapi encrypts the public key, stores its last allocated index in PostgreSQL and allocates each address within the invoice transaction. Retrying the same order reopens the same address. Existing invoices continue using their saved address. For an individual test the manual pool also accepts a fresh public receiver. Each address is assigned to one invoice permanently. The pool rejects known treasury addresses. Set a Nile-capable key in the Worker secret `TATUM_TESTNET_API_KEY`. The service can also use an existing server-side `TATUM_API_KEY` that has Nile access. At issuance Strapi checks the network ID, finalized head and transfer access. The Nile faucet contract has six decimals, verified from its deployed constructor on Nile Tronscan. If the provider plan restricts indexed logs, the monitor checks TRON solid block receipts through Tatum and saves progress after each block.

Open the customer link and use only faucet USDT on TRON Nile. The faucet lists the test token at https://nileex.io/join/getJoinPage. A Cloudflare Cron Trigger runs every two minutes. A Durable Object wakes Strapi when there are pending invoices. PostgreSQL retains the next block to scan across restarts. The monitor compares the token, destination, exact amount and inclusion time and validates the finalized receipt. A valid receipt sets the test card to Active once. A failed RPC request preserves the cursor for retry. Scanning continues after the displayed deadline until all blocks in the payment window have finalized.

## Mainnet card purchase pilot

Edit the one-time issuance fee in Content Manager → Card Product → Price USD. Virtual Card and Apple & Google Pay have separate prices. The authenticated card picker and checkout use the catalog. A new invoice freezes its price in cents. Editing the standard price changes new purchases for all customers using that product. To test a $1 deposit without changing retail prices, set Pilot Price USD to 1.00 on the product. The mainnet payment option shows this price only to the pilot account.

The TRON mainnet pilot is restricted to the verified customer identified by the Worker secret `SURF_DEPOSIT_PILOT_SUBJECT` (the existing `surf-account-<id>` identifier). Set `SURF_TRONGRID_KEY` for TronGrid reads and `SURF_TRON_ACCOUNT_XPUB` to the account-level extended public key of a dedicated mainnet TRON wallet. Its first external address at index 0 must match an active TRON USDT Trust Wallet treasury entry in Strapi. Each invoice receives its own address from index 1 onwards. Funds remain at that address in the receiving wallet, including after the invoice expires.

Choose a card with quantity 1 and select **TRON mainnet · TRC-20** from the pilot account. The invoice lasts 30 minutes. The existing Cloudflare scheduled trigger and the invoice status page reconcile confirmed TRC-20 transfers against the official USDT contract, destination, integer amount and transfer time. Confirmed payments appear in **Live USDT deposits** as `confirmed` / `issuer_pending`. Wrong amounts, multiple transfers observed at reconciliation, and late transfers are marked for review. The pilot reads the chain without signing transfers. The issuer pilot below handles card creation and its initial load. Existing invoices can be reopened from Cards in the pilot account.


### Prepare the receiving wallet

On an offline operator machine with the locked dependencies installed, run the command below with a backup path on protected storage outside the checkout. The CLI prompts for the keystore password, generates a Trust Wallet Core encrypted HD keystore, reads it back and outputs the account xpub and the first public receiving address. To check a second backup copy, run the verify command and compare both public outputs. The password and encrypted backup stay with the wallet operator.

```sh
node scripts/tron-receiving-account.cjs create /offline/backups/surf-tron.json
node scripts/tron-receiving-account.cjs verify /offline/second-copy/surf-tron.json
```

An existing offline TRON account can supply its own account-level xpub. A receiving address alone cannot generate the child addresses. Register the first address as the pilot's protected TRON USDT receiving account, then configure its matching xpub. Index zero identifies the account. Each invoice stores its index and receiving account for recovery at `m/44'/195'/account'/0/index`. Use the stored index to locate a payment even if wallet software stops scanning after a run of unused addresses. An automatic transfer to a central treasury is outside this pilot.

The per-invoice public-key derivation follows the pattern in the [BTCPay Server FAQ](https://docs.btcpayserver.org/FAQ/General/#how-does-btcpay-create-a-new-address-for-each-invoice). TRON finality checks follow the [TRON developer guide](https://developers.tron.network/docs/confirmation-semantics).

### Issue one paid pilot card

1. In Worker Secrets set `SURF_ISSUER_PILOT_TOKEN` to an enabled issuer API key. Set `SURF_ISSUER_VIRTUAL_BIN` and/or `SURF_ISSUER_WALLET_BIN` to the BINs enabled on that issuer account. The wallet product requires the issuer to advertise both Apple Pay and Google Pay for its BIN.
2. Configure the CMS email sender for card reveals using `SURF_CARD_MAIL_FROM` and `SURF_CARD_SMTP_URL`. The URL holds the authenticated SMTP account, using smtps on port 465 or required STARTTLS on 587. Percent-encode credentials in the URL. Confirm delivery to the pilot mailbox.
3. Verify the purchase in **Live USDT deposits**. For a deposit-only test, finish here. To authorize an actual issue, set `SURF_ISSUER_APPROVED_INVOICE` to the exact paid order reference and apply the Worker secrets to a fresh container instance. The issuer debits Surf's funded provider account for a fixed $50 initial card load and its published $1 issuance fee. This is independent of the customer's Strapi purchase price. Only the approved reference owned by the configured pilot subject is eligible. Clear the approval after the order reaches `issued`.
4. The job records its claim before submitting the request. It uses the order reference as the idempotency key and provider label. If the response is lost, leave the same approval in place while the job reconciles by reading the issuer list. `issuer_review` means the result needs reconciliation. If the service cannot find exactly one matching card, check the reference and BIN with the issuer. The job will not initiate another debit for that reference.
5. The account page shows the issued product, network, status and last four digits. The scheduled job refreshes card status. To view an active card's PAN, expiry and CVV, the signed-in owner requests a one-use email code tied to that card. Requisites come directly from the provider via the authenticated backend, expire from the visible page after 30 seconds and clear when the tab is hidden. Only masked card data is persisted. Cardholder identity uses the verified account ID and email. Wallet provisioning and later card top-ups are separate issuer operations.

The issuer's account activation steps, pricing, BIN capabilities and response fields are documented in its [API reference](https://usdtcryptocard.com/en/api-docs).
