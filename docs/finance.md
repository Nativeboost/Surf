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

## Offline issuer settings

Open **Эмитенты** at `/admin/surf-issuers` as a Strapi super administrator. The registry starts empty. Profiles are local planning records with generated IDs. The page has no adapter, API key, host or live-mode settings. It leaves customer pricing, card bindings, reporting routes, deposits and the sandbox journal unchanged.

1. Add a profile. Enter the issuer's shared daily limit in USD and set the fees for each product. Mark support for both Apple Pay and Google Pay to make the profile selectable for Business. This is an operator declaration only.
2. Choose the issuer for Flex+ and Business and save the assignments together. They can share an issuer. To pause a profile, first unassign it from both products.
3. Preview up to USD 10,000 per test. Both percentages use the customer's original amount. The issuer fee includes the fixed USD amount. The test rejects a negative margin or zero credit.
4. **Учесть в тестовом лимите** records the card credit plus issuer fee against the issuer's remaining budget and that product's optional limit. A blank product limit uses the shared budget. Zero blocks the test. Usage resets at 00:00 UTC and survives edits and reassignments within the day.

The authenticated admin route `/surf-finance/issuer-plans` stores versioned snapshots in `surf_issuer_plans`. Each write requires the current revision. After a conflict, reload the page and review the latest settings before retrying.

## Running the synthetic scenario

From the repository root run `npm ci`, then `npm run finance:demo`. The script compiles the backend, creates the fixture in the local SQLite file `.tmp/finance-top-up-demo.db`, and verifies its relationships. Run it again to check idempotency. Each fixture order, address, event, deposit and its dependent records are written within a transaction. No provider credentials are needed. To inspect that local database in Content Manager, set `DATABASE_CLIENT=sqlite` and `DATABASE_FILENAME=.tmp/finance-top-up-demo.db` in a local Strapi environment.

## Receiving stablecoins with Trust Wallet

Wallet Core validates public addresses locally. The operator creates or imports the company wallet on a company-controlled device, backs it up there, selects Receive for the intended asset and network and confirms the displayed address. In Finance → Treasury Wallets create a pool with addressSource set to trust_wallet. Only public receive addresses belong in this field. Address validation checks syntax and excludes configured token identifiers; the operator verifies control on the device. No seed, private key or signing API is used by the CMS.

The receiving table lists USDT and USDC on Ethereum, Solana, Avalanche C-Chain, Celo and Aptos, USDT on TRON, Binance-Peg BSC-USD on BNB Smart Chain and USDT0 on Arbitrum One. The Arbitrum deployment is listed at https://docs.usdt0.to/technical-documentation/deployments and BNB token metadata is published in the Trust Wallet smartchain registry. Native token identifiers come from https://tether.to/en/supported-protocols/ and https://developers.circle.com/stablecoins/usdc-contract-addresses. Legacy pools keep their existing source. When TATUM_API_KEY is configured in Worker secrets, the table reads the free Tatum alert capabilities catalog to check mainnet INCOMING_FUNGIBLE_TX for each chain. This lookup does not register a subscription or prove delivery. Aptos requires another monitoring path if it is absent from the catalog. Configure alerts only after confirming the public addresses and provisioning an authenticated receiver separate from the Access-protected CMS.

## Charts and issuer reads

Crypto Inflows shows a daily USD chart and a deposit count by network. The chart follows the same deposit registration cohort and rolling period as the KPI cards. Card receipts, gross top ups, credited loads and calculated Surf margin are grouped by the deposit registration day, even if the linked operation happened later. The date selector gives the exact USD value. Filters in the journal do not change the period-wide totals.

The issuer panel supports USDT Crypto Card and IZIPAY Business. Read the
[provider setup and sandbox guide](card-providers.md) for product routing,
credentials, test commands and signed webhook handling. The ledger and
provider balances have separate sources. Demo mode always uses fixtures.

## Importing company USDT receive addresses

Open Finance → Treasury Wallets with the Strapi ledger selected. A super administrator can expand the USDT import form, enter public Receive addresses for individual networks and save them together. The addresses are stored in the CMS database. Each new pool starts with rotation disabled. The importer validates all entries before committing any change. Repeating a successful import preserves the original pool. A conflicting or disabled pool must be reviewed in Content Manager. Importing addresses does not create Tatum subscriptions or initiate transfers.

## Card sales

Open Продажи карт in the Strapi admin to see paid purchases and distinct customer references per catalog product. Live figures use confirmed Card Orders, excluding sandbox activations. A separate Test Card Sale collection stores simulations and TRON Nile test invoices. A simulation freezes the catalog price and quantity, selected network, treasury pool and a unique TEST-prefixed destination. Replaying the checkout request reopens the same invoice. Two independent purchases always receive different test destinations. Coming Soon products cannot be ordered.

The preview shows Awaiting payment until an operator simulates a matching USDT receipt for the invoice, network and amount. Confirmation sets the paid date once and displays Active in the sandbox preview. Test sales, buyer counts and badges are isolated from the live payment ledger. Simulations run entirely in Strapi. Treasury addresses stay within the protected CMS and are not included in checkout responses.

## Card purchases and top ups

In Finance → Top up select the product to preview the split, or open its catalog record to edit `topUpFeePercent`. The default customer fee is 3% for Flex+ and 3.5% for Business. The one-time catalog update changes both virtual products and preserves existing receipt rates. Each classified receipt freezes its retail rate in basis points. Virtual Card supplier cost is 1.5% and Apple & Google Pay supplier cost is 2% of gross. Fees are rounded half-up to the nearest cent per receipt. The residual of the retail fee after supplier cost is the Surf share assigned to treasury.

In Content Manager, set `paymentPurpose` on a Crypto Payment to `card_purchase`, `virtual_top_up_v1` or `apple_google_top_up_v1`. Only confirmed, classified receipts enter the corresponding cash-flow totals. Historical unclassified receipts remain visible for review. Selecting a tariff for an old receipt uses the rate effective at classification, so verify the historical terms first. The separate sales dashboard counts paid orders and unique buyers. Sandbox test-sale rows stay outside the ledger.

For a 1,000 USDT top-up, Flex+ charges $30 (3%) and credits $970. Business charges $35 (3.5%) and credits $965. In both cases the issuer budget including cost is $985 and Surf's calculated share is $15 before network expenses. The journal shows actual card credits from credited funding entries. The calculator and ledger make no issuer or blockchain transfers. The issuer's documented `POST /cards/{card_id}/fund` accepts only the USD card credit as `amount`; the budget including cost is an internal settlement estimate.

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

## Paid Flex+ card issuance

New paid Flex+ orders use the regular card catalog price and one dedicated TRON mainnet USDT address per order. The order stores the authenticated buyer, quoted price, issuer fee cap, receiving account and treasury. Only one order per buyer can remain open at a time. Older purchases and issued cards remain available in the account history.

### Configure the receiving wallet in Strapi

1. In **Finance → Trust Wallet → Импорт адресов USDT**, register the company's existing receiving addresses. TRON is the live checkout network. The other treasury entries are address-book entries. The Base entry identifies bridged USDT, the Arbitrum entry USDT0, and the BNB entry Binance-Peg USDT.
2. In **Продажи карт → Кошелёк приёма · Trust Wallet Core**, enter the registered TRON treasury address, a backup password, and the maximum fee in TRX per collection. The operator can use zero to select external collection. Creation generates an HD wallet in Strapi and downloads the encrypted Wallet Core keystore. The UI lists its initial TRON and Solana addresses and the shared EVM address used for Ethereum, Arbitrum, Base and BNB. The private treasury keys are not required.
3. Read the downloaded file back into **Проверить резервную копию**, enter its password and verify the first receiving address. Keep an offline backup and an independent copy of the password. Strapi keeps the encrypted recovery file. For automatic collection only, it creates a separate signing copy with a random service password protected by Strapi encryption. It does not store the operator’s password. Back up the production database and Strapi encryption configuration. The receiving wallet and treasury have different roles.
4. Set the protected Worker secret `SURF_TRONGRID_KEY` for chain reads. The worker deploy requires the CMS container and frontend. The receiving wallet is shared by the storefront. Each purchase gets a unique BIP44 external child on TRON. The extended public key and treasury address stay server-side.
5. The offline alternative uses `node scripts/tron-receiving-account.cjs create /offline/receiving.json` and `verify` on the encrypted backup. Set `SURF_TRON_ACCOUNT_XPUB` and `SURF_TRON_TREASURY_ADDRESS` for an externally managed receiving account. For server-side collection of account zero, configure `SURF_TRON_RECEIVING_KEYSTORE` (base64 of this keystore), `SURF_TRON_KEYSTORE_PASSWORD`, and `SURF_TRON_FEE_LIMIT_SUN`. All secret inputs belong in protected configuration.

### Confirm payment and issue the card

1. Tatum supplies the finalized mainnet receipts. Strapi verifies a successful transfer of the exact official USDT amount to the order address within the payment window. The order stores the transaction hash and transfer index, then requires a clear AML result bound to that exact receipt.
2. Automatic collection sends the verified amount to the saved treasury after AML clears. The job saves the transaction hash before broadcasting and retries with the same signed bytes. For external collection, Strapi verifies the finalized transfer from the exact order address to the saved treasury before moving on.
3. PostgreSQL gives each transfer event one owner across deposits, treasury transfers and refunds. The issuer job acquires a reservation, checks the account balance and fee cap, and creates the `mastercard_online` card against the Surf issuer balance. The saved order reference is also the IZIPAY idempotency key.
4. A timeout triggers a lookup by order reference and cardholder. The job can retry within a bounded window using the same key. An unresolved order moves to review with read-only reconciliation. Signed `card.issued` and `card.failed` webhooks wake reconciliation. Strapi verifies the final state through IZIPAY before showing the card as active.

The paid flow is off by default. For a single Business invitation the [pinned Live pair](business-pilot.md#select-the-issuer-credentials) can replace the dedicated credentials only. The default configuration requires `SURF_PAID_IZIPAY_ENABLED`, the dedicated live issue credentials `IZIPAY_FLEX_ISSUE_KEY` and `IZIPAY_FLEX_ISSUE_SIGNING_SECRET`, the webhook secret `IZIPAY_FLEX_WEBHOOK_SECRET`, `TATUM_API_KEY` and valid AML credentials. The per-card cap `SURF_IZIPAY_MAX_ISSUE_CENTS` and daily budget `SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS` are integer USD cents. The Worker accepts callbacks at `/dashboard/issuer-webhooks/izipay` on the customer hostname.

Late, partial, excessive and multiple payments appear in the Strapi review queue. Orders with a confirmed issuer failure remain visible as refundable until a finance administrator records a verified treasury refund. The recorded refund must be a finalized USDT transfer to the original payer for the exact order amount. The admin action records evidence for a transfer performed separately.

References for [TRON finality](https://developers.tron.network/docs/confirmation-semantics) and the [IZIPAY Business API](https://izipay.me/api-docs/).

### Customer ledger and first production run

| Layer | Source | What finance can reconcile |
| --- | --- | --- |
| Receiving and treasury | Confirmed TRON transfer identities already verified by the payment service | USDT on the receiving address, USDT collected in treasury, and recorded on-chain refunds |
| Customer obligation | `surf_customer_ledger.order_funds` and `movements` on the CMS Neon database | The exact USDT earmarked for the owner's card order until issuance or confirmed refund, plus issuance revenue and the observed USD issuer fee |
| Issuer | Customer-bound IZIPAY card lookup and issuer account statement | The available USD on each issued card, a pending top-up if any, and the time IZIPAY last confirmed the balance |

An exact TRON payment first creates a held customer liability. The treasury posting moves the custody asset and preserves that liability. A verified issue consumes the order payment and records the actual fee separately in USD. A confirmed issuance refund consumes the liability and debits treasury. For a live top-up, the journal closes the USDT obligation against the top-up settlement account and books the verified card credit and provider fee in USD against issuer float. The order and its postings commit in the same PostgreSQL transaction. `issuer_float` in the journal reflects the booked movements for this release. The issuer statement supplies the account opening and closing balances. Existing paid, gifted and simulated cards are never used as evidence for opening journal postings.

The authenticated Card Balance route looks up the card using its stored owner, issuer reference and suffix. It accepts a fresh IZIPAY `live` or `live_cached` reading, stores the reduced projection, and labels older observations. An absent observation remains unavailable. Card details go through the existing separate OTP flow. The issuer's balance is authoritative after purchases, holds and fees. Some issuer fees appear only in the balance and cannot be inferred by summing transaction amounts. See [IZIPAY Get card details and bank fees](https://izipay.me/api-docs/).

**Apply in this order**

1. Identify the database behind the production CMS `DATABASE_URL` and retain a Neon restore point. Apply `database/finance/001-customer-ledger.sql` and `database/finance/002-izipay-card-topup.sql` in order on an isolated PostgreSQL branch for the candidate release. A database with migration 001 already applied only needs 002. Use an owner distinct from the CMS runtime role. Grant the runtime role `USAGE` on the schema, `SELECT, INSERT` on `movements`, `SELECT` on `order_funds` and `SELECT, INSERT, UPDATE` on `card_balances`. Keep administrator and customer identity credentials in their respective services.
2. Before any customer can open a live invoice, verify the migration in the target database, the read-only IZIPAY terms for the actual Flex+ BIN, [Scorechain access and policy](scorechain-live.md), the Tatum reader and the receiving-address sweep. Confirm that the dedicated issuer account has USD liquidity for issuing and funding. `SURF_CUSTOMER_LEDGER_ENABLED=true` verifies the schema at CMS boot. The paid order also requires the dedicated issuance configuration above and the same exact email in `SURF_PAID_PILOT_EMAIL` on CMS and on the customer identity API. The identity API must be deployed separately. An invited address still has to verify its email code before an account is created.
3. Enable `SURF_PAID_IZIPAY_TOPUP_ENABLED` for the invited account only after confirming the dedicated issuer credentials also allow balance-funded top-ups. Set `SURF_IZIPAY_MAX_TOPUP_CENTS` and `SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS` in integer USD cents. The pilot uses TRON USDT intake and the IZIPAY TRC-20 prefunded balance. Quote the existing customer tariff against the live BIN commission and network fee and establish the exact expected credit before creating an invoice. When the issuer terms or available liquidity change, leave the customer's payment earmarked while finance reviews the order.

4. Release CMS and the candidate dashboard through their respective Cloudflare pipelines. Confirm the live registration gate before sharing the registration link. Capture the deposit and treasury receipt identities, one issued card reference, the verified funding receipt and the merchant authorization/settlement. Compare the Neon card observation before and after the purchase with IZIPAY. When the invited run ends, remove the CMS checkout email and keep general signup disabled on the identity API. Continue reconciling outstanding money. Retain the journal during an application rollback.

**Live top-up reconciliation.** The worker claims a single submission slot after confirming both TRON transfers and the held amount in the journal. Status polling only reads `GET /topups/{id}`. If the POST times out or the process loses its response, the order requires the verified receipt ID from IZIPAY. In Live Sales, an assigned finance administrator can link that receipt after obtaining it from IZIPAY. The service checks the card, payer funding type, issuer amount, creation window and actual credit. A discrepancy remains held for finance review. Never submit another load for an uncertain order. IZIPAY documents a ten-minute replay window for top-up POSTs. See [IZIPAY top-ups and idempotency](https://izipay.me/api-docs/).

Subscribe the existing paid Flex+ webhook to `card.transaction` as well as `card.issued` and `card.failed`. A signed card event marks older snapshots for refresh. The next card balance read uses the authenticated issuer response. The visible dashboard also refreshes on focus and periodically, including if a webhook is delayed. Only the issuer balance includes all card holds and bank fees.
