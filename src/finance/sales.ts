import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

const productId = 'api::card-product.card-product';
const saleId = 'api::card-sale.card-sale';
const orderId = 'api::card-order.card-order';
const walletId = 'api::treasury-wallet.treasury-wallet';
export const salesNetworks = ['ETHEREUM', 'BNB', 'ARBITRUM', 'SOLANA', 'TRON'] as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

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
    .countDistinct({ buyers: 'sale.customer_ref' })
    .count({ purchases: 'sale.id' })
    .groupBy(productColumn);
  if (uid === saleId) query.whereNotNull('sale.paid_at');
  else
    query.where('sale.payment_status', 'confirmed').where(function () {
      this.whereNot('sale.product_status', 'sandbox_active').orWhereNull('sale.product_status');
    });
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

function present(sale: Record<string, unknown>) {
  return {
    reference: sale.reference,
    customerRef: sale.customerRef,
    productName: sale.productName,
    totalCents: sale.totalCents,
    quantity: sale.quantity,
    network: sale.network,
    testDestination: sale.testDestination,
    paidAt: sale.paidAt,
    createdAt: sale.createdAt,
    paymentStatus: sale.paidAt ? 'paid' : 'unpaid',
    badge: sale.paidAt ? 'Active' : 'Awaiting payment',
  };
}
export async function salesOverview(strapi: Core.Strapi, page = 1) {
  const [products, live, test, recent, count, pools] = await Promise.all([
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
  ]);
  return {
    products: products.map((p) => ({
      slug: p.slug,
      name: p.name,
      priceUsd: p.priceUsd,
      availability: p.availability,
      live: live.get(p.id) ?? { buyers: 0, purchases: 0 },
      test: test.get(p.id) ?? { buyers: 0, purchases: 0 },
    })),
    networks: salesNetworks.filter((n) => pools.some((p) => p.network === n && p.publicAddress)),
    sales: recent.map(present),
    total: count,
    page,
  };
}
export async function openTestSale(strapi: Core.Strapi, input: Record<string, unknown> = {}) {
  const { reference, customerRef, slug, network, quantity } = input;
  if (
    typeof reference !== 'string' ||
    !uuid.test(reference) ||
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
        prior.customerRef !== customerRef ||
        prior.product?.slug !== slug ||
        prior.network !== network ||
        prior.quantity !== quantity
      )
        throw new errors.ValidationError('Номер запроса уже использован для другого заказа.');
      return present(prior);
    }
    const product = await strapi.db.query(productId).findOne({ where: { slug } });
    if (!product || product.availability !== 'available')
      throw new errors.ValidationError('Этот продукт недоступен для заказа.');
    const treasury = await strapi.db.query(walletId).findOne({
      where: {
        network,
        active: true,
        asset: 'USDT',
        addressSource: 'trust_wallet',
        publicAddress: { $notNull: true },
      },
      orderBy: { poolRef: 'asc' },
    });
    if (!treasury)
      throw new errors.ValidationError('Сохраните адрес казначейства для выбранной сети.');
    const price = String(product.priceUsd);
    if (!/^\d+(?:\.\d{1,2})?$/.test(price))
      throw new errors.ValidationError('Проверьте цену продукта.');
    const [whole, frac = ''] = price.split('.');
    const totalCents = (Number(whole) * 100 + Number(frac.padEnd(2, '0'))) * quantity;
    if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > 2147483647)
      throw new errors.ValidationError('Сумма заказа вне допустимого диапазона.');
    const sale = await strapi.documents(saleId).create({
      data: {
        reference,
        customerRef,
        product: product.documentId,
        productName: product.name,
        quantity,
        totalCents,
        network: network as (typeof salesNetworks)[number],
        treasuryWallet: treasury.documentId,
        testDestination: 'TEST-' + network + '-' + randomUUID(),
      },
    });
    return present(sale);
  });
}
export async function settleTestSale(
  strapi: Core.Strapi,
  reference: string,
  input: Record<string, unknown> = {}
) {
  if (!uuid.test(reference)) throw new errors.ValidationError('Неверный номер заказа.');
  const where = { reference };
  return strapi.db.transaction(async () => {
    const sale = await strapi.db.query(saleId).findOne({ where });
    if (!sale) throw new errors.NotFoundError('Тестовый заказ не найден.');
    if (
      sale.testDestination !== input.testDestination ||
      sale.network !== input.network ||
      sale.totalCents !== input.totalCents ||
      input.asset !== 'USDT'
    )
      throw new errors.ValidationError('Тестовое поступление не совпадает со счётом.');
    await strapi.db.query(saleId).updateMany({
      where: { reference, paidAt: { $null: true } },
      data: { paidAt: new Date().toISOString() },
    });
    return present(await strapi.db.query(saleId).findOne({ where }));
  });
}
