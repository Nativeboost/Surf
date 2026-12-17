import { purchaseCents } from './product-price';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { DEFAULT_TOP_UP_PERCENT, isTopUp, tariffs, type PaymentPurpose } from './top-up';

function basisPoints(percent: unknown, floor: number) {
  const value = String(percent);
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(value))
    throw new errors.ValidationError('Введите комиссию в процентах с точностью до 0,01%.');
  const [whole, fraction = ''] = value.split('.');
  const rate = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (rate < floor) throw new errors.ValidationError('Комиссия Top up ниже себестоимости продукта.');
  return rate;
}

const physicalFee = 3.5;
const catalog = 'api::card-product.card-product';

// Reprice the three existing products once. Later catalog edits survive restarts.
// Settled card loads and classified crypto receipts keep their original fee.
export async function upgradeVirtualTopUpFees(strapi: Core.Strapi) {
  const settings = strapi.store({ type: 'core', name: 'surf-receiving' });
  const key = 'catalog-top-up-400-350-v1';
  await strapi.db.transaction(async ({ trx }) => {
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(18354613, hashtext(?))', [key]);
    if (await settings.get({ key })) return;
    await strapi.db.query(catalog).updateMany({
      where: { $or: Object.values(tariffs).map(({ slug, product }) => ({ slug, issuanceType: product })) },
      data: { topUpFeePercent: DEFAULT_TOP_UP_PERCENT },
    });
    await strapi.db.query(catalog).updateMany({
      where: { slug: 'physical-crypto-card', issuanceType: 'physical' },
      data: { topUpFeePercent: physicalFee },
    });
    await settings.set({ key, value: true });
  });
}

export function registerTopUpTariffs(strapi: Core.Strapi) {
  strapi.documents.use(async (ctx, next) => {
    if (ctx.action !== 'create' && ctx.action !== 'update') return next();
    if (ctx.uid === catalog) {
      const data = ctx.params.data as { issuanceType?: string; topUpFeePercent?: unknown };
      const old =
        ctx.action === 'update'
          ? await strapi.db.query(catalog).findOne({ where: { documentId: ctx.params.documentId } })
          : null;
      const product = { ...old, ...data };
      if (data && Object.hasOwn(data, 'priceUsd')) purchaseCents(product.priceUsd);
      if (data && Object.hasOwn(data, 'pilotPriceUsd') && product.pilotPriceUsd != null) purchaseCents(product.pilotPriceUsd);
      const tariff = Object.values(tariffs).find((t) => t.product === product.issuanceType);
      if (ctx.action === 'create' && data.topUpFeePercent == null)
        data.topUpFeePercent = tariff ? DEFAULT_TOP_UP_PERCENT : product.issuanceType === 'physical' ? physicalFee : 3;
      if (tariff) {
        const fee = data.topUpFeePercent === undefined ? old?.topUpFeePercent ?? DEFAULT_TOP_UP_PERCENT : data.topUpFeePercent;
        basisPoints(fee, tariff.costBps);
      }
      return next();
    }
    if (ctx.uid !== 'api::crypto-payment.crypto-payment') return next();
    const data = ctx.params.data as {
      paymentPurpose?: PaymentPurpose | null;
      topUpFeeBps?: number;
      asset?: string;
    };
    // A request may not supply its own frozen tariff, including through Content Manager.
    delete data.topUpFeeBps;
    return strapi.db.transaction(async ({ trx }) => {
      const documentId = ctx.action === 'update' ? ctx.params.documentId : null;
      if (documentId && strapi.db.dialect.client === 'postgres')
        await trx.raw('SELECT pg_advisory_xact_lock(18354613, hashtext(?))', [documentId]);
      const old = documentId
        ? await strapi.db.query('api::crypto-payment.crypto-payment').findOne({ where: { documentId } })
        : null;
      if (
        old?.paymentPurpose &&
        data.paymentPurpose !== undefined &&
        data.paymentPurpose !== old.paymentPurpose
      )
        throw new errors.ValidationError('Назначение уже классифицированного поступления зафиксировано.');
      const purpose = data.paymentPurpose ?? old?.paymentPurpose;
      if (isTopUp(purpose)) {
        if ((data.asset ?? old?.asset) !== 'USDT')
          throw new errors.ValidationError('Для Top up выберите USDT.');
        if (!old?.paymentPurpose) {
          const tariff = tariffs[purpose];
          const product = await strapi.db.query(catalog).findOne({
            where: { slug: tariff.slug, issuanceType: tariff.product },
          });
          if (!product) throw new errors.ValidationError('Продукт для Top up отсутствует в каталоге.');
          data.topUpFeeBps = basisPoints(product.topUpFeePercent ?? DEFAULT_TOP_UP_PERCENT, tariff.costBps);
        }
      }
      return next();
    });
  });
}

export async function listTopUpTariffs(strapi: Core.Strapi, demo: boolean) {
  const products = demo
    ? []
    : await strapi.db.query('api::card-product.card-product').findMany({
        where: { slug: { $in: Object.values(tariffs).map((t) => t.slug) } },
        select: ['documentId', 'slug', 'issuanceType', 'topUpFeePercent'],
      });
  return Object.entries(tariffs).flatMap(([purpose, tariff]) => {
    const product = products.find((p) => p.slug === tariff.slug && p.issuanceType === tariff.product);
    if (!product && !demo) return [];
    return [
      {
        purpose,
        documentId: product?.documentId,
        retailBps: basisPoints(product?.topUpFeePercent ?? DEFAULT_TOP_UP_PERCENT, tariff.costBps),
        costBps: tariff.costBps,
      },
    ];
  });
}
