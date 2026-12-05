import type { Core } from '@strapi/strapi';
import { customerInvoice } from '../finance/customer-invoice';

const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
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
