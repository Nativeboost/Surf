import type { Core } from '@strapi/strapi';
import { maxNoticeBytes, receiveNotice } from '../finance/issuers/inbox';
import { sandboxWebhook, gatewayWebhook } from '../finance/issuers/registry';
import { izipayPaidIssueNotice } from '../finance/issuers/izipay-notice';
import { paidWebhookSecret } from '../finance/paid-card-policy';

function paidWebhook(issuer: string) {
  const secret = paidWebhookSecret();
  if (issuer !== 'izipay' || !secret) return null;
  return {
    namespace: 'izipay-paid-flex',
    verify: (raw: Buffer, header: (name: string) => string) => izipayPaidIssueNotice(raw, header, secret),
  };
}

// Both channels are passive. No payouts, balance changes or authorization
// decisions may be made from an inbox event.
const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    const match = /^\/api\/issuer-webhooks\/([^/]+)\/(sandbox|gateway|paid-flex)$/.exec(
      ctx.path,
    );
    if (!match) return next();
    ctx.set('Cache-Control', 'no-store');
    const channel =
      match[2] === 'gateway'
        ? gatewayWebhook(match[1])
        : match[2] === 'paid-flex'
          ? paidWebhook(match[1])
          : sandboxWebhook(match[1]);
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
