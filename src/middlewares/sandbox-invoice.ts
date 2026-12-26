import { pilotCheck } from '../finance/izipay-pilot-check';
import { localScheduler } from '../finance/amlbot';
import { reconcileLiveDeposits } from '../finance/live-deposit';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { inspectActivationReceipt, relayPaidActivations } from '../finance/activation-receipt';
import { processNileSweeps } from '../finance/nile-sweep';
import { scanNile } from '../finance/nile';
import type { Core } from '@strapi/strapi';
import { customerInvoice } from '../finance/customer-invoice';

const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    if (ctx.path === '/internal-activation-receipt') {
      ctx.set('Cache-Control','private, no-store');
      const auth = ctx.get('Authorization');
      const receipt = ctx.method === 'GET' && auth.startsWith('Bearer ') &&
        await inspectActivationReceipt(strapi, auth.slice(7));
      if (!receipt) { ctx.status = 404; return; }
      ctx.body = receipt;
      return;
    }
    if (ctx.path === '/internal-izipay-readiness') {
      const secret = process.env.ADMIN_JWT_SECRET;
      const auth = ctx.get('X-Surf-Pilot-Check');
      const setting = ctx.get('X-Surf-Pilot-Setting');
      if (!setting || setting.length > 40 || !secret || ctx.method !== 'POST' ||
          !/^[0-9a-f]{64}$/.test(auth) || !timingSafeEqual(Buffer.from(auth,'hex'),
            createHmac('sha256',secret).update('surf-izipay-readiness-v2/' + setting).digest())) {
        ctx.status = 404; return;
      }
      ctx.set('Cache-Control','no-store');
      const result = await pilotCheck(strapi, setting).catch(() => null);
      if (!result) { ctx.status = 503; return; }
      ctx.body = result;
      return;
    }
    const activationJob = ctx.path === '/internal-activation-relay';
    const liveJob = ctx.path === '/internal-live-deposits';
    if (liveJob && localScheduler()) { ctx.status = 404; return; }
    if (ctx.path === '/internal-nile-scan' || activationJob || liveJob) {
      const secret = process.env.ADMIN_JWT_SECRET;
      const header = ctx.get(liveJob ? 'X-Surf-Live-Job' : activationJob ? 'X-Surf-Activation-Job' : 'X-Surf-Nile-Job');
      if (!secret || ctx.method !== 'POST' || !/^[0-9a-f]{64}$/.test(header) ||
          !timingSafeEqual(Buffer.from(header,'hex'),createHmac('sha256',secret).update(liveJob ? 'surf-live-deposits-v1' : activationJob ? 'surf-activation-relay-v1' : 'surf-nile-scan-v1').digest())) {
        ctx.status = 404;
        return;
      }
      ctx.set('Cache-Control','no-store');
      if (liveJob) { await reconcileLiveDeposits(strapi); ctx.status = 204; return; }
      if (activationJob) { ctx.body = { pending: await relayPaidActivations(strapi) }; return; }
      // Finish matching incoming transfers before checking the outgoing queue, so the final
      // deposit cannot clear the worker wake-up marker ahead of its new sweep.
      let scanFailed=false;
      const incoming=await scanNile(strapi).catch(()=>{scanFailed=true;return {pending:true};});
      const outgoing=await processNileSweeps(strapi);
      if(scanFailed) ctx.status=503;
      const mailPending = await relayPaidActivations(strapi);
      ctx.body={pending:incoming.pending || outgoing || mailPending};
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
