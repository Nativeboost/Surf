import type { Core } from '@strapi/strapi';
import { maxNoticeBytes, receiveNotice } from '../finance/issuers/inbox';
import {
  sandboxWebhook,
  gatewayWebhook,
  liveCardWebhook,
} from '../finance/issuers/registry';

// Inbox events are passive and never initiate financial operations.
const channels = {
  sandbox: sandboxWebhook,
  gateway: gatewayWebhook,
  live: liveCardWebhook,
};
const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    const match = /^\/api\/issuer-webhooks\/([^/]+)\/(sandbox|gateway|live)$/.exec(
      ctx.path,
    );
    if (!match) return next();
    ctx.set('Cache-Control', 'no-store');
    const channel = channels[match[2] as keyof typeof channels](match[1]);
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
      if (size > maxNoticeBytes) {
        ctx.status = 413;
        return;
      }
      chunks.push(part);
    }
    ctx.status = await receiveNotice(
      strapi,
      channel,
      Buffer.concat(chunks),
      (name) => ctx.get(name),
    );
  };
export default middleware;
