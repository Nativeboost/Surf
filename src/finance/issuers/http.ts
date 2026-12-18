import type { Core } from '@strapi/strapi';
import { managePlans, PlanError } from './management';
import { planningPath } from './planning';
import type { Context } from 'koa';
import { IssuerError, issuerCatalog, issuerReport } from './reports';

export function issuerRoutes(
  app: Core.Strapi,
  requireAdmin: (ctx: Context) => void,
) {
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
  const planning = (method: 'GET' | 'POST') => ({
    method,
    path: planningPath,
    info: { type: 'admin' as const },
    config: { policies: ['admin::isAuthenticatedAdmin'] },
    async handler(ctx: Context) {
      requireAdmin(ctx);
      try {
        if (Object.keys(ctx.query).length)
          throw new PlanError('Параметры запроса не поддерживаются.');
        ctx.body = await managePlans(
          app,
          'admin:' + ctx.state.user.id,
          method === 'POST' ? (ctx.request.body ?? null) : undefined,
        );
      } catch (error) {
        if (!(error instanceof PlanError)) throw error;
        ctx.status = error.status;
        ctx.body = { error: { status: error.status, message: error.message } };
      }
    },
  });
  return [
    planning('GET'),
    planning('POST'),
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
