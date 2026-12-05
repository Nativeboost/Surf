import type { Core } from '@strapi/strapi';

// The Containers SDK probes "/" on these internal HTTP hosts. Strapi's
// normal root handler redirects to the public HTTPS admin URL.
const middleware: Core.MiddlewareFactory = () => async (ctx, next) => {
  if (ctx.method === 'GET' && ctx.path === '/' &&
      (ctx.host === 'containerstarthealthcheck' || ctx.host === 'ping')) {
    ctx.status = 204;
    return;
  }
  await next();
};

export default middleware;
