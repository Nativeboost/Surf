import type { Context } from 'koa';
import { IssuerError, issuerCatalog, issuerReport } from './reports';

export function issuerRoutes(requireAdmin: (ctx: Context) => void) {
  const path = '/surf-finance/v1/issuers';
  const route = (url: string, read: (ctx: Context) => unknown) => ({
    method: 'GET' as const,
    path: url,
    info: { type: 'admin' as const },
    config: { policies: ['admin::isAuthenticatedAdmin'] },
    async handler(ctx: Context) {
      requireAdmin(ctx);
      try {
        ctx.body = await read(ctx);
      } catch (cause) {
        const error =
          cause instanceof IssuerError
            ? cause
            : new IssuerError(503, 'invalid_configuration');
        ctx.status = error.status;
        ctx.body = { apiVersion: 'v1', error: { code: error.code } };
      }
    },
  });
  return [
    route(path, (ctx) => {
      if (Object.keys(ctx.query).length)
        throw new IssuerError(400, 'unexpected_parameter');
      return issuerCatalog();
    }),
    route(path + '/:issuer/:report', (ctx) =>
      issuerReport(ctx.params.issuer, ctx.params.report, ctx.query),
    ),
  ];
}
