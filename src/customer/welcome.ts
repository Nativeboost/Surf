import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Core } from '@strapi/strapi';

const welcome = 'api::customer-welcome.customer-welcome';
export const customerId = (id: number) => 'surf-account-' + id;

// Called inside the verification transaction, under the same lock as account creation.
export async function queueWelcome(app: Core.Strapi, id: number) {
  const store = app.db.query(welcome);
  if (!(await store.findOne({ where: { customer: id } })))
    await store.create({
      data: {
        customer: id,
        state: 'pending',
        attempts: 0,
        retryAt: new Date().toISOString(),
      },
    });
}

export async function deliverWelcome(app: Core.Strapi, id: number) {
  const store = app.db.query(welcome);
  const row = await store.findOne({
    where: {
      customer: id,
      state: 'pending',
      retryAt: { $lte: new Date().toISOString() },
    },
  });
  if (!row) return;
  const account = await app.db
    .query('plugin::users-permissions.user')
    .findOne({
      where: { id, confirmed: true, blocked: false },
      select: ['email'],
    });
  if (!account) return;
  const attempts = row.attempts + 1;
  const claimed = await store.updateMany({
    where: { id: row.id, state: 'pending', attempts: row.attempts },
    data: { state: 'sending', attempts },
  });
  if (claimed.count !== 1) return;
  try {
    const template = await readFile(join(app.dirs.static.public, 'email', 'welcome.html'), 'utf8');
    const reference = customerId(id);
    await app
      .plugin('email')
      .service('email')
      .send({
        to: account.email,
        subject: 'Welcome to Surf Card',
        html: template.replace('<!--customer-id-->', '<br>Customer ID: ' + reference),
        text: 'Welcome to Surf Card! Your email is verified.\n\nIssue My Card: https://surf.cards/dashboard/cards\n\nSign in with this email to see your cards. Your customer ID is ' + reference + '.',
      });
  } catch {
    await store.updateMany({
      where: { id: row.id, state: 'sending' },
      data: {
        state: attempts >= 5 ? 'review' : 'pending',
        retryAt: new Date(Date.now() + 300000 * attempts).toISOString(),
      },
    });
    return;
  }
  // If recording acceptance fails, keep the claim for review instead of sending another welcome.
  await store.updateMany({
    where: { id: row.id, state: 'sending' },
    data: { state: 'sent', sentAt: new Date().toISOString() },
  });
}

export async function deliverPendingWelcomes({
  strapi,
}: {
  strapi: Core.Strapi;
}) {
  const rows = await strapi.db
    .query(welcome)
    .findMany({
      where: { state: 'pending', retryAt: { $lte: new Date().toISOString() } },
      orderBy: { retryAt: 'asc' },
      limit: 10,
    });
  for (const row of rows) await deliverWelcome(strapi, row.customer);
}

export function scheduleWelcomeDelivery(strapi: Core.Strapi) {
  if (!strapi.config.get('server.cron.enabled', false)) return;
  strapi.cron.add({
    customerWelcomeDelivery: {
      task: deliverPendingWelcomes,
      options: { rule: '*/5 * * * *' },
    },
  });
}
