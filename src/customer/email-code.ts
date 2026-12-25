import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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

export function emailCodeSignupEnabled(email?: string) {
  const pilot = process.env.SURF_PAID_PILOT_EMAIL;
  if (pilot !== undefined) {
    const invited = emailIdentity(pilot);
    return invited !== null && (email === undefined || invited === email);
  }
  return (process.env.SURF_EMAIL_OTP_SIGNUP_ENABLED ?? 'true') === 'true';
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
  deliver: (to: string, code: string, expiresAt: number) => Promise<void>,
  purpose?: string,
) {
  const now = Date.now();
  const scope = purpose ? hash(app, 'scoped-email', email, purpose) : hash(app, 'email', email);
  const store = app.db.query(uid);
  const issued = await app.db.transaction(async ({ trx }) => {
    // Serialize reservations for the shared hourly mail budget and the resend window.
    if (app.db.dialect.client === 'postgres')
      await trx.raw('select pg_advisory_xact_lock(1735082350, 1)');
    await store.deleteMany({ where: { expires: { $lt: now } } });
    const prior = await store.findOne({ where: { scope } });
    // Only the server can derive the emailed code from the public nonce. Resends
    // share one expiry and attempt budget, including across separate browsers.
    const canReuse =
      prior?.digest &&
      prior.attempts < 5 &&
      Number(prior.expires) > now &&
      /^v2:[0-9a-f]{48}$/.test(prior.challengeKey);
    const challenge = canReuse
      ? prior.challengeKey.slice(3)
      : randomBytes(24).toString('hex');
    const expiresAt = canReuse ? Number(prior.expires) : now + 10 * 60_000;
    const retryAt = Number(prior?.issued || 0) + 60_000;
    if (retryAt > now)
      return canReuse
        ? { challenge, expiresAt, retryAt, send: false, fresh: false }
        : null;
    const window = String(Math.floor(now / hour));
    const counters = [
      ['global', 500],
      ['ip:' + ip, 20],
      ['email:' + email, 5],
    ] as const;
    // Read all quota buckets once under the reservation lock.
    const buckets = counters.map(([key, limit]) => ({
      scope: hash(app, 'quota', window, key), limit,
    }));
    const rows = await store.findMany({
      where: { scope: { $in: buckets.map(bucket => bucket.scope) } },
      select: ['id', 'scope', 'attempts'],
    });
    const reservations = buckets.map(bucket => ({
      ...bucket, row: rows.find(row => row.scope === bucket.scope),
    }));
    if (reservations.some(({ row, limit }) => row && row.attempts >= limit)) return null;
    for (const { scope, row } of reservations) {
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
    if (canReuse) {
      await store.update({ where: { id: prior.id }, data: { issued: now } });
    } else {
      const digest = hash(
        app,
        scope,
        challenge,
        mailCode(app, scope, challenge),
      );
      const data = {
        scope,
        digest,
        challengeKey: 'v2:' + challenge,
        attempts: 0,
        issued: now,
        expires: expiresAt,
      };
      if (prior) await store.update({ where: { id: prior.id }, data });
      else await store.create({ data });
    }
    return {
      challenge,
      expiresAt,
      retryAt: now + 60_000,
      send: true,
      fresh: !canReuse,
    };
  });
  if (!issued) return null;
  const { challenge, expiresAt, retryAt, send, fresh } = issued;
  if (send) {
    try {
      await deliver(email, mailCode(app, scope, challenge), expiresAt);
    } catch {
      // A resend failure must not invalidate the code already delivered.
      if (fresh)
        await store.updateMany({
          where: { scope, challengeKey: 'v2:' + challenge },
          data: { digest: null, issued: 0 },
        });
      throw new Error('Email delivery unavailable');
    }
  }
  return { challenge, expiresAt, retryAt, sent: send };
}

function mailCode(app: Core.Strapi, scope: string, challenge: string) {
  const secret = hash(app, 'mail-code', scope, challenge);
  return (parseInt(secret.slice(0, 12), 16) % 1000000)
    .toString()
    .padStart(6, '0');
}

async function consumeCode(
  app: Core.Strapi,
  email: string,
  challenge: string,
  code: string,
  purpose?: string,
) {
  const scope = purpose ? hash(app, 'scoped-email', email, purpose) : hash(app, 'email', email);
  const store = app.db.query(uid);
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('select pg_advisory_xact_lock(1735082350, 1)');
    const entry = await store.findOne({ where: { scope } });
    // Accept pre-deployment challenges for the rest of their original lifetime.
    if (
      !entry ||
      (entry.challengeKey !== 'v2:' + challenge &&
        entry.challengeKey !== hash(app, scope, challenge))
    )
      return 'request_new_code' as const;
    if (
      !entry.digest ||
      entry.attempts >= 5 ||
      Number(entry.expires) <= Date.now()
    )
      return 'request_new_code' as const;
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
    if (!claimed.count || (!valid && entry.attempts + 1 >= 5))
      return 'request_new_code' as const;
    if (!valid) return 'incorrect_code' as const;
    return 'verified' as const;
  });
}

export function redeemCardCode(app: Core.Strapi, email: string, challenge: string, code: string, purpose: string) {
  return consumeCode(app, email, challenge, code, purpose);
}

export async function redeemCode(app: Core.Strapi, email: string, challenge: string, code: string) {
  return app.db.transaction(async () => {
    const state = await consumeCode(app, email, challenge, code);
    if (state !== 'verified') return state;
    const accounts = app.db.query(users);
    const matches = await accounts.findMany({
      where: {
        $or: [{ email: { $eqi: email } }, { username: { $eqi: email } }],
      },
      limit: 2,
    });
    if (matches.length > 1) return 'account_unavailable' as const;
    const account = matches[0];
    if (account) {
      if (
        account.blocked ||
        account.provider !== 'local' ||
        account.email.toLowerCase() !== email
      )
        return 'account_unavailable' as const;
      if (!account.confirmed) {
        if (process.env.SURF_PAID_PILOT_EMAIL !== undefined && !emailCodeSignupEnabled(email))
          return 'registration_unavailable' as const;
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
        await queueWelcome(app, account.id);
      }
      return account.id;
    }
    // The local password registration switch belongs to /auth/local/register.
    // At this point a single-use code has established ownership of the email.
    if (!emailCodeSignupEnabled(email)) return 'registration_unavailable' as const;
    const role = await app.db
      .query('plugin::users-permissions.role')
      .findOne({ where: { type: 'authenticated' } });
    if (!role) throw new Error('Customer registration role is unavailable');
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
    await queueWelcome(app, created.id);
    return created.id;
  });
}
