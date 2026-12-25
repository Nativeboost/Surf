import type { Core } from '@strapi/strapi';

export class UnknownDelivery extends Error {
  constructor() { super('Cloudflare Email delivery requires operator review'); }
}

type Message = { to: string; subject: string; html: string; text: string };
interface Delivery {
  success?: boolean;
  result?: { message_id?: string; delivered?: string[]; queued?: string[] };
}

// Sign-in, payment and funding receipts use the verified sender for all customers. Other mail retains its pilot routing.
export async function sendLifecycleMail(app: Core.Strapi, message: Message, kind: 'lifecycle' | 'sign-in' | 'funding' | 'activation' = 'lifecycle') {
  const token = process.env.SURF_CF_EMAIL_TOKEN;
  if (!token || (kind === 'lifecycle' && message.to.toLowerCase() !== process.env.SURF_WELCOME_PREVIEW_TO?.trim().toLowerCase())) {
    return app.plugin('email').service('email').send(message);
  }
  const account = process.env.SURF_CF_EMAIL_ACCOUNT_ID ?? '';
  if (!/^[a-f0-9]{32}$/.test(account)) throw new Error('Invalid Cloudflare Email account configuration');
  const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + '/email/sending/send', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...message, from: 'cards@notify.surf.cards' }),
  }).catch(() => { throw new UnknownDelivery(); });
  if (!response.ok) throw Object.assign(new Error('Cloudflare Email rejected the message'), { statusCode: response.status });
  const receipt = await response.json().catch(() => { throw new UnknownDelivery(); }) as Delivery;
  const accepted = [...(receipt.result?.delivered ?? []), ...(receipt.result?.queued ?? [])];
  if (!receipt.success || !receipt.result?.message_id || !accepted.some(address => address.toLowerCase() === message.to.toLowerCase())) {
    throw new Error('Cloudflare Email did not accept this recipient');
  }
  const delivered = receipt.result.delivered?.some(address => address.toLowerCase() === message.to.toLowerCase());
  app.log.info('Cloudflare Email ' + (delivered ? 'delivered' : 'queued') + ' the Surf ' + kind + ' message.');
}
