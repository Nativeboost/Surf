import type { Core } from '@strapi/strapi';
import { createHash } from 'node:crypto';
import { sandboxWebhook } from '../finance/issuers/registry';
import type { Notice } from '../finance/issuers/contract';

const digest = (input: string | Buffer) =>
  createHash('sha256').update(input).digest('hex');
const maxBytes = 65536;

// Only sandbox notifications are supported. No payouts, balance changes or
// authorization decisions may be made from an inbox event.
const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    const match = /^\/api\/issuer-webhooks\/([^/]+)\/sandbox$/.exec(ctx.path);
    if (!match) return next();
    ctx.set('Cache-Control', 'no-store');
    const channel = sandboxWebhook(match[1]);
    if (!channel) {
      ctx.status = 404;
      return;
    }
    if (ctx.method !== 'POST') {
      ctx.status = 405;
      return;
    }
    if (!ctx.is('application/json')) {
      ctx.status = 415;
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const part of ctx.req) {
      size += part.length;
      if (size > maxBytes) {
        ctx.status = 413;
        return;
      }
      chunks.push(part);
    }
    const raw = Buffer.concat(chunks);
    let notice: Notice | null;
    try {
      notice = channel.verify(raw, (name) => ctx.get(name));
    } catch {
      ctx.status = 401;
      return;
    }
    if (!notice) {
      ctx.status = 204;
      return;
    }
    const provider = channel.namespace;
    const issuerEventKey = digest(provider + ':' + notice.id);
    const store = strapi.db.query('api::webhook-event.webhook-event');
    const payloadHash = digest(raw);
    try {
      await store.create({
        data: {
          issuerEventKey,
          provider,
          providerEventId: notice.id,
          eventType: notice.type,
          issuerNotice: notice.details,
          signatureVerified: true,
          processingStatus: 'received',
          payloadHash,
          receivedAt: new Date(),
        },
      });
      ctx.status = 204;
    } catch {
      const previous = await store.findOne({
        where: { issuerEventKey },
        select: ['payloadHash'],
      });
      ctx.status = !previous
        ? 503
        : previous.payloadHash === payloadHash
          ? 204
          : 409;
    }
  };
export default middleware;
