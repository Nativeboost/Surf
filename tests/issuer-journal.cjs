const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const {
  submitSandbox,
  reconcileSandbox,
} = require('../dist/src/finance/issuers/sandbox');
const {
  operations,
  journalStatus,
  hash,
  dailyLimit,
} = require('../dist/src/finance/issuers/journal');

const api = '/surf-finance/issuer/journal';
const entries = 'api::issuer-entry.issuer-entry';
const key = () => randomBytes(16).toString('hex');
const fund = (cardId, grossCents = 700) => ({
  operationId: key(),
  op: 'fund',
  cardId,
  grossCents,
});

// Runs in the temporary checkout DB after the sandbox submission suite.
module.exports = async (app, { post, original, base }) => {
  const before = global.fetch;
  const env = {
    IZIPAY_SANDBOX_KEY: 'izpk_test_journal',
    SURF_PROVIDER: 'izipay',
    SURF_PROVIDER_MODE: 'sandbox',
    SURF_ISSUER_SANDBOX_COMMANDS: 'true',
    SURF_SANDBOX_DAILY_LIMIT_CENTS: '1000000',
  };
  const saved = Object.fromEntries(
    Object.keys(env).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, env);
  const table = app.db.query(entries);
  const commands = app.db.query(operations);
  const get = () => journalStatus(app);
  try {
    assert.equal((await original(base + api)).status, 401);
    assert.equal((await post(api + '/1/reconcile', {})).status, 401);
    const access = await original(base + '/api/issuer-entries');
    assert.ok([401, 403, 404].includes(access.status));
    for (const uid of [entries, operations]) {
      await assert.rejects(
        app.documents(uid).create({ data: {} }),
        /managed by Surf/,
      );
    }
    const initial = await get();
    assert.equal(initial.reservedCents, 10000);
    assert.equal(initial.creditedGrossCents, 10000);
    assert.equal(initial.creditedNetCents, 9675);
    assert.equal(initial.feeCents, 325);
    assert.equal(initial.pending.length, 1);
    assert.equal(initial.pending[0].canCheck, false);
    await assert.rejects(reconcileSandbox(app, initial.pending[0].id), {
      status: 409,
    });
    const journalCount = await table.count({});
    const pool = initial.reservedCents + initial.creditedGrossCents;
    const setCap = (extra) => {
      process.env.SURF_SANDBOX_DAILY_LIMIT_CENTS = String(pool + extra);
    };
    let writes = 0,
      reads = 0;
    let reply, transfer;
    const ok = (data) =>
      Response.json({ success: true, data: { ...data, sandbox: true } });
    global.fetch = async (url, options) => {
      if (options.method === 'GET') {
        reads++;
        assert.equal(
          url,
          'https://izipay.me/api/v1/topups/' + transfer.topup_id,
        );
        return ok({ ...transfer, ...reply });
      }
      assert.equal(options.method, 'POST');
      writes++;
      const match = /^https:\/\/izipay\.me\/api\/v1\/cards\/(\w+)\/topup$/.exec(
        url,
      );
      transfer = {
        topup_id: 'topup_' + writes,
        card_id: match[1],
        amount_usd: JSON.parse(options.body).amount,
        amount_on_card: null,
        status: 'pending',
      };
      return ok({ ...transfer, ...reply });
    };
    for (const invalid of ['1e6', '1.2', '-10', '', '1000000000']) {
      process.env.SURF_SANDBOX_DAILY_LIMIT_CENTS = invalid;
      assert.throws(dailyLimit, { status: 503 });
    }
    await assert.rejects(submitSandbox(app, fund('invalid')), { status: 503 });
    process.env.SURF_SANDBOX_DAILY_LIMIT_CENTS = '0';
    await assert.rejects(submitSandbox(app, fund('paused')), { status: 409 });
    assert.equal(writes, 0);
    assert.equal(await table.count({}), journalCount);

    setCap(700);
    const candidates = [fund('journal_A'), fund('journal_B')];
    const race = await Promise.allSettled(
      candidates.map((x) => submitSandbox(app, x, 'admin:42')),
    );
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal(race.find((x) => x.status === 'rejected').reason.status, 409);
    const winner = candidates.find((x) => x.cardId === transfer.card_id);
    const retry = candidates.find((x) => x !== winner);
    let report = await get();
    assert.equal(writes, 1);
    assert.equal(report.reservedCents, initial.reservedCents + 700);
    assert.equal(report.availableCents, 0);
    assert.doesNotMatch(
      JSON.stringify(report),
      /journal_A|journal_B|topup_|izpk_|admin:|operationKey|transferKey/,
    );
    const op = report.pending.find((x) => x.canCheck);
    assert.ok(op);
    process.env.SURF_PROVIDER_MODE = 'live';
    await assert.rejects(reconcileSandbox(app, op.id), { status: 403 });
    process.env.SURF_PROVIDER_MODE = 'sandbox';
    process.env.SURF_PROVIDER = 'usdtcryptocard';
    await assert.rejects(reconcileSandbox(app, op.id), { status: 409 });
    process.env.SURF_PROVIDER = 'izipay';
    assert.equal(reads, 0);
    reply = { amount_usd: 6, status: 'failed' };
    await assert.rejects(reconcileSandbox(app, op.id), { status: 409 });
    assert.equal((await get()).availableCents, 0);
    reply = { status: 'failed' };
    process.env.SURF_ISSUER_SANDBOX_COMMANDS = 'false';
    assert.equal((await reconcileSandbox(app, op.id)).state, 'failed');
    assert.equal((await reconcileSandbox(app, op.id)).state, 'failed');
    process.env.SURF_ISSUER_SANDBOX_COMMANDS = 'true';
    assert.equal((await submitSandbox(app, winner)).state, 'failed');
    assert.equal(reads, 2);
    report = await get();
    assert.equal(report.availableCents, 700);
    assert.equal(report.releasedCents, 700);
    assert.equal(writes, 1);
    reply = { status: 'credited', amount_on_card: 6.75 };
    assert.equal((await submitSandbox(app, retry)).state, 'credited');
    assert.equal((await submitSandbox(app, retry)).netCents, 675);
    assert.equal(writes, 2);
    report = await get();
    assert.equal(report.availableCents, 0);
    assert.equal(report.feeCents, initial.feeCents + 25);
    assert.equal(
      report.creditedGrossCents,
      report.creditedNetCents + report.feeCents,
    );
    assert.equal(await table.count({}), journalCount + 4);

    // The same issuer reference cannot discharge another reservation.
    setCap(1400);
    reply = { ...reply, topup_id: transfer.topup_id };
    const conflicting = fund('collision');
    await assert.rejects(submitSandbox(app, conflicting), { status: 409 });
    await assert.rejects(submitSandbox(app, conflicting), { status: 409 });
    assert.equal(writes, 3);
    assert.equal((await get()).availableCents, 0);
    assert.equal(await table.count({}), journalCount + 5);

    // Existing reservations carry over. Completed amounts from the previous
    // UTC day do not consume today's limit.
    const seed = {
      kind: 'reserve',
      utcDay: '2024-01-02',
      grossCents: 800,
      netCents: 0,
      actor: 'ci',
      provider: 'izipay',
    };
    const prior = hash(key());
    await table.create({ data: { ...seed, entryKey: prior } });
    await table.create({
      data: {
        ...seed,
        kind: 'credit',
        entryKey: hash('close:' + prior),
        closesKey: prior,
        netCents: 770,
      },
    });
    report = await get();
    assert.equal(report.creditedGrossCents, initial.creditedGrossCents + 700);
    const open = hash(key());
    await commands.create({
      data: {
        provider: 'izipay',
        operationKey: open,
        commandKind: 'fund',
        fingerprint: hash(key()),
        targetLock: hash(key()),
      },
    });
    await table.create({ data: { ...seed, entryKey: open } });
    setCap(2300);
    assert.equal((await get()).availableCents, 100);

    // Reconcile pre-journal receipts with a GET only, with no new submission.
    const legacy = await commands.create({
      data: {
        operationKey: hash(key()),
        fingerprint: hash(key()),
        provider: 'izipay',
        targetLock: hash('izipay:legacy'),
        receipt: {
          op: 'fund',
          cardId: 'legacy',
          transferId: 'old',
          state: 'pending',
          grossCents: 500,
          netCents: null,
        },
      },
    });
    const oldReport = await get();
    assert.equal(oldReport.legacyLocks, 1);
    const old = oldReport.pending.find((row) => row.id === legacy.id);
    assert.equal(old.grossCents, null);
    assert.equal(old.canCheck, true);
    assert.equal((await get()).availableCents, 0);
    transfer = { card_id: 'legacy', topup_id: 'old', amount_usd: 5 };
    reply = { status: 'failed', amount_on_card: null };
    await reconcileSandbox(app, legacy.id);
    assert.equal((await get()).legacyLocks, 0);
    assert.equal((await get()).availableCents, 100);
    assert.equal(writes, 3);
    console.log(
      'PASS: shared sandbox budget, UTC holds, concurrency, failure release, transfer isolation and GET reconciliation',
    );
  } finally {
    global.fetch = before;
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};
