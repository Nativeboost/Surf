import type { Core } from '@strapi/strapi';
import { factorSession, manageFactor } from '../customer/second-factor';

const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    if (!ctx.path.toLowerCase().startsWith('/api/')) return next();
    const action =
      /^\/api\/auth\/two-factor\/(request|setup|enable|disable)$/.exec(
        ctx.path,
      )?.[1];
    const token = /^Bearer\s+(\S+)$/i.exec(ctx.get('Authorization'))?.[1];
    const session = token ? await factorSession(strapi, token) : null;
    if (session === false || (action && !session)) {
      ctx.status = 401;
      return;
    }
    if (action && session) {
      ctx.set('Cache-Control', 'private, no-store');
      if (
        ctx.method !== 'POST' ||
        ctx.get('Origin') !== 'https://surf.cards' ||
        !ctx.is('application/json')
      ) {
        ctx.status = 403;
        return;
      }
      try {
        const result = await manageFactor(
          strapi,
          session.id,
          action,
          ctx.request.body ?? {},
          ctx.request.ip,
        );
        if (!result) {
          ctx.status = action === 'request' ? 429 : 422;
          ctx.body = {
            code: action === 'request' ? 'try_later' : 'invalid_factor',
          };
        } else ctx.body = result;
      } catch {
        ctx.status = 503;
        ctx.body = { code: 'factor_unavailable' };
      }
      return;
    }
    await next();
    const data = ctx.body as { jwt?: string; id?: number };
    if (session && ctx.path === '/api/users/me' && data?.id === session.id) {
      ctx.body = { ...data, twoFactorEnabled: session.enabled };
    }
    // Password, reset and third-party callbacks must never deliver a single-factor session.
    if (
      ctx.path.toLowerCase().startsWith('/api/auth/') &&
      typeof data?.jwt === 'string' &&
      (await factorSession(strapi, data.jwt)) === false
    ) {
      ctx.remove('Set-Cookie');
      ctx.status = 403;
      ctx.body = { code: 'use_email_login' };
    }
  };
export default middleware;
