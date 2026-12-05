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

USD ledger fields ending in Cents are integer minor units. The optional network fee is part of the gross deposit valuation, before conversion. A missing USD valuation remains unknown. Reconciliation compares gross, fee, net and credited amounts across the links, and flags overfunding, inconsistent conversion arithmetic and failed operations. Card spending does not reduce the amount previously credited. Monetary states in Content Manager use the field entryStatus; existing payment and address database records retain their original status column.

The rotation switch saves the pool preference. On-chain listening, address assignment, execution of FX, card issuance and funding require a separately configured processor. This module records their results. Its report and rotation routes require a Strapi super administrator.

## Running the synthetic scenario

From the repository root run `npm ci`, then `npm run finance:demo`. The script compiles the backend, creates the fixture in the local SQLite file `.tmp/finance-demo.db`, and verifies its relationships. Run it again to check idempotency. Each fixture order, address, event, deposit and its dependent records are written within a transaction. No provider credentials are needed. To inspect that local database in Content Manager, set `DATABASE_CLIENT=sqlite` and `DATABASE_FILENAME=.tmp/finance-demo.db` in a local Strapi environment.
