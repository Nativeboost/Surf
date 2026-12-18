import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import type { Core } from '@strapi/strapi';
import { issueCode, redeemCardCode } from './email-code';
import { sendLifecycleMail } from './lifecycle-mail';

const factors = 'api::customer-factor.customer-factor';
const users = 'plugin::users-permissions.user';
const minute = 60_000;
const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
type App = Core.Strapi;
type Factor = {
  id: number;
  customer: number;
  enabled: boolean;
  versionKey: string;
  sealed: string;
  backups: string[];
  lastStep: string;
  ticket: string;
  expires: string;
  failures: number;
  lockedUntil: string;
};
const lookup = (app: App, customer: number): Promise<Factor | null> =>
  app.db.query(factors).findOne({ where: { customer } });

function key(customer: number) {
  const master = process.env.ENCRYPTION_KEY;
  if (!master || Buffer.byteLength(master) < 32)
    throw Error('2FA encryption key unavailable');
  return Buffer.from(
    hkdfSync('sha256', master, 'surf-totp-v1', String(customer), 32),
  );
}

function seal(customer: number, secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(customer), iv);
  return Buffer.concat([
    iv,
    cipher.update(secret),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}

function open(row: Factor) {
  const raw = Buffer.from(row.sealed, 'base64');
  const cipher = createDecipheriv(
    'aes-256-gcm',
    key(row.customer),
    raw.subarray(0, 12),
  );
  cipher.setAuthTag(raw.subarray(-16));
  return Buffer.concat([
    cipher.update(raw.subarray(12, -16)),
    cipher.final(),
  ]).toString();
}

// Shared across login, recovery and changes to prevent concurrent code reuse.
async function lockFactor(app: App, customer: number) {
  if (app.db.dialect.client === 'postgres') {
    await app.db.transaction(async ({ trx }) => {
      await trx.raw('select pg_advisory_xact_lock(1735082351, ?)', [customer]);
    });
  }
  return lookup(app, customer);
}

async function accept(
  app: App,
  row: Factor,
  code: unknown,
  allowBackup: boolean,
) {
  const now = Date.now();
  if (typeof code !== 'string' || Number(row.lockedUntil) > now) return false;
  const delta = /^\d{6}$/.test(code)
    ? new TOTP({ secret: open(row) }).validate({
        token: code,
        timestamp: now,
        window: 1,
      })
    : null;
  const step = Math.floor(now / 30000) + (delta ?? 0);
  const backup =
    allowBackup && /^[a-f0-9]{16}$/i.test(code)
      ? digest(code.toLowerCase())
      : '';
  const validBackup = row.backups.includes(backup);
  const valid = validBackup || (delta !== null && step > Number(row.lastStep));
  const failures = valid ? 0 : row.failures + 1;
  await app.db.query(factors).update({
    where: { id: row.id },
    data: {
      failures: failures >= 5 ? 0 : failures,
      lockedUntil: failures >= 5 ? now + 15 * minute : 0,
      ...(validBackup
        ? { backups: row.backups.filter((hash) => hash !== backup) }
        : valid
          ? { lastStep: step }
          : {}),
    },
  });
  return valid;
}

// Called in the same transaction as email verification and session creation.
export async function beginLogin(
  app: App,
  id: number,
): Promise<{ id: number } | { challenge: string; expiresAt: number }> {
  const row = await lockFactor(app, id);
  if (!row?.enabled) return { id };
  const challenge = randomBytes(24).toString('hex');
  const expiresAt = Date.now() + 5 * minute;
  await app.db.query(factors).update({
    where: { id: row.id },
    data: { ticket: digest(challenge), expires: expiresAt },
  });
  return { challenge, expiresAt };
}

export async function completeLogin(
  app: App,
  email: string,
  challenge: string,
  code: string,
) {
  const ticket = digest(challenge);
  const found = await app.db.query(factors).findOne({ where: { ticket } });
  if (!found) return 'request_new_code' as const;
  const row = await lockFactor(app, found.customer);
  if (
    !row?.enabled ||
    row.ticket !== ticket ||
    Number(row.expires) <= Date.now()
  )
    return 'request_new_code' as const;
  const user = await app.db
    .query(users)
    .findOne({ where: { id: row.customer } });
  if (!user?.confirmed || user.blocked || user.email.toLowerCase() !== email)
    return 'request_new_code' as const;
  if (!(await accept(app, row, code, true))) return 'invalid_factor' as const;
  await app.db
    .query(factors)
    .update({ where: { id: row.id }, data: { ticket: null, expires: 0 } });
  return { id: row.customer, version: row.versionKey };
}

// Session metadata is set only by the server and preserved on refresh rotation.
export async function factorSession(app: App, token: string) {
  const result = app
    .sessionManager('users-permissions')
    .validateAccessToken(token);
  if (!result.isValid) return null;
  const id = Number(result.payload.userId);
  const row = await lookup(app, id);
  if (row) {
    const session = await app.db.query('admin::session').findOne({
      where: {
        sessionId: result.payload.sessionId,
        origin: 'users-permissions',
        userId: String(id),
      },
    });
    if (
      !session ||
      +new Date(session.expiresAt) <= Date.now() ||
      (row.enabled &&
        (!row.versionKey || session.metadata?.surfFactor !== row.versionKey))
    )
      return false;
  }
  return { id, enabled: Boolean(row?.enabled) };
}

type Input = {
  code?: string;
  challenge?: string;
  emailCode?: string;
  version?: string;
};
export async function manageFactor(
  app: App,
  id: number,
  action: string,
  input: Input,
  ip: string,
) {
  const user = await app.db.query(users).findOne({ where: { id } });
  if (!user?.confirmed || user.blocked || user.provider !== 'local')
    return null;
  const email = user.email.toLowerCase();
  const purpose =
    'two-factor:' + id + ':' + ((await lookup(app, id))?.versionKey ?? 'new');
  if (action === 'request') {
    key(id);
    return issueCode(
      app,
      email,
      ip,
      async (to, code) => {
        const text =
          code +
          ' is your Surf Card security code to change two-factor authentication. It expires in 10 minutes. Never share it.';
        await sendLifecycleMail(
          app,
          {
            to,
            subject: 'Surf Card security code',
            text,
            html: '<p>' + text + '</p>',
          },
          'sign-in',
        );
      },
      purpose,
    );
  }
  return app.db.transaction(async () => {
    if (action !== 'enable') {
      const { challenge, emailCode } = input;
      if (
        typeof challenge !== 'string' ||
        !/^[a-f0-9]{48}$/.test(challenge) ||
        typeof emailCode !== 'string' ||
        !/^\d{6}$/.test(emailCode) ||
        (await redeemCardCode(app, email, challenge, emailCode, purpose)) !==
          'verified'
      )
        return null;
    }
    const row = await lockFactor(app, id);
    const store = app.db.query(factors);
    if (action === 'setup' && !row?.enabled) {
      const secret = new Secret({ size: 20 });
      const version = randomBytes(16).toString('hex');
      const backups = Array.from({ length: 8 }, () =>
        randomBytes(8).toString('hex'),
      );
      const data = {
        customer: id,
        enabled: false,
        sealed: seal(id, secret.base32),
        versionKey: version,
        expires: Date.now() + 10 * minute,
        lastStep: 0,
        backups: backups.map(digest),
        failures: 0,
        lockedUntil: 0,
      };
      if (row) await store.update({ where: { id: row.id }, data });
      else await store.create({ data });
      const uri = new TOTP({
        issuer: 'Surf Card',
        label: email,
        secret,
      }).toString();
      return { version, uri, secret: secret.base32, backups };
    }
    if (!row) return null;
    if (
      action === 'enable' &&
      !row.enabled &&
      row.sealed &&
      row.versionKey === input.version &&
      Number(row.expires) > Date.now() &&
      (await accept(app, row, input.code, false))
    ) {
      await store.update({
        where: { id: row.id },
        data: { enabled: true, expires: 0 },
      });
    } else if (
      action === 'disable' &&
      row.enabled &&
      (await accept(app, row, input.code, true))
    ) {
      await store.update({
        where: { id: row.id },
        data: {
          enabled: false,
          versionKey: null,
          sealed: null,
          backups: [],
          ticket: null,
          expires: 0,
        },
      });
    } else return null;
    await app
      .sessionManager('users-permissions')
      .invalidateRefreshToken(String(id));
    return { enabled: action === 'enable' };
  });
}
