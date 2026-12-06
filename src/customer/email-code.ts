import {
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { queueWelcome } from './welcome';
import type { Core } from '@strapi/strapi';

const uid = 'api::email-challenge.email-challenge';
const hour = 3600_000;
const users = 'plugin::users-permissions.user';

function hash(app: Core.Strapi, ...parts: string[]) {
  return createHmac('sha256', app.config.get<string[]>('server.app.keys')[0])
    .update(JSON.stringify(['customer-email-code-v1', ...parts]))
    .digest('hex');
}

export function emailIdentity(value: unknown) {
  if (
    typeof value !== 'string' ||
    value.length > 254 ||
    /[\s\x00-\x1f\x7f]/.test(value)
  )
    return null;
  const email = value.toLowerCase();
  if (
    !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(
      email,
    )
  )
    return null;
  const [local, domain] = email.split('@');
  return local.startsWith('.') ||
    local.endsWith('.') ||
    local.includes('..') ||
    domain
      .split('.')
      .some(
        (part) =>
          part.startsWith('-') || part.endsWith('-') || part.length > 63,
      )
    ? null
    : email;
}

export async function issueCode(
  app: Core.Strapi,
  email: string,
  ip: string,
  deliver: (to: string, code: string) => Promise<void>,
) {
  const now = Date.now();
  const challenge = randomBytes(24).toString('hex');
  const code = randomInt(1000000).toString().padStart(6, '0');
  const scope = hash(app, 'email', email);
  const digest = hash(app, scope, challenge, code);
  const store = app.db.query(uid);
  const issued = await app.db.transaction(async ({ trx }) => {
    // Serialize reservations for the shared hourly mail budget and the resend window.
    if (app.db.dialect.client === 'postgres')
      await trx.raw('select pg_advisory_xact_lock(1735082350, 1)');
    await store.deleteMany({ where: { expires: { $lt: now } } });
    const prior = await store.findOne({ where: { scope } });
    if (prior && now - Number(prior.issued) < 60_000) return false;
    const window = String(Math.floor(now / hour));
    const counters = [
      ['global', 500],
      ['ip:' + ip, 20],
      ['email:' + email, 5],
    ] as const;
    for (const [key, limit] of counters) {
      const bucket = hash(app, 'quota', window, key);
      const count = await store.findOne({ where: { scope: bucket } });
      if (count && count.attempts >= limit) return false;
    }
    for (const [key] of counters) {
      const scope = hash(app, 'quota', window, key);
      const row = await store.findOne({ where: { scope } });
      if (row)
        await store.update({
          where: { id: row.id },
          data: { attempts: row.attempts + 1 },
        });
      else
        await store.create({
          data: {
            scope,
            issued: now,
            expires: (Number(window) + 1) * hour,
            attempts: 1,
          },
        });
    }
    const data = {
      scope,
      digest,
      challengeKey: hash(app, scope, challenge),
      attempts: 0,
      issued: now,
      expires: now + 10 * 60_000,
    };
    if (prior) await store.update({ where: { id: prior.id }, data });
    else await store.create({ data });
    return true;
  });
  if (!issued) return null;
  try {
    await deliver(email, code);
  } catch {
    await store.updateMany({
      where: { scope, digest },
      data: { digest: null },
    });
    throw new Error('Email delivery unavailable');
  }
  return challenge;
}

export async function redeemCode(
  app: Core.Strapi,
  email: string,
  challenge: string,
  code: string,
) {
  const scope = hash(app, 'email', email);
  const store = app.db.query(uid);
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('select pg_advisory_xact_lock(1735082350, 1)');
    const entry = await store.findOne({ where: { scope } });
    if (
      !entry?.digest ||
      entry.challengeKey !== hash(app, scope, challenge) ||
      entry.attempts >= 5 ||
      Number(entry.expires) <= Date.now()
    )
      return null;
    const valid = timingSafeEqual(
      Buffer.from(hash(app, scope, challenge, code)),
      Buffer.from(entry.digest),
    );
    // The conditional write also protects attempts/consumption if another request races.
    const claimed = await store.updateMany({
      where: { id: entry.id, attempts: entry.attempts, digest: entry.digest },
      data: {
        attempts: entry.attempts + 1,
        ...(valid ? { digest: null } : {}),
      },
    });
    if (!valid || !claimed.count) return null;
    const accounts = app.db.query(users);
    const matches = await accounts.findMany({
      where: {
        $or: [{ email: { $eqi: email } }, { username: { $eqi: email } }],
      },
      limit: 2,
    });
    if (matches.length > 1) return null;
    const account = matches[0];
    if (account) {
      if (
        account.blocked ||
        account.provider !== 'local' ||
        account.email.toLowerCase() !== email
      )
        return null;
      if (!account.confirmed) {
        // A pre-registered, unverified password must never retain access to a verified mailbox.
        await app
          .sessionManager('users-permissions')
          .invalidateRefreshToken(String(account.id));
        await accounts.update({
          where: { id: account.id },
          data: {
            confirmed: true,
            password: null,
            confirmationToken: null,
            resetPasswordToken: null,
          },
        });
      }
      if (!account.confirmed || !account.password) await queueWelcome(app,account.id);
      return account.id;
    }
    const settings = (await app
      .store({ type: 'plugin', name: 'users-permissions' })
      .get({ key: 'advanced' })) as {
      allow_register: boolean;
      default_role: string;
    };
    if (!settings?.allow_register) return null;
    const role = await app.db
      .query('plugin::users-permissions.role')
      .findOne({ where: { type: settings.default_role } });
    if (!role) return null;
    const created = await accounts.create({
      data: {
        username: email,
        email,
        provider: 'local',
        role: role.id,
        confirmed: true,
        blocked: false,
      },
    });
    await queueWelcome(app,created.id);
    return created.id;
  });
}
