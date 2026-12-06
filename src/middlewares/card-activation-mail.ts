import type { Core } from '@strapi/strapi';
import { acceptActivation, deliverActivationMails } from '../customer/activation-mail';

const middleware: Core.MiddlewareFactory = (_config, { strapi }) => async (ctx, next) => {
  if (ctx.path !== '/api/card-activations/receive') return next();
  ctx.set('Cache-Control', 'no-store');
  if (ctx.method !== 'POST') { ctx.status = 405; return; }
  const auth = ctx.get('Authorization');
  if (!auth.startsWith('Bearer ')) { ctx.status = 404; return; }
  const proof = auth.slice(7);
  ctx.status = await acceptActivation(strapi, proof);
  if (ctx.status === 202) {
    void deliverActivationMails({ strapi }, proof.split('.')[0]).catch(() => strapi.log.error('Test card activation email queue is unavailable.'));
  }
};
export default middleware;
