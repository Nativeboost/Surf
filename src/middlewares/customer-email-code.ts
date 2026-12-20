import { beginLogin, completeLogin } from '../customer/second-factor';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sendLifecycleMail } from '../customer/lifecycle-mail';
import type { Core } from '@strapi/strapi';
import { customerId } from '../customer/welcome';
import {
  emailCodeSignupEnabled,
  emailIdentity,
  issueCode,
  redeemCode,
} from '../customer/email-code';

let signInTemplate: string | undefined;

// Install on the customer identity API, which owns Users & Permissions and its refresh cookie.
const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    const prefix = '/api/auth/email-code/';
    if (!ctx.path.startsWith(prefix)) return next();
    const override = process.env.SURF_EMAIL_OTP_ENABLED;
    const enabled =
      override === undefined
        ? ctx.hostname === 'api.surf.cards'
        : override === 'true';
    ctx.set('Cache-Control', 'private, no-store');
    if (ctx.path === prefix + 'status' && ctx.method === 'GET') {
      ctx.body = {
        enabled,
        codeVersion: 2,
        emailSignup: enabled && emailCodeSignupEnabled(),
      };
      return;
    }
    if (!enabled) {
      ctx.status = 503;
      ctx.body = { code: 'mail_unavailable' };
      return;
    }
    if (
      ctx.method !== 'POST' ||
      ctx.get('Origin') !== 'https://surf.cards' ||
      !ctx.is('application/json')
    ) {
      ctx.status = 403;
      return;
    }
    const { email: input, challenge, code } = ctx.request.body ?? {};
    const email = emailIdentity(input);
    if (!email) {
      ctx.status = 400;
      return;
    }
    if (ctx.path === prefix + 'request') {
      let id;
      try {
        id = await issueCode(
          strapi,
          email,
          ctx.request.ip,
          async (to, code, expiresAt) => {
            const template = signInTemplate ??= await readFile(
              join(strapi.dirs.static.public, 'email', 'sign-in-code.html'),
              'utf8',
            );
            const expiry = new Date(expiresAt).toUTCString();
            await sendLifecycleMail(
              strapi,
              {
                to,
                subject: 'Your Surf Card sign-in code',
                html: template
                  .replace(/\{\{code\}\}/g, code)
                  .replace('{{expiry}}', expiry),
                text:
                  code +
                  ' is your Surf Card verification code. Never share it with anyone. Valid until ' +
                  expiry +
                  '. Use this code in any Surf Card sign-in tab opened for this email. If you did not request it, you can ignore this email.',
              },
              'sign-in',
            );
          },
        );
      } catch {
        ctx.status = 503;
        ctx.body = { code: 'mail_unavailable' };
        return;
      }
      if (!id) {
        ctx.status = 429;
        ctx.set('Retry-After', '60');
        return;
      }
      ctx.body = id;
      return;
    }
    const second = ctx.path === prefix + 'second';
    if (!second && ctx.path !== prefix + 'verify') return next();
    if (
      typeof challenge !== 'string' ||
      !/^[0-9a-f]{48}$/.test(challenge) ||
      typeof code !== 'string' ||
      (!/^\d{6}$/.test(code) && !(second && /^[a-f0-9]{16}$/i.test(code)))
    ) {
      ctx.status = 400;
      return;
    }
    const login = await strapi.db.transaction(async () => {
      const first = second
        ? null
        : await redeemCode(strapi, email, challenge, code);
      if (typeof first === 'string') return first;
      const proof =
        first === null
          ? await completeLogin(strapi, email, challenge, code)
          : await beginLogin(strapi, first);
      if (typeof proof === 'string' || 'challenge' in proof) return proof;
      const { id } = proof;
      const sessions = strapi.sessionManager('users-permissions');
      const refresh = await sessions.generateRefreshToken(
        String(id),
        undefined,
        {
          type: 'refresh',
          ...('version' in proof
            ? { metadata: { surfFactor: proof.version } }
            : {}),
        },
      );
      const access = await sessions.generateAccessToken(refresh.token);
      if ('error' in access) {
        throw new Error('Unable to issue customer session');
      }
      const cookie =
        strapi.config.get<{
          cookie?: {
            name?: string;
            path?: string;
            domain?: string;
            secure?: boolean;
            sameSite?: 'strict' | 'lax' | 'none';
            maxAge?: number;
          };
        }>('plugin::users-permissions.sessions')?.cookie ?? {};
      ctx.cookies.set(cookie.name || 'strapi_up_refresh', refresh.token, {
        ...cookie,
        path: cookie.path || '/',
        httpOnly: true,
        secure: cookie.secure ?? process.env.NODE_ENV === 'production',
        sameSite: cookie.sameSite || 'lax',
        overwrite: true,
      });
      return { id, jwt: access.token };
    });
    if (typeof login === 'string') {
      ctx.status = ['account_unavailable', 'registration_unavailable'].includes(
        login,
      )
        ? 403
        : 401;
      ctx.body = { code: login };
      return;
    }
    if ('challenge' in login) {
      ctx.body = {
        secondFactor: true,
        challenge: login.challenge,
        expiresAt: login.expiresAt,
      };
      return;
    }
    ctx.body = { jwt: login.jwt, customerId: customerId(login.id) };
  };
export default middleware;
