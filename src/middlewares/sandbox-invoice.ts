import { createHmac, timingSafeEqual } from 'node:crypto';
import { processNileSweeps } from '../finance/nile-sweep';
import { scanNile } from '../finance/nile';
import type { Core } from '@strapi/strapi';
import { customerInvoice } from '../finance/customer-invoice';

const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    if (ctx.path === '/internal-nile-scan') {
      const secret = process.env.ADMIN_JWT_SECRET;
      const header = ctx.get('X-Surf-Nile-Job');
      if (!secret || ctx.method !== 'POST' || !/^[0-9a-f]{64}$/.test(header) ||
          !timingSafeEqual(Buffer.from(header,'hex'),createHmac('sha256',secret).update('surf-nile-scan-v1').digest())) {
        ctx.status = 404;
        return;
      }
      ctx.set('Cache-Control','no-store');
      // Finish matching incoming transfers before checking the outgoing queue, so the final
      // deposit cannot clear the worker wake-up marker ahead of its new sweep.
      let scanFailed=false;
      const incoming=await scanNile(strapi).catch(()=>{scanFailed=true;return {pending:true};});
      const outgoing=await processNileSweeps(strapi);
      if(scanFailed) ctx.status=503;
      ctx.body={pending:incoming.pending || outgoing};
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
