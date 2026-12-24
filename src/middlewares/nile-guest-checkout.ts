import { createHmac } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { CardholderEmailRequired, normalizeCardholderEmail, openTestSale } from '../finance/sales';

// Anonymous test checkout. Its only external entry point is the rate-limited
// /dashboard/cards/pay-test/new Worker route. Never accept amounts or destinations.
const middleware: Core.MiddlewareFactory = (_config, { strapi }) => async (ctx, next) => {
  if (ctx.path !== '/surf-nile-guest-invoice') return next();
  ctx.set('Cache-Control', 'private, no-store');
  if (process.env.SURF_PROVIDER_MODE !== 'sandbox') { ctx.status = 404; return; }
  if (ctx.method !== 'POST') { ctx.status = 405; return; }
  const { slug, quantity, nonce, cardholderEmail } = ctx.request.body ?? {};
  if (!['virtual-card', 'apple-google-pay'].includes(slug) || !Number.isInteger(quantity) ||
      quantity < 1 || quantity > 100 || typeof nonce !== 'string' || !/^[a-f0-9]{64}$/.test(nonce)) {
    ctx.status = 400;
    ctx.body = { code: 'invalid' };
    return;
  }
  const [key] = strapi.config.get<string[]>('server.app.keys');
  const id = createHmac('sha256', key).update('surf-guest-reference-v1:' + nonce).digest();
  id[6] = (id[6] & 15) | 64;
  id[8] = (id[8] & 63) | 128;
  const hex = id.toString('hex');
  const reference = [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20,32)].join('-');
  if (cardholderEmail !== undefined && !normalizeCardholderEmail(cardholderEmail)) {
    ctx.status = 422;
    ctx.body = {code: 'invalid_email'};
    return;
  }
  try {
    const sale = await openTestSale(strapi, {
      reference, slug, quantity, network: 'TRON', customerRef: 'nile-guest-' + hex.slice(32,48), cardholderEmail,
    }, 'tron_nile', true, true);
    ctx.body = { checkoutUrl: sale.checkoutUrl };
  } catch (error) {
    if (error instanceof CardholderEmailRequired) {
      ctx.status = 422;
      ctx.body = {code: 'email_required'};
    } else if (error instanceof errors.ValidationError) {
      ctx.status = 400;
      ctx.body = {code: 'invalid_order'};
    } else throw error;
  }
};
export default middleware;
