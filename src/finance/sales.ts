import { purchaseCents } from './product-price';
import { ensureManagedNileSource } from './nile-addresses';
import { nilePool, nileToken, reserveNile } from './nile';
import { checkoutLink } from './customer-invoice';
import { createHmac, randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

const productId = 'api::card-product.card-product';
const saleId = 'api::card-sale.card-sale';
const orderId = 'api::card-order.card-order';
const walletId = 'api::treasury-wallet.treasury-wallet';
export const salesNetworks = ['ETHEREUM', 'BNB', 'ARBITRUM', 'SOLANA', 'TRON'] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeCardholderEmail(value: unknown) {
  if (typeof value !== 'string' || value.length > 260 || /[\x00-\x1f\x7f]/.test(value)) return null;
  const email = value.trim();
  const parts = email.split('@');
  if (parts.length !== 2 || email.length > 254) return null;
  const [local, domain] = parts;
  if (!/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/.test(local) ||
      local.startsWith('.') || local.endsWith('.') || local.includes('..') || !domain.includes('.') ||
      !domain.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) return null;
  return local + '@' + domain.toLowerCase();
}

export class CardholderEmailRequired extends errors.ValidationError {
  constructor() { super('Укажите email владельца карты.'); }
}

async function paidCounts(strapi: Core.Strapi, uid: typeof saleId | typeof orderId) {
  const metadata = strapi.db.metadata.get(uid);
  const product = metadata.attributes.product;
  if (
    !('joinTable' in product) ||
    !product.joinTable ||
    !('inverseJoinColumn' in product.joinTable)
  )
    throw new Error('Missing product relation');
  const link = product.joinTable;
  const productColumn = 'link.' + link.inverseJoinColumn.name;
  const query = strapi.db
    .connection({ sale: metadata.tableName })
    .join({ link: link.name }, 'link.' + link.joinColumn.name, 'sale.id')
    .select({ productId: productColumn })
    .select(uid === saleId
      ? strapi.db.connection.raw('count(distinct coalesce(lower(??), ??)) as ??', ['sale.cardholder_email', 'sale.customer_ref', 'buyers'])
      : strapi.db.connection.raw('count(distinct ??) as ??', ['sale.customer_ref', 'buyers']))
    .count({ purchases: 'sale.id' })
    .groupBy(productColumn);
  if (uid === saleId) query.whereNotNull('sale.paid_at');
  else
    query.where('sale.payment_status', 'confirmed').where(function () {
      this.whereNot('sale.product_status', 'sandbox_active').orWhereNull('sale.product_status');
    });
  // Count legacy card orders and unique-address payments in one per-product aggregate.
  if (uid === orderId) {
    const db = strapi.db.connection;
    const legacy = query.clone().clearSelect().clearGroup().select({product:productColumn, buyer:'sale.customer_ref'});
    const incoming = db({d:strapi.db.metadata.get('api::live-deposit.live-deposit').tableName})
      .join({p:strapi.db.metadata.get(productId).tableName},'p.slug','d.product_slug')
      .where(function(){ this.whereNull('d.aml_status').orWhere('d.aml_status','clear'); })
      .whereNotNull('d.tx_id').where(function(){
        this.where({ 'd.payment_state':'confirmed' }).whereNotNull('d.treasury_tx_id').whereNotNull('d.paid_at')
          .orWhere(function(){
            this.where('d.payment_state','received').whereNotNull('d.received_at').whereNull('d.treasury_tx_id')
              .whereIn('d.sweep_state',['waiting','waiting_gas','broadcast']);
          });
      }).select({product:'p.id',buyer:'d.customer_ref'});
    const totals = await db.from(db.unionAll([legacy,incoming]).as('paid')).select('product')
      .groupBy('product').countDistinct({buyers:'buyer'}).count({purchases:'*'});
    return new Map<number,{buyers:number;purchases:number}>(totals.map(r=>[Number(r.product),{buyers:Number(r.buyers),purchases:Number(r.purchases)}]));
  }
  const rows = (await query) as {
    productId: number;
    buyers: number | string;
    purchases: number | string;
  }[];
  return new Map(
    rows.map((row) => [
      Number(row.productId),
      { buyers: Number(row.buyers), purchases: Number(row.purchases) },
    ])
  );
}

function present(strapi: Core.Strapi, sale: Record<string, unknown>) {
  return {
    reference: sale.reference,
    checkoutUrl: checkoutLink(strapi, String(sale.reference), sale.checkoutMode === 'tron_nile'),
    customerRef: sale.customerRef,
    accountSubject: sale.accountSubject ?? null,
    sweepState:sale.sweepState, sweepTxId:sale.sweepTxId, gasTxId:sale.gasTxId,
    sweepAddress:sale.sweepAddress, sweepReason:sale.sweepReason,
    cardholderEmail: sale.cardholderEmail ?? null,
    productName: sale.productName,
    totalCents: sale.totalCents,
    quantity: sale.quantity,
    network: sale.network,
    checkoutMode: sale.checkoutMode ?? 'simulation',
    scanFinished: sale.scanFinished,
    lastScanAt: sale.lastScanAt,
    testDestination: sale.testDestination,
    paidAt: sale.paidAt,
    expiresAt: sale.expiresAt,
    receiptRef: sale.receiptRef,
    createdAt: sale.createdAt,
    paymentStatus: sale.paidAt ? 'paid' : 'unpaid',
    badge: sale.paidAt ? 'Active' : 'Awaiting payment',
  };
}
export async function salesOverview(strapi: Core.Strapi, page = 1) {
  const [products, live, test, recent, count, pools, nile, issuance, funding] = await Promise.all([
    strapi.db.query(productId).findMany({ orderBy: { sortOrder: 'asc' } }),
    paidCounts(strapi, orderId),
    paidCounts(strapi, saleId),
    strapi.db
      .query(saleId)
      .findMany({ orderBy: { id: 'desc' }, limit: 20, offset: (page - 1) * 20 }),
    strapi.db.query(saleId).count({}),
    strapi.db.query(walletId).findMany({
      where: { active: true, asset: 'USDT', addressSource: 'trust_wallet' },
      select: ['network', 'publicAddress'],
    }),
    nilePool(strapi),
    strapi.db.connection(strapi.db.metadata.get(saleId).tableName).whereNotNull('paid_at').sum({ revenue: 'total_cents' }).first(),
    strapi.db.connection(strapi.db.metadata.get('api::card-top-up.card-top-up').tableName)
      .sum({ gross: 'gross_cents', credited: 'credited_cents', surf: 'surf_revenue_cents', issuer: 'issuer_cents' }).first(),
  ]);
  return {
    nile,
    simulatedTotals: { issuance: Number(issuance?.revenue ?? 0), gross: Number(funding?.gross ?? 0),
      credited: Number(funding?.credited ?? 0), surf: Number(funding?.surf ?? 0), issuer: Number(funding?.issuer ?? 0) },
    products: products.map((p) => ({
      slug: p.slug,
      name: p.name,
      priceUsd: p.priceUsd,
      availability: p.availability,
      live: live.get(p.id) ?? { buyers: 0, purchases: 0 },
      test: test.get(p.id) ?? { buyers: 0, purchases: 0 },
    })),
    networks: salesNetworks.filter((n) => pools.some((p) => p.network === n && p.publicAddress)),
    sales: recent.map(sale => present(strapi, sale)),
    total: count,
    page,
  };
}
export async function openTestSale(strapi: Core.Strapi, input: Record<string, unknown> = {}, checkoutMode: 'simulation' | 'tron_nile' = 'simulation', automaticWallet = false, requireEmail = false, accountSubject?: string) {
  const nile = checkoutMode === 'tron_nile';
  const { reference, slug, network, quantity } = input;
  const email = normalizeCardholderEmail(input.cardholderEmail);
  if (input.cardholderEmail !== undefined && !email)
    throw new errors.ValidationError('Проверьте email владельца карты.');
  const customerRef = input.customerRef ?? (email && 'holder-' + createHmac('sha256', strapi.config.get<string[]>('server.app.keys')[0])
    .update('surf-cardholder:' + email.toLowerCase()).digest('hex').slice(0,32));
  if (
    typeof reference !== 'string' ||
    !uuid.test(reference) ||
    (nile && network !== 'TRON') ||
    typeof customerRef !== 'string' ||
    !/^[A-Za-z0-9_-]{1,64}$/.test(customerRef) ||
    typeof slug !== 'string' ||
    slug.length > 100 ||
    !salesNetworks.some((n) => n === network) ||
    typeof quantity !== 'number' ||
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    quantity > 100
  )
    throw new errors.ValidationError(
      'Проверьте продукт, количество, сеть и идентификатор покупателя.'
    );
  return strapi.db.transaction(async ({ trx }) => {
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082342, hashtext(?))', [reference]);
    const prior = await strapi.db
      .query(saleId)
      .findOne({ where: { reference }, populate: { product: { select: ['slug'] } } });
    if (prior) {
      if (
        (prior.checkoutMode ?? 'simulation') !== checkoutMode ||
        (prior.accountSubject ?? null) !== (accountSubject ?? null) ||
        prior.customerRef !== customerRef ||
        (email && prior.cardholderEmail !== email) ||
        prior.product?.slug !== slug ||
        prior.network !== network ||
        prior.quantity !== quantity
      )
        throw new errors.ValidationError('Номер запроса уже использован для другого заказа.');
      return present(strapi, prior);
    }
    if (requireEmail && !email) throw new CardholderEmailRequired();
    const product = await strapi.db.query(productId).findOne({ where: { slug } });
    if (!product || product.availability !== 'available')
      throw new errors.ValidationError('Этот продукт недоступен для заказа.');
    const treasury = nile || accountSubject ? null : await strapi.db.query(walletId).findOne({
      where: {
        network,
        active: true,
        asset: 'USDT',
        addressSource: 'trust_wallet',
        publicAddress: { $notNull: true },
      },
      orderBy: { poolRef: 'asc' },
    });
    if (!nile && !accountSubject && !treasury)
      throw new errors.ValidationError('Сохраните адрес казначейства для выбранной сети.');
    const totalCents = purchaseCents(product.priceUsd, quantity);
    if (nile && strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 1)');
    if (nile && automaticWallet) await ensureManagedNileSource(strapi, nileToken);
    const destination = nile
      ? {...await reserveNile(strapi, reference, totalCents, automaticWallet), lastScanAt: new Date().toISOString()}
      : {testDestination: 'TEST-' + network + '-' + randomUUID()};
    const sale = await strapi.documents(saleId).create({
      data: {
        reference,
        customerRef,
        ...(accountSubject ? {accountSubject} : {}),
        ...(email ? {cardholderEmail: email} : {}),
        product: product.documentId,
        productName: product.name,
        quantity,
        totalCents,
        network: network as (typeof salesNetworks)[number],
        checkoutMode,
        ...(treasury ? {treasuryWallet: treasury.documentId} : {}),
        expiresAt: new Date(Date.now() + 19 * 3600_000).toISOString(),
        ...destination,
      },
    });
    return present(strapi, sale);
  });
}
export async function getTestSale(strapi: Core.Strapi, reference: string) {
  if (!uuid.test(reference)) throw new errors.ValidationError('Неверный номер заказа.');
  const sale = await strapi.db.query(saleId).findOne({ where: { reference } });
  if (!sale) throw new errors.NotFoundError('Тестовый заказ не найден.');
  return present(strapi, sale);
}

export async function attachCardholderEmail(strapi: Core.Strapi, reference: string, value: unknown) {
  const email = normalizeCardholderEmail(value);
  if (!uuid.test(reference) || !email) throw new errors.ValidationError('Проверьте заказ и email владельца.');
  const store = strapi.db.query(saleId);
  await store.updateMany({ where: { reference, cardholderEmail: { $null: true } }, data: { cardholderEmail: email } });
  const sale = await getTestSale(strapi, reference);
  if (sale.cardholderEmail !== email) throw new errors.ValidationError('В этом заказе уже указан другой email.');
  return sale;
}

// Both admin workflows use one matcher. Only the address from the simulated receipt selects an invoice.
export async function matchTestReceipt(
  strapi: Core.Strapi, input: Record<string, unknown>, expectedReference?: string
) {
  const { receiptRef, testDestination, network, asset, totalCents } = input;
  if (typeof receiptRef !== 'string' || !receiptRef.startsWith('SIM-') || !uuid.test(receiptRef.slice(4)) ||
      typeof testDestination !== 'string' || !/^TEST-[A-Z]+-[a-f0-9-]{36}$/.test(testDestination) ||
      asset !== 'USDT' || !salesNetworks.some(n => n === network) ||
      typeof totalCents !== 'number' || !Number.isSafeInteger(totalCents) || totalCents < 1)
    throw new errors.ValidationError('Проверьте номер события, USDT, сеть, адрес и сумму.');
  return strapi.db.transaction(async ({ trx }) => {
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082343, hashtext(?))', [receiptRef]);
    const store = strapi.db.query(saleId);
    const sale = await store.findOne({ where: { testDestination } });
    if (!sale || sale.checkoutMode === 'tron_nile' || (expectedReference && sale.reference !== expectedReference) ||
        sale.network !== network || sale.totalCents !== totalCents)
      throw new errors.ValidationError('Тестовое поступление не совпадает со счётом.');
    const prior = await store.findOne({ where: { receiptRef }, select: ['reference'] });
    if (prior && prior.reference !== sale.reference)
      throw new errors.ValidationError('Это событие уже учтено по другому счёту.');
    const now = new Date().toISOString();
    // The conditional update arbitrates simultaneous receipts for one invoice and enforces expiry.
    await store.updateMany({
      where: { reference: sale.reference, paidAt: { $null: true },
        $or: [{ expiresAt: { $null: true } }, { expiresAt: { $gt: now } }] },
      data: { paidAt: now, receiptRef,
        ...(/^surf-account-[1-9]\d*$/.test(sale.accountSubject ?? '') ? {activationNotifyAt: now} : {}),
        sweepState:'simulated', sweepAddress:'TEST-TREASURY-'+network,
        sweepTxId:'SIM-SWEEP-'+sale.reference },
    });
    const saved = await store.findOne({ where: { reference: sale.reference } });
    if (!saved.paidAt) throw new errors.ValidationError('Срок действия счёта истёк.');
    if (saved.receiptRef && saved.receiptRef !== receiptRef)
      throw new errors.ValidationError('Этот счёт уже оплачен другим событием.');
    return present(strapi, saved);
  });
}

export async function settleTestSale(strapi: Core.Strapi, reference: string, input: Record<string, unknown> = {}) {
  if (!uuid.test(reference)) throw new errors.ValidationError('Неверный номер заказа.');
  return matchTestReceipt(strapi, { ...input, receiptRef: 'SIM-' + reference }, reference);
}
