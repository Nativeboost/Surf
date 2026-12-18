import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { errors } from '@strapi/utils';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { gatewayWebhook, sandboxWebhook } from './registry';
import {
  gatewayEvents,
  izipayGatewayNotice,
  sandboxEvents,
} from './izipay-notice';
import { receiveNotice } from './inbox';
import { issuerCatalog } from './reports';
import { gatewayBalance } from './izipay';

const uid = 'api::webhook-event.webhook-event';
const namespaces = ['izipay-gateway', 'izipay-sandbox', 'izipay-local'];

// A Content Manager edit must not create, replace or delete verified evidence.
export function protectIssuerEvents(app: Core.Strapi) {
  app.documents.use(async (ctx, next) => {
    if (
      ctx.uid !== uid ||
      ['findOne', 'findFirst', 'findMany', 'count'].includes(ctx.action)
    )
      return next();
    const { data, documentId } = ctx.params as {
      data?: Record<string, unknown>;
      documentId?: string;
    };
    if (
      data?.issuerEventKey ||
      data?.issuerNotice ||
      namespaces.includes(String(data?.provider)) ||
      (documentId &&
        (await app.db
          .query(uid)
          .findOne({
            where: { documentId, issuerEventKey: { $notNull: true } },
            select: ['id'],
          })))
    )
      throw new errors.ForbiddenError('Issuer events are read-only');
    return next();
  });
}

async function recent(app: Core.Strapi, provider: string) {
  const rows = await app.db.query(uid).findMany({
    where: {
      provider,
      signatureVerified: true,
      issuerEventKey: { $notNull: true },
    },
    select: ['providerEventId', 'eventType', 'receivedAt'],
    orderBy: { id: 'desc' },
    limit: 20,
  });
  return rows.map((row) => ({
    id: String(row.providerEventId),
    type: String(row.eventType),
    receivedAt: new Date(row.receivedAt).toISOString(),
  }));
}

export async function webhookOverview(app: Core.Strapi) {
  let canReadBalance = false;
  try {
    canReadBalance = issuerCatalog().issuers.some(
      (i) =>
        i.id === 'izipay' &&
        i.reporting === 'configured' &&
        i.reports.includes('gatewayBalance'),
    );
  } catch {
    /* Invalid report configuration must not prevent inbox inspection. */
  }
  const [gateway, sandbox, local] = await Promise.all(
    namespaces.map((n) => recent(app, n)),
  );
  return {
    gateway: {
      enabled: !!gatewayWebhook('izipay'),
      events: gatewayEvents,
      rows: gateway,
    },
    sandbox: {
      enabled: !!sandboxWebhook('izipay'),
      events: sandboxEvents,
      rows: sandbox,
    },
    local: { rows: local },
    canReadBalance,
  };
}

// Sign a server-owned example with a throwaway key. This exercises signature
// verification and the database uniqueness constraint without a remote request.
export async function simulateWebhook(app: Core.Strapi, type: string) {
  if (!gatewayEvents.includes(type)) throw new Error('Unknown test event');
  const id = 'evt_' + randomUUID().replaceAll('-', '');
  const created = Math.floor(Date.now() / 1000);
  const raw = Buffer.from(
    JSON.stringify({
      id,
      created,
      type,
      data:
        type === 'payment.confirmed'
          ? { payment_id: 'pay_example' }
          : { payout_id: 'payout_example' },
    }),
  );
  const key = randomBytes(32).toString('hex');
  const headers: Record<string, string> = {
    'X-Izipay-Signature': createHmac('sha256', key).update(raw).digest('hex'),
    'X-Izipay-Timestamp': String(created),
    'X-Izipay-Event': type,
  };
  const deliver = () =>
    receiveNotice(
      app,
      {
        namespace: 'izipay-local',
        verify: (body, header) => izipayGatewayNotice(body, header, key),
      },
      raw,
      (name) => headers[name],
    );
  if (
    (await deliver()) !== 204 ||
    (await deliver()) !== 204 ||
    (await app.db
      .query(uid)
      .count({
        where: {
          provider: 'izipay-local',
          providerEventId: id,
          signatureVerified: true,
        },
      })) !== 1
  )
    throw new Error('Webhook simulation failed');
  return {
    id,
    example: gatewayBalance({
      balance_usd: 1240.55,
      gateway_fee_pct: 1,
      lifetime: {
        total_received_usd: 8600,
        total_fees_usd: 86,
        total_paid_out_usd: 7273.45,
      },
    }),
  };
}

export function webhookRoutes(
  app: Core.Strapi,
  requireAdmin: (ctx: Context) => void,
) {
  const path = '/surf-finance/issuer-webhooks';
  const admin = {
    info: { type: 'admin' as const },
    config: { policies: ['admin::isAuthenticatedAdmin'] },
  };
  return [
    {
      ...admin,
      method: 'GET' as const,
      path,
      async handler(ctx: Context) {
        requireAdmin(ctx);
        if (Object.keys(ctx.query).length) ctx.throw(400);
        ctx.body = await webhookOverview(app);
      },
    },
    {
      ...admin,
      method: 'POST' as const,
      path: path + '/simulate',
      async handler(ctx: Context) {
        requireAdmin(ctx);
        const body = ctx.request.body as { type?: unknown } | undefined;
        if (
          Object.keys(ctx.query).length ||
          !body ||
          Object.keys(body).length !== 1 ||
          typeof body.type !== 'string' ||
          !gatewayEvents.includes(body.type)
        )
          return ctx.throw(400);
        const result = await simulateWebhook(app, body.type);
        ctx.body = { ...result, overview: await webhookOverview(app) };
      },
    },
  ];
}
