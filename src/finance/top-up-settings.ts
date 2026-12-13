import { purchaseCents } from './product-price';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { isTopUp, tariffs, type PaymentPurpose } from './top-up';

function basisPoints(percent: unknown, floor: number) {
  const value = String(percent);
  if (!/^\d{1,2}(?:\.\d{1,2})?$/.test(value))
    throw new errors.ValidationError('Введите комиссию в процентах с точностью до 0,01%.');
  const [whole, fraction = ''] = value.split('.');
  const rate = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (rate < floor) throw new errors.ValidationError('Комиссия Top up ниже себестоимости продукта.');
  return rate;
}

export function registerTopUpTariffs(strapi: Core.Strapi) {
  const catalog = 'api::card-product.card-product';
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
      if (tariff)
        basisPoints(product.topUpFeePercent === undefined ? 3 : product.topUpFeePercent, tariff.costBps);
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
          data.topUpFeeBps = basisPoints(product.topUpFeePercent ?? 3, tariff.costBps);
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
        retailBps: basisPoints(product?.topUpFeePercent ?? 3, tariff.costBps),
        costBps: tariff.costBps,
      },
    ];
  });
}
