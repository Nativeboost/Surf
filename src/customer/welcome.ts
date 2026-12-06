import { sendLifecycleMail, UnknownDelivery } from './lifecycle-mail';
import { mailFailure } from './mail-error';
import { deliverActivationMails, retryPilotActivation } from './activation-mail';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';

const welcome = 'api::customer-welcome.customer-welcome';
const hour = 60 * 60 * 1000;
export const customerId = (id: number) => 'surf-account-' + id;

// Called inside the transaction that first confirms the customer's email.
export async function queueWelcome(app: Core.Strapi, id: number) {
  const store = app.db.query(welcome);
  if (!(await store.findOne({ where: { customer: id } }))) {
    await store.create({
      data: { customer: id, state: 'pending', attempts: 0, retryAt: new Date(Date.now() + hour).toISOString() },
    });
  }
}

async function sendWelcome(app: Core.Strapi, to: string, id?: number) {
  const template = await readFile(join(app.dirs.static.public, 'email', 'welcome.html'), 'utf8');
  const reference = id === undefined ? '' : customerId(id);
  await sendLifecycleMail(app, {
    to,
    subject: reference ? 'Welcome to Surf Card' : '[Test] Welcome to Surf Card',
    html: template.replace('<!--customer-id-->', reference ? '<br>Customer ID: ' + reference : ''),
    text: [
      'Welcome to Surf Card!',
      'You registered an hour ago — just one click away from your virtual card.',
      'Instant issue · Global payments · Top up with USDT · Secure and private',
      'Issue My Card: https://surf.cards/dashboard/cards',
      'Sign in with this email to see your cards.' + (reference ? ' Your customer ID is ' + reference + '.' : ''),
    ].join('\n\n'),
  });
}

// Only a private operator setting can request a sample. A unique database claim survives
// restarts and concurrent instances. An ambiguous provider response requires manual review.
async function deliverConfiguredPreview(app: Core.Strapi, reportPrevious = false) {
  const to = process.env.SURF_WELCOME_PREVIEW_TO?.trim().toLowerCase();
  if (!to || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) return;
  const previewKey = createHash('sha256').update('welcome-hour-v1:' + to).digest('hex');
  const store = app.db.query(welcome);
  const past = await store.findOne({ where: { previewKey }, select: ['id','state','attempts','sentAt'] });
  let id: number;
  if (past) {
    if (reportPrevious) {
      app.log.info('Welcome email preview receipt: ' + past.state + (past.sentAt ? ' at ' + new Date(past.sentAt).toISOString() : ''));
    }
    // The operator can authorize one retry after checking the recipient's inbox.
    const allowedAttempt = Number(process.env.SURF_WELCOME_PREVIEW_RETRY_ATTEMPT ??
      (process.env.SURF_WELCOME_PREVIEW_RETRY_ONCE === 'true' ? '2' : '0'));
    if (past.state !== 'review' || allowedAttempt !== past.attempts + 1 || allowedAttempt > 5) return;
    const claim = await store.updateMany({
      where: { id: past.id, state: 'review', attempts: past.attempts }, data: { state: 'sending', attempts: allowedAttempt },
    });
    if (!claim.count) return;
    id = past.id;
  } else {
    try {
      const row = await store.create({ data: { previewKey, state: 'sending', attempts: 1 } });
      id = row.id;
    } catch (error) {
      if (await store.findOne({ where: { previewKey }, select: ['id'] })) return;
      throw error;
    }
  }
  try {
    await sendWelcome(app, to);
  } catch (error) {
    app.log.error('Welcome email preview failure (' + mailFailure(error) + ')');
    await store.update({ where: { id }, data: { state: 'review' } });
    app.log.error('Welcome email preview requires review by the email operator.');
    return;
  }
  app.log.info('Welcome email preview accepted by the email provider.');
  await store.update({ where: { id }, data: { state: 'sent', sentAt: new Date().toISOString() } });
}

export async function deliverPendingWelcomes({ strapi }: { strapi: Core.Strapi }) {
  const store = strapi.db.query(welcome);
  const now = Date.now();
  const rows = await store.findMany({
    where: {
      customer: { $notNull: true }, state: 'pending', retryAt: { $lte: new Date(now).toISOString() },
      // Also respect the confirmed registration time for rows queued by the previous release.
      createdAt: { $lte: new Date(now - hour).toISOString() },
    },
    orderBy: { retryAt: 'asc' }, limit: 100,
  });
  for (const row of rows) {
    const attempts = row.attempts + 1;
    const claimed = await store.updateMany({
      where: { id: row.id, state: 'pending', attempts: row.attempts },
      data: { state: 'sending', attempts },
    });
    if (!claimed.count) continue;
    try {
      const account = await strapi.db.query('plugin::users-permissions.user').findOne({
        where: { id: row.customer, confirmed: true, blocked: false }, select: ['email'],
      });
      if (!account) {
        await store.update({ where: { id: row.id }, data: { state: 'review' } });
        continue;
      }
      await sendWelcome(strapi, account.email, row.customer);
    } catch (error) {
      strapi.log.error('Welcome email delivery failed (' + mailFailure(error) + ')');
      await store.update({ where: { id: row.id }, data: {
        state: attempts >= 5 || error instanceof UnknownDelivery ? 'review' : 'pending',
        retryAt: new Date(Date.now() + 300000 * attempts).toISOString(),
      } });
      continue;
    }
    await store.update({ where: { id: row.id }, data: { state: 'sent', sentAt: new Date().toISOString() } });
  }
  await deliverConfiguredPreview(strapi);
}

export function scheduleWelcomeDelivery(strapi: Core.Strapi) {
  // The managed host can omit the user cron configuration while still running Strapi's cron service.
  if (process.env.NODE_ENV !== 'production' && !strapi.config.get('server.cron.enabled', false)) return;
  strapi.cron.add({
    customerActivationDelivery: { task: () => deliverActivationMails({ strapi }), options: { rule: '* * * * *' } },
    customerWelcomeDelivery: { task: deliverPendingWelcomes, options: { rule: '* * * * *' } },
  });
  strapi.log.info('Surf email scheduler registered: welcome and test card activation.');
  void retryPilotActivation(strapi).then(() => deliverActivationMails({ strapi })).catch(() => strapi.log.error('Test card activation email queue is unavailable.'));
  if (process.env.SURF_WELCOME_PREVIEW_TO)
    void deliverConfiguredPreview(strapi, true).catch(() => strapi.log.error('Welcome email preview could not read its delivery queue.'));
}
