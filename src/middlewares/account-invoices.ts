import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { customerId } from '../customer/welcome';
import { normalizeCardholderEmail } from '../finance/sales';
import { accountInvoices } from '../customer/invoice';

const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    const path =
      /^\/surf-account-invoices\/(list|create|business-review|live-tron|live-fund|live-fund-quote|test-card-details|nile|view|simulate|portfolio|fund|card-name|card-status|card-code|card-details|wallet-acknowledge|card-balance)$/.exec(
        ctx.path,
      );
    if (!path) return next();
    ctx.set('Cache-Control', 'private, no-store');
    const authorization = ctx.get('Authorization');
    if (
      ctx.method !== 'POST' ||
      !/^Bearer [A-Za-z0-9_.-]{16,4096}$/.test(authorization)
    ) {
      ctx.status = 401;
      return;
    }
    // The independently deployed customer API is authoritative for identity, including blocked users.
    const upstream = await fetch('https://api.surf.cards/api/users/me', {
      headers: { authorization },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) {
      ctx.status = [401, 403].includes(upstream.status) ? 401 : 503;
      return;
    }
    const user = (await upstream.json()) as {
      id?: number;
      documentId?: string;
      email?: string;
      blocked?: boolean;
      confirmed?: boolean;
    };
    const email = normalizeCardholderEmail(user.email);
    if (
      !email ||
      user.blocked ||
      user.confirmed !== true ||
      !Number.isSafeInteger(user.id) ||
      user.id! < 1
    ) {
      ctx.status = 401;
      return;
    }
    // IDs belong to exactly one pinned issuer. Email is display/contact data, never an ownership key.
    const buyer = { subject: customerId(user.id!), email };
    try {
      const result = await accountInvoices(
        strapi,
        buyer,
        path[1],
        ctx.request.body ?? {},
      );
      if (!result) {
        ctx.status = 404;
        return;
      }
      ctx.body = result;
    } catch (e) {
      if (e instanceof errors.ValidationError) {
        ctx.status = 422;
        ctx.body = { code: 'invalid_order' };
        return;
      }
      throw e;
    }
  };
export default middleware;
