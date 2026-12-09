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
