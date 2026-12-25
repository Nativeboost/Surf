import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';

export function purchaseCents(value: unknown, quantity = 1) {
  const price = String(value);
  if (!/^\d+(?:\.\d{1,2})?$/.test(price))
    throw new errors.ValidationError('Проверьте цену продукта.');
  const [whole, frac = ''] = price.split('.');
  const totalCents = (Number(whole) * 100 + Number(frac.padEnd(2, '0'))) * quantity;
  if (!Number.isSafeInteger(totalCents) || totalCents < 1 || totalCents > 2147483647)
    throw new errors.ValidationError('Сумма заказа вне допустимого диапазона.');
  return totalCents;
}

export const flexRetailPrice = '49.90';

// Update the previous catalog default once. Never rewrite pilot prices, invoices or later admin edits.
export async function upgradeFlexRetailPrice(strapi: Core.Strapi) {
  const settings = strapi.store({ type: 'core', name: 'surf-receiving' });
  const key = 'catalog-flex-retail-4990-v1';
  await strapi.db.transaction(async ({ trx }) => {
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(18354613, hashtext(?))', [key]);
    if (await settings.get({ key })) return;
    await strapi.db.query('api::card-product.card-product').updateMany({
      where: { slug: 'virtual-card', issuanceType: 'virtual', priceUsd: 49 },
      data: { priceUsd: flexRetailPrice },
    });
    await settings.set({ key, value: true });
  });
}
