import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { readProvider } from './provider';

import { networkStatus, validDestination } from './network';

export function registerFinance(strapi: Core.Strapi) {
  const resources = ['balance', 'cards', 'transactions', 'deposits', 'network'] as const;
  strapi.server.routes({
    type: 'admin',
    routes: resources.map((resource) => ({
      method: 'GET',
      info: { type: 'admin' },
      path: '/surf-finance/' + resource,
      config: { policies: ['admin::isAuthenticatedAdmin'] },
      async handler(ctx: Context) {
        ctx.set('Cache-Control', 'private, no-store');
        if (!ctx.state.user?.roles?.some((role: { code: string }) => role.code === 'strapi-super-admin')) {
          ctx.throw(403);
        }
        if (resource === 'deposits') {
          const data = await strapi.documents('api::crypto-payment.crypto-payment').findMany({
            fields: ['amount', 'asset', 'network', 'status', 'toAddress', 'detectedAt', 'createdAt'],
            sort: ['createdAt:desc'], limit: 5,
          });
          ctx.body = { source: 'strapi', data: await Promise.all(data.map(async ({ toAddress, ...row }) => ({
            ...row, validAddress: await validDestination(row.network, toAddress),
          }))) };
          return;
        }
        try {
          ctx.body = resource === 'network' ? await networkStatus() : await readProvider(resource);
        } catch {
          ctx.throw(502, 'Provider data unavailable');
        }
      },
    })),
  });
}
