import { mailFailure } from './mail-error';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';

const uid = 'api::card-activation-mail.card-activation-mail';
const receiptUrl = 'https://surf.cards/dashboard/payment-lab/activation-receipt';
const products = new Set(['Virtual Card', 'Apple & Google Pay']);
const proofPattern = /^([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.[A-Za-z0-9_-]{43}$/;
let verifying = 0;

// Only the transaction service can mint a receipt. Look up the paid sale there;
// the caller cannot supply the customer, email, product or destination URL.
export async function acceptActivation(app: Core.Strapi, proof: string) {
  const match = proofPattern.exec(proof);
  if (!match) return 404;
  if (verifying >= 6) return 429;
  verifying++;
  try {
    const receipt = await fetch(receiptUrl, {
      headers: { Authorization: 'Bearer ' + proof }, redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (!receipt.ok) return receipt.status === 404 ? 404 : 503;
    const data = await receipt.json() as { reference?: string; customer?: number; product?: string };
    if (data.reference !== match[1] || !Number.isSafeInteger(data.customer) || data.customer! < 1 ||
        typeof data.product !== 'string' || !products.has(data.product)) return 404;
    const store = app.db.query(uid);
    const where = { reference: data.reference };
    if (!(await store.findOne({ where, select: ['id'] }))) {
      try {
        await store.create({ data: { ...where, customer: data.customer, product: data.product, state: 'pending', attempts: 0, retryAt: new Date().toISOString() } });
      } catch (error) {
        if (!(await store.findOne({ where, select: ['id'] }))) throw error;
      }
    }
    return 202;
  } finally {
    verifying--;
  }
}

export async function deliverActivationMails({ strapi }: { strapi: Core.Strapi }, reference?: string) {
  const store = strapi.db.query(uid);
  const pending = await store.findMany({
    where: { state: 'pending', retryAt: { $lte: new Date().toISOString() }, ...(reference ? { reference } : {}) }, orderBy: { retryAt: 'asc' }, limit: 50,
  });
  for (const row of pending) {
    const account = await strapi.db.query('plugin::users-permissions.user').findOne({
      where: { id: row.customer, confirmed: true, blocked: false }, select: ['email'],
    });
    const attempts = row.attempts + 1;
    const claimed = await store.updateMany({
      where: { id: row.id, state: 'pending', attempts: row.attempts },
      data: { state: account ? 'sending' : 'review', attempts },
    });
    if (!claimed.count) continue;
    if (!account) {
      strapi.log.error('Test card activation email requires a verified account for SC-' + row.reference);
      continue;
    }
    try {
      const template = await readFile(join(strapi.dirs.static.public, 'email', 'activation.html'), 'utf8');
      // Only catalog names from the fixed allowlist and validated UUIDs can enter this template.
      const html = template.replace('<!--product-->Surf Card', row.product)
        .replace('<!--order-->', '<br>Invoice: SC-' + row.reference);
      await strapi.plugin('email').service('email').send({
        to: account.email, subject: 'Your test Surf Card is active', html,
        text: row.product + ' is active in the Surf Card emulator. Your simulated USDT payment is confirmed.\nInvoice: SC-' +
          row.reference + '\nNo funds were moved.\n\nOpen My Account: https://surf.cards/dashboard/payment-lab',
      });
    } catch (error) {
      strapi.log.error('Test card activation email failed for SC-' + row.reference + ' (' + mailFailure(error) + ')');
      await store.update({ where: { id: row.id }, data: { state: attempts < 5 ? 'pending' : 'review', retryAt: new Date(Date.now() + attempts * 300000).toISOString() } });
      continue;
    }
    await store.update({ where: { id: row.id }, data: { state: 'sent', sentAt: new Date().toISOString() } });
    strapi.log.info('Test card activation email accepted for invoice SC-' + row.reference);
  }
}
