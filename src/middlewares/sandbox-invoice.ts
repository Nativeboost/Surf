import { createHmac, timingSafeEqual } from 'node:crypto';
import { hasAutoSource } from '../finance/nile-addresses';
import { openTestSale } from '../finance/sales';
import { scanNile } from '../finance/nile';
import type { Core } from '@strapi/strapi';
import { customerInvoice } from '../finance/customer-invoice';

const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    if (ctx.path === '/internal-nile-guest') {
      const secret = process.env.ADMIN_JWT_SECRET;
      const order = ctx.get('X-Surf-Nile-Order');
      const mac = ctx.get('X-Surf-Nile-Mac');
      const match = /^(virtual-card|apple-google-pay)\|([1-9][0-9]?|100)\|([0-9a-f]{64})$/.exec(order);
      if (ctx.method !== 'POST' || !secret || !match || !/^[0-9a-f]{64}$/.test(mac) ||
          !timingSafeEqual(Buffer.from(mac,'hex'),createHmac('sha256',secret).update('surf-nile-guest-v1:'+order).digest())) {
        ctx.status=404; return;
      }
      ctx.set('Cache-Control','private, no-store');
      if (!(await hasAutoSource(strapi))) { ctx.status=503; ctx.body={code:'wallet_pending'}; return; }
      const [,slug,quantity,nonce] = match;
      const id = createHmac('sha256',secret).update('surf-guest-reference-v1:'+nonce).digest();
      id[6] = (id[6] & 15) | 64;
      id[8] = (id[8] & 63) | 128;
      const hex = id.toString('hex');
      const reference = [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20,32)].join('-');
      const sale = await openTestSale(strapi, {
        reference, slug, quantity:Number(quantity), network:'TRON', customerRef:'nile-guest-'+hex.slice(32,48),
      }, 'tron_nile');
      ctx.body = { checkoutUrl:sale.checkoutUrl };
      return;
    }
    if (ctx.path === '/internal-nile-scan') {
      const secret = process.env.ADMIN_JWT_SECRET;
      const header = ctx.get('X-Surf-Nile-Job');
      if (!secret || ctx.method !== 'POST' || !/^[0-9a-f]{64}$/.test(header) ||
          !timingSafeEqual(Buffer.from(header,'hex'),createHmac('sha256',secret).update('surf-nile-scan-v1').digest())) {
        ctx.status = 404;
        return;
      }
      ctx.set('Cache-Control','no-store');
      ctx.body = await scanNile(strapi);
      return;
    }
    if (ctx.path !== '/sandbox-invoice-view') return next();
    ctx.set('Cache-Control', 'private, no-store');
    if (ctx.method !== 'GET') {
      ctx.status = 405;
      return;
    }
    const auth = ctx.get('authorization');
    const invoice =
      auth.startsWith('Bearer ') &&
      (await customerInvoice(strapi, auth.slice(7), ctx.query.status !== '1'));
    if (!invoice) {
      ctx.status = 404;
      return;
    }
    ctx.body = invoice;
  };
export default middleware;
