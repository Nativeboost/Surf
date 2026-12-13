import type { Core } from '@strapi/strapi';

// The container runtime chooses the Host header for its port probes. The CMS
// entry point is /admin; the root responds as soon as Strapi can serve HTTP.
const middleware: Core.MiddlewareFactory = () => async (ctx, next) => {
  if ((ctx.method === 'GET' || ctx.method === 'HEAD') && ctx.path === '/') {
    ctx.status = 204;
    return;
  }
  await next();
};

export default middleware;
