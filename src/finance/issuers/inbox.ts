import type { Core } from '@strapi/strapi';
import { createHash } from 'node:crypto';
import type { Notice } from './contract';

const digest = (input: string | Buffer) =>
  createHash('sha256').update(input).digest('hex');
export const maxNoticeBytes = 65536;

type Channel = {
  namespace: string;
  verify: (raw: Buffer, header: (name: string) => string) => Notice | null;
};

// A server-selected verifier owns the wire protocol. A verified notification
// can enqueue evidence only. It has no path to the funding journal.
export async function receiveNotice(
  strapi: Core.Strapi,
  channel: Channel,
  raw: Buffer,
  header: (name: string) => string,
) {
  if (raw.length > maxNoticeBytes) return 413;
  let notice: Notice | null;
  try {
    notice = channel.verify(raw, header);
  } catch {
    return 401;
  }
  if (!notice) return 204;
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
    return 204;
  } catch {
    const previous = await store
      .findOne({
        where: { issuerEventKey },
        select: ['payloadHash'],
      })
      .catch(() => null);
    return !previous ? 503 : previous.payloadHash === payloadHash ? 204 : 409;
  }
}
