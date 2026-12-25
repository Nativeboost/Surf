import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const kinds = ['simulation', 'tron_nile', 'payment', 'test_active', 'active'] as const;
export type MailKind = (typeof kinds)[number];

export function validKind(value: unknown): value is MailKind {
  return kinds.some(kind => kind === value);
}

// Accept legacy sales and queued messages as well as the catalog slugs.
export function planName(product: unknown) {
  switch (product) {
    case 'virtual-card': case 'Virtual Card': case 'Flex': case 'Flex+': return 'Flex+';
    case 'apple-google-pay': case 'Apple & Google Pay': case 'Business': return 'Business';
    default: return null;
  }
}

export function validInvoice(value: unknown, kind: MailKind) {
  if (typeof value !== 'string') return false;
  return kind === 'simulation' || kind === 'tron_nile'
    ? /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
    : /^live-[0-9a-f]{32}$/.test(value);
}

export async function cardNotice(publicDir: string, product: string, kind: MailKind, invoice: string) {
  const plan = planName(product);
  if (!plan || !validKind(kind) || !validInvoice(invoice, kind)) throw new Error('Invalid card notification');
  const business = plan === 'Business';
  const paid = kind === 'payment';
  const headline = paid ? 'Payment' : 'Your Surf Card is';
  const accent = paid ? 'confirmed' : 'active';
  const copy = {
    payment: 'We received your USDT payment for ' + plan + '. Check your dashboard for the next step.',
    active: business
      ? 'Your card is ready to spend. Add it to Apple Pay or Google Pay and pay anywhere they’re accepted.'
      : 'Your Flex+ card is ready for online payments. Open your dashboard to see your card.',
    test_active: 'We received your USDT payment. Your test card is active for demo use only.',
    simulation: 'Your simulated payment is confirmed. This is a test card. No funds were moved.',
    tron_nile: 'Your test USDT payment on TRON Nile is confirmed. Your test card is ready in the dashboard.',
  }[kind];
  const status = paid ? plan + ' · Payment received' : kind !== 'active' ? plan + ' · Test card active' :
    business ? 'Active · Ready for Apple Pay & Google Pay' : 'Active · Online payments';
  const subject = paid ? 'Surf Card · Payment confirmed' : kind === 'active' ? 'Your Surf Card is active' : 'Your Surf Card is active · Test card';
  const fields: Record<string, string> = {
    headline, accent, subject, copy, status, invoice, plan, art: business ? 'business' : 'flex-plus',
  };
  const template = await readFile(join(publicDir, 'email', 'activation.html'), 'utf8');
  return {
    subject,
    html: template.replace(/{{(\w+)}}/g, (_, key) => fields[key].replaceAll('&', '&amp;')),
    text: [subject, copy, status, 'Invoice SC-' + invoice, 'Open dashboard: https://surf.cards/dashboard/cards',
      'Support: support@surf.cards'].join('\n'),
  };
}
