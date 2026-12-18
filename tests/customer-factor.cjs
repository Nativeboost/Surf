const assert = require('node:assert/strict');
const { TOTP } = require('otpauth');

module.exports = async function checkFactor({
  app,
  auth,
  post,
  mail,
  login,
  base,
  original,
}) {
  const email = 'factor@example.test';
  const initial = await login(email);
  const me = (jwt) =>
    original(base + '/api/users/me', {
      headers: { Authorization: 'Bearer ' + jwt },
    });
  const manage = (jwt, path, body = {}) =>
    post('/api/auth/two-factor/' + path, body, {
      Authorization: 'Bearer ' + jwt,
    });
  assert.equal((await (await me(initial)).json()).twoFactorEnabled, false);
  assert.equal((await manage('invalid', 'request')).status, 401);
  const start = await manage(initial, 'request');
  assert.equal(start.status, 200);
  const { challenge } = await start.json();
  const setup = await manage(initial, 'setup', {
    challenge,
    emailCode: mail.get(email),
  });
  assert.equal(setup.status, 200);
  const { uri, secret, version, backups } = await setup.json();
  assert.ok(uri.startsWith('otpauth://totp/'));
  const token = new TOTP({ secret });
  const code = token.generate();
  const enabled = await manage(initial, 'enable', { version, code });
  assert.equal(enabled.status, 200);
  const row = await app.db
    .query('api::customer-factor.customer-factor')
    .findOne({});
  assert.ok(row.enabled);
  assert.ok(
    !JSON.stringify(row).includes(secret) &&
      !JSON.stringify(row).includes(backups[0]),
  );
  assert.equal((await me(initial)).status, 401);
  const password = require('node:crypto').randomBytes(24).toString('hex');
  await app
    .plugin('users-permissions')
    .service('user')
    .edit(row.customer, { password });
  const local = await post('/api/auth/local', { identifier: email, password });
  assert.equal(local.status, 403);
  assert.equal(local.headers.get('set-cookie'), null);
  assert.equal((await local.json()).code, 'use_email_login');
  const sessions = app.sessionManager('users-permissions');
  const alternate = await sessions.generateRefreshToken(
    String(row.customer),
    undefined,
    { type: 'refresh' },
  );
  const access = await sessions.generateAccessToken(alternate.token);
  assert.equal((await me(access.token)).status, 401);
  const expireWindow = () =>
    app.db.query('api::email-challenge.email-challenge').updateMany({
      where: { challengeKey: { $notNull: true } },
      data: { issued: Date.now() - 61000 },
    });
  async function first() {
    await expireWindow();
    const challenge = (await (await auth('request', { email })).json())
      .challenge;
    const res = await auth('verify', {
      challenge,
      email,
      code: mail.get(email),
    });
    assert.equal(res.headers.get('set-cookie'), null);
    const result = await res.json();
    assert.equal(result.secondFactor, true);
    assert.ok(!result.jwt);
    return result.challenge;
  }
  const second = (challenge, code) =>
    auth('second', { email, challenge, code });
  const ticket = await first();
  assert.equal((await second(ticket, code)).status, 401);
  for (let i = 0; i < 4; i++)
    assert.equal((await second(ticket, 'ffffffffffffffff')).status, 401);
  assert.equal((await second(ticket, backups[0])).status, 401);
  await app.db
    .query('api::customer-factor.customer-factor')
    .update({ where: { id: row.id }, data: { lockedUntil: 0 } });
  const backup = await second(ticket, backups[0]);
  assert.equal(backup.status, 200);
  assert.equal((await second(ticket, backups[1])).status, 401);
  const refreshed = await post(
    '/api/auth/refresh',
    {},
    { cookie: backup.headers.get('set-cookie').split(';')[0] },
  );
  const jwt = (await refreshed.json()).jwt;
  assert.equal((await (await me(jwt)).json()).twoFactorEnabled, true);
  const another = await first();
  assert.equal((await second(another, backups[0])).status, 401);
  const nextCode = token.generate({ timestamp: Date.now() + 30000 });
  assert.equal((await second(another, nextCode)).status, 200);
  await expireWindow();
  const disable = await (await manage(jwt, 'request')).json();
  const done = await manage(jwt, 'disable', {
    challenge: disable.challenge,
    emailCode: mail.get(email),
    code: backups[1],
  });
  assert.equal(done.status, 200);
  assert.equal((await me(jwt)).status, 401);
  console.log(
    'PASS: enrollment, session revocation, TOTP, replay, one-time recovery, refresh and disable',
  );
};
