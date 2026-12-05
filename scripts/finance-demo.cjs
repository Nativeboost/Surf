// Local fixture database only. This command never starts an HTTP listener.
const { compileStrapi, createStrapi } = require('@strapi/strapi');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');

Object.assign(process.env, {
  DATABASE_CLIENT: 'sqlite',
  DATABASE_FILENAME: '.tmp/finance-top-up-demo.db',
  DATABASE_URL: '',
  SURF_ENVIRONMENT: 'staging',
  SURF_SEED_PRODUCTS: 'true',
  SURF_PROVIDER_MODE: 'demo',
  STRAPI_TELEMETRY_DISABLED: 'true',
  APP_KEYS: 'fixture-a,fixture-b',
  ADMIN_JWT_SECRET: 'fixture-admin',
  API_TOKEN_SALT: 'fixture-api',
  TRANSFER_TOKEN_SALT: 'fixture-transfer',
  JWT_SECRET: 'fixture-user',
  ENCRYPTION_KEY: 'fixture-encryption',
});
async function run() {
  const app = createStrapi(await compileStrapi());
  try {
    await app.load();
    const { fixture } = require('../dist/src/finance/fixture');
    const { report, parseQuery } = require('../dist/src/finance/report');
    const { pools, deposits } = fixture();
    const docs = (name) => app.documents('api::' + name + '.' + name);
    const create = (name, data) => docs(name).create({ data });
    await app.db.transaction(async () => {
      const ids = new Map();
      for (const pool of pools) {
        const { documentId, ...data } = pool;
        const found = await docs('treasury-wallet').findFirst({ filters: { poolRef: pool.poolRef } });
        ids.set(pool.poolRef, (found ?? (await create('treasury-wallet', data))).documentId);
      }
      for (const d of deposits) {
        const { orderRef } = d.order;
        if (await docs('card-order').findFirst({ filters: { orderRef } })) continue;
        const order = await create('card-order', {
          orderRef,
          customerRef: 'DEMO-CUSTOMER',
          priceUsd: d.amount,
          asset: d.asset,
          network: d.network,
          paymentStatus: d.entryStatus === 'confirmed' ? 'confirmed' : 'pending',
        });
        const address = await create('payment-address', {
          order: order.documentId,
          network: d.network,
          address: d.toAddress,
          treasuryWallet: ids.get(d.paymentAddress.treasuryWallet.poolRef),
          entryStatus: 'received',
        });
        const deposit = await create('crypto-payment', {
          order: order.documentId,
          paymentAddress: address.documentId,
          network: d.network,
          asset: d.asset,
          txHash: d.txHash,
          paymentPurpose: d.paymentPurpose,
          toAddress: d.toAddress,
          amount: d.amount,
          entryStatus: d.entryStatus,
          detectedAt: d.createdAt,
          valueUsdCents: d.valueUsdCents,
        });
        await create('webhook-event', {
          provider: 'sandbox',
          providerEventId: d.txHash,
          eventType: 'fixture.deposit',
          txHash: d.txHash,
          network: d.network,
          payloadHash: createHash('sha256').update(d.txHash).digest('hex'),
          receivedAt: d.createdAt,
          processingStatus: 'processed',
          signatureVerified: false,
        });
        for (const { fundings, ...conversion } of d.conversions) {
          const c = await create('conversion', { ...conversion, deposit: deposit.documentId });
          for (const { transactions, ...funding } of fundings) {
            const f = await create('card-funding', { ...funding, conversion: c.documentId });
            for (const t of transactions)
              await create('card-transaction', { ...t, funding: f.documentId });
          }
        }
      }
    });
    const result = await report(app, parseQuery({ days: '90', section: 'reconciliation' }));
    // Validate relationships separately from the report period so this fixture remains rerunnable over time.
    assert.equal(
      await docs('card-order').count({ filters: { orderRef: { $startsWith: 'DEMO-ORDER-' } } }),
      5
    );
    assert.equal(await docs('card-transaction').count({ filters: { reference: 'DEMO-PURCHASE-1' } }), 1);
    console.log('Local finance demo verified. Deposits in last 90 days:', result.matches);
    console.log('Reconciliation:', result.rows.map((row) => row[0] + ' ' + row.at(-1)).join(', '));
  } finally {
    await app.destroy();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
