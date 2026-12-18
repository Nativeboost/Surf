// Run after npm run build. All messages are intercepted, and the database is temporary.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const tmp = mkdtempSync(path.join(tmpdir(), 'surf-welcome-'));
const secret = () => randomBytes(32).toString('hex');
Object.assign(process.env, {
  NODE_ENV: 'production', DATABASE_CLIENT: 'sqlite',
  DATABASE_FILENAME: path.join(tmp, 'test.db'), HOST: '127.0.0.1', PORT: '0',
  APP_KEYS: secret() + ',' + secret(), ADMIN_JWT_SECRET: secret(),
  API_TOKEN_SALT: secret(), TRANSFER_TOKEN_SALT: secret(), JWT_SECRET: secret(),
  ENCRYPTION_KEY: secret(), STRAPI_TELEMETRY_DISABLED: 'true',
});
const { createStrapi } = require('@strapi/core');
const { queueWelcome, deliverPendingWelcomes } = require('../dist/src/customer/welcome');
const start = () => createStrapi({ appDir: process.cwd(), distDir: path.resolve('dist') }).load();
async function run() {
  delete process.env.SURF_WELCOME_PREVIEW_TO;
  let app = await start();
  const messages = [];
  const realClock = Date.now;
  function intercept() {
    app.plugin('email').service('email').send = async (message) => {
      assert.match(message.to, /@example\.test$/);
      messages.push(message);
    };
  }
  try {
    intercept();
    assert.ok(app.config.get('middlewares').includes('global::card-activation-mail'));
    process.env.SURF_WELCOME_PREVIEW_TO = 'preview@example.test';
    assert.equal(app.cron.jobs.filter(job => job.name === 'customerWelcomeDelivery').length, 1);
    const account = await app.db.query('plugin::users-permissions.user').create({
      data: { email: 'first@example.test', username: 'first', provider: 'local', confirmed: true },
    });
    const outbox = () => app.db.query('api::customer-welcome.customer-welcome');
    await queueWelcome(app, account.id);
    const row = await outbox().findOne({ where: { customer: account.id } });
    assert.ok(Math.abs(+new Date(row.retryAt) - +new Date(row.createdAt) - 3600000) < 2000);
    await queueWelcome(app, account.id);
    assert.equal(await outbox().count({ where: { customer: account.id } }), 1);
    Date.now = () => +new Date(row.createdAt) + 3599000;
    await deliverPendingWelcomes({ strapi: app });
    assert.deepEqual(messages.map(m => m.to), ['preview@example.test']);
    assert.equal(messages[0].subject, 'Welcome to Surf Card');
    assert.ok(!messages[0].html.includes('Customer ID:'));
    Date.now = realClock;
    await app.destroy();
    delete process.env.SURF_WELCOME_PREVIEW_TO;
    app = await start();
    intercept();
    process.env.SURF_WELCOME_PREVIEW_TO = 'preview@example.test';
    Date.now = () => +new Date(row.createdAt) + 3601000;
    await deliverPendingWelcomes({ strapi: app });
    await deliverPendingWelcomes({ strapi: app });
    assert.deepEqual(messages.map(m => m.to), ['preview@example.test', 'first@example.test']);
    const sent = messages[1];
    assert.equal(sent.subject, 'Welcome to Surf Card');
    assert.ok(sent.html.includes('Customer ID: surf-account-' + account.id));
    assert.ok(sent.html.includes('https://api.surf.cards/email/welcome/party-popper.png'));
    assert.doesNotMatch(sent.html, /Spotify|24\.90/i);
    assert.match(sent.html, /You registered an hour ago/);
    assert.match(sent.html, /name="color-scheme" content="light only"/);
    assert.match(sent.html, /services-arc\.png/);
    assert.match(sent.html, /Gmail, Canva, Slack/);
    assert.ok(sent.html.includes('href="https://surf.cards/dashboard/cards"'));
    assert.equal(await outbox().count({ where: { state: 'sent' } }), 2);
    const sample = await outbox().findOne({ where: { previewKey: { $notNull: true } } });
    await outbox().update({ where: { id: sample.id }, data: { state: 'review', attempts: 1, sentAt: null } });
    await deliverPendingWelcomes({ strapi: app });
    assert.equal(messages.length, 2);
    process.env.SURF_WELCOME_PREVIEW_RETRY_ONCE = 'true';
    await Promise.all([deliverPendingWelcomes({ strapi: app }), deliverPendingWelcomes({ strapi: app })]);
    await deliverPendingWelcomes({ strapi: app });
    assert.equal(messages.length, 3);
    assert.equal((await outbox().findOne({ where: { id: sample.id } })).attempts, 2);
    delete process.env.SURF_WELCOME_PREVIEW_RETRY_ONCE;
    console.log('PASS: private preview once, no customer email at 59:59, one after 60:00 across restart, light canvas and brand arc and checkout link.');
  } finally {
    Date.now = realClock;
    await app.destroy();
    rmSync(tmp, { recursive: true, force: true });
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
