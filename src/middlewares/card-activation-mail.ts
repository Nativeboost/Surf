import type { Core } from '@strapi/strapi';
import { acceptActivation } from '../customer/activation-mail';

const middleware: Core.MiddlewareFactory = (_config, { strapi }) => async (ctx, next) => {
  if (ctx.path !== '/api/card-activations/receive') return next();
  ctx.set('Cache-Control', 'no-store');
  if (ctx.method !== 'POST') { ctx.status = 405; return; }
  const auth = ctx.get('Authorization');
  ctx.status = auth.startsWith('Bearer ') ? await acceptActivation(strapi, auth.slice(7)) : 404;
};
export default middleware;
