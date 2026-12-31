import { createHash } from 'node:crypto';
import { sendLifecycleMail, UnknownDelivery } from './lifecycle-mail';
import { mailFailure } from './mail-error';
import { cardNotice, planName, validInvoice, validKind, validReceipt, type BusinessReceipt } from './activation-template';
import type { Core } from '@strapi/strapi';

const uid = 'api::card-activation-mail.card-activation-mail';
const receiptUrl = 'https://surf.cards/dashboard/payment-lab/activation-receipt';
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
    const data = await receipt.json() as {
      reference?: string; customer?: number; product?: string; kind?: string; invoice?: string; receipt?: BusinessReceipt;
    };
    const product = planName(data.product);
    // Receipts from an older transaction service were always simulated.
    const kind = data.kind ?? 'simulation';
    const invoice = data.invoice ?? data.reference;
    if (data.reference !== match[1] || !Number.isSafeInteger(data.customer) || data.customer! < 1 ||
        !product || !validKind(kind) || !validInvoice(invoice, kind) || !validReceipt(kind, product, data.receipt) ||
        ((kind === 'simulation' || kind === 'tron_nile') && invoice !== data.reference)) return 404;
    const store = app.db.query(uid);
    const where = { reference: data.reference };
    if (!(await store.findOne({ where, select: ['id'] }))) {
      try {
        await store.create({ data: {
          ...where, customer: data.customer, product, kind, invoice, receipt: data.receipt,
          state: 'pending', attempts: 0, retryAt: new Date().toISOString(),
        } });
      } catch (error) {
        if (!(await store.findOne({ where, select: ['id'] }))) throw error;
      }
    }
    return 202;
  } finally {
    verifying--;
  }
}

// A private migration setting can release one already-paid invoice from the old provider's backoff.
// The new transport only accepts the operator-verified mailbox. Sent rows are never requeued.
export async function retryPilotActivation(app: Core.Strapi) {
  const reference = process.env.SURF_CF_EMAIL_RECOVERY_INVOICE;
  const email = process.env.SURF_WELCOME_PREVIEW_TO?.trim().toLowerCase();
  if (!email || !process.env.SURF_CF_EMAIL_TOKEN || !reference || !/^[0-9a-f-]{36}$/.test(reference)) return;
  const account = await app.db.query('plugin::users-permissions.user').findOne({
    where: { email, confirmed: true, blocked: false }, select: ['id'],
  });
  if (!account) return;
  await app.db.query(uid).updateMany({
    where: { reference, customer: account.id, state: 'pending', attempts: { $gt: 0 } },
    data: { retryAt: new Date().toISOString() },
  });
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
    const verified = account && (!row.receipt || row.receipt.emailHash ===
      createHash('sha256').update(account.email.trim().toLowerCase()).digest('hex'));
    const attempts = row.attempts + 1;
    const claimed = await store.updateMany({
      where: { id: row.id, state: 'pending', attempts: row.attempts },
      data: { state: verified ? 'sending' : 'review', attempts },
    });
    if (!claimed.count) continue;
    if (!account || !verified) {
      strapi.log.error('Card notification requires a verified account for SC-' + row.reference);
      continue;
    }
    try {
      const message = await cardNotice(strapi.dirs.static.public, row.product, row.kind ?? 'simulation',
        row.invoice ?? row.reference, row.receipt);
      await sendLifecycleMail(strapi, { to: account.email, ...message }, row.kind === 'business_topup' ? 'funding' : 'activation');
    } catch (error) {
      strapi.log.error('Card notification failed for SC-' + row.reference + ' (' + mailFailure(error) + ')');
      await store.update({ where: { id: row.id }, data: { state: attempts < 5 && !(error instanceof UnknownDelivery) ? 'pending' : 'review', retryAt: new Date(Date.now() + attempts * 300000).toISOString() } });
      continue;
    }
    await store.update({ where: { id: row.id }, data: { state: 'sent', sentAt: new Date().toISOString() } });
    strapi.log.info('Card notification accepted for notice ' + row.reference);
  }
}
