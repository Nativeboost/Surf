// Start this file in its own test process. No HTTP server, provider clients,
// .env files or existing databases are needed. Install guards before Strapi.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdtempSync, rmSync } = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const dir = mkdtempSync(path.join(tmpdir(), 'surf-programs-'));
const secret = () => randomBytes(32).toString('hex');
const opId = () => randomBytes(16).toString('hex');
process.env = {
  NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT,
  SURF_OFFLINE_TESTS: 'true',
  NODE_ENV: 'production',
  ENV_PATH: path.join(dir, 'unused.env'),
  DATABASE_CLIENT: 'sqlite',
  DATABASE_FILENAME: path.relative(
    process.cwd(),
    path.join(dir, 'programs.db'),
  ),
  APP_KEYS: secret() + ',' + secret(),
  ADMIN_JWT_SECRET: secret(),
  API_TOKEN_SALT: secret(),
  TRANSFER_TOKEN_SALT: secret(),
  JWT_SECRET: secret(),
  ENCRYPTION_KEY: secret(),
  HOST: '127.0.0.1',
  PORT: '0',
  PUBLIC_URL: 'http://localhost:1337',
  STRAPI_TELEMETRY_DISABLED: 'true',
  SURF_PROVIDER_MODE: 'sandbox',
  SURF_ISSUER_SANDBOX_COMMANDS: 'true',
  SURF_SANDBOX_DAILY_LIMIT_CENTS: '1000000',
};
const attempts = [];
const deny = (name) => () => {
  attempts.push(name);
  throw Error('Network disabled in offline issuer tests');
};
global.fetch = deny('fetch');
require('node:net').Socket.prototype.connect = deny('socket');
require('node:dgram').createSocket = deny('udp');
for (const mod of ['node:dns', 'node:dns/promises']) {
  const api = require(mod);
  for (const name of Object.keys(api).filter((k) =>
    /^(lookup|resolve|reverse)/.test(k),
  ))
    api[name] = deny('dns');
}

const {
  fixture,
  decimalAck,
  minorAck,
} = require('../../dist/tests/issuer-kit/profiles');
const {
  programSandbox,
  submitSandbox,
  reconcileSandbox,
} = require('../../dist/src/finance/issuers/sandbox');
const {
  programScope,
  quoteLoad,
} = require('../../dist/src/finance/issuers/program');
const {
  operations,
  journalStatus,
  hash,
} = require('../../dist/src/finance/issuers/journal');
const {
  readReport,
  issuerCatalog,
} = require('../../dist/src/finance/issuers/reports');
const {
  adapterFor,
  providerForProduct,
  sandboxWebhook,
} = require('../../dist/src/finance/issuers/registry');
const { mainnets } = require('../../dist/src/finance/custody');
const entries = 'api::issuer-entry.issuer-entry';
let app;
async function boot() {
  app = await require('@strapi/core')
    .createStrapi({ appDir: process.cwd(), distDir: path.resolve('dist') })
    .load();
}
before(boot);
after(async () => {
  if (app) await app.destroy();
  rmSync(dir, { recursive: true, force: true });
  assert.deepEqual(attempts, [], 'unexpected network access');
});

const names = ['test-decimal', 'test-minor'];
const issue = (program) => ({
  op: 'issue',
  product: program.product,
  operationId: opId(),
});
const fund = (cardId, customerCents = 10000) => ({
  op: 'fund',
  customerCents,
  cardId,
  operationId: opId(),
});
function source(program, request) {
  const match = {
    txId: secret(),
    transferIndex: 0,
    address: 'T' + 'A'.repeat(33),
    receivedUnits: String(request.customerCents * 10000),
  };
  return {
    ...match,
    cardId: request.cardId,
    programKey: programScope(program).programKey,
    network: 'TRON',
    asset: 'USDT',
    contract: mainnets.TRON.tokens.USDT,
    confirmed: true,
    amlStatus: 'clear',
    sanctions: false,
    otherFlags: false,
    amlDetails: {
      ...match,
      units: match.receivedUnits,
      uid: 'synthetic',
      threshold: 60,
      score: 0.599,
    },
  };
}
const row = (request) =>
  app.db.query(operations).findOne({
    where: { operationKey: hash('surf:sandbox:' + request.operationId) },
  });
async function setup(name) {
  const sim = fixture(name, opId());
  const session = programSandbox(app, sim.program);
  const card = await session.submit(issue(sim.program));
  const request = fund(card.cardId);
  const proof = source(sim.program, request);
  return { ...sim, session, card, request, proof };
}

test('no fixture in customer, admin, sandbox HTTP or webhook registries', async () => {
  for (const id of names) {
    assert(!issuerCatalog().issuers.some((x) => x.id === id));
    process.env.SURF_PROVIDER = id;
    process.env.SURF_FLEX_ISSUER = id;
    process.env.SURF_BUSINESS_ISSUER = id;
    try {
      for (const mode of ['live', 'sandbox'])
        assert.throws(() => adapterFor(id, mode));
      for (const product of ['virtual-card', 'apple-google-pay'])
        assert.throws(() => providerForProduct(product));
      assert.equal(sandboxWebhook(id), null);
      await assert.rejects(
        submitSandbox(app, issue(fixture(id, 'a').program)),
        /Unknown card provider/,
      );
    } finally {
      delete process.env.SURF_PROVIDER;
      delete process.env.SURF_FLEX_ISSUER;
      delete process.env.SURF_BUSINESS_ISSUER;
    }
  }
});

test('Decimal load acknowledgement is pending. Malformed wire formats fail closed', () => {
  const data = {
    creditUsd: 32,
    chargeUsd: 1.25,
    debitUsd: 33.25,
    transferRef: 'transfer_A',
    cardRef: 'A',
    cvv: 'private',
  };
  const parse = (edit) =>
    decimalAck({ accepted: true, data: { ...data, ...edit } }, 'A');
  assert.deepEqual(parse({}), {
    op: 'fund',
    cardId: 'A',
    transferId: 'transfer_A',
    grossCents: 3325,
    netCents: 3200,
    state: 'pending',
  });
  for (const x of [
    { cardRef: 'B' },
    { transferRef: '' },
    { chargeUsd: 1.251 },
    { creditUsd: 8, debitUsd: 9.25 },
    { debitUsd: 32 },
    { creditUsd: '32' },
  ])
    assert.throws(() => parse(x));
  const sample = {
    result: 'accepted',
    test: true,
    card: 'B',
    transfer: 'id',
    currency: 'USD',
    debit: 2500,
    credit: 2400,
    commission: 100,
  };
  for (const x of [
    { test: false },
    { debit: 2.5 },
    { credit: 0 },
    { currency: 'EUR' },
    { commission: -1 },
    { card: 'A' },
    { result: 'other' },
  ])
    assert.throws(() => minorAck({ ...sample, ...x }, 'B'));
});

test('quotes preserve the exact card credit across three fee bases, reject unprofitable or malformed loads', () => {
  const t = fixture('test-decimal', 'x').program.tariff;
  assert.deepEqual(quoteLoad(10000, t), {
    version: 'fixture_v1',
    customerCents: 10000,
    retailFeeCents: 400,
    netCents: 9600,
    grossCents: 9802,
    feeCents: 202,
    marginCents: 198,
  });
  assert.equal(quoteLoad(10000, { ...t, basis: 'gross' }).grossCents, 9810);
  for (const basis of ['credit', 'gross', 'deduct']) {
    for (const amount of [1120, 1234, 2500, 5501, 60057, 1000000]) {
      const q = quoteLoad(amount, { ...t, basis });
      assert.equal(q.grossCents + q.marginCents, amount);
      assert.equal(q.netCents + q.feeCents, q.grossCents);
      assert.equal(q.netCents + q.retailFeeCents, amount);
      if (basis === 'deduct') {
        const net = (x) =>
          x - Math.floor((x * t.costBps + 5000) / 10000) - t.fixedCents;
        assert.equal(net(q.grossCents), q.netCents);
        assert(net(q.grossCents - 1) < q.netCents);
      }
    }
    assert.throws(() => quoteLoad(10000, { ...t, basis, costBps: 500 }));
  }
  for (const amt of [null, 1.2, 0, 1000, 1000001])
    assert.throws(() => quoteLoad(amt, t));
  for (const x of [
    { basis: 'other' },
    { costBps: NaN },
    { fixedCents: -1 },
    { minimumNetCents: 0 },
  ])
    assert.throws(() => quoteLoad(10000, { ...t, ...x }));
});

for (const name of names) {
  test(
    name +
      ' / issue, reports, freeze and unfreeze, funding, status, statement, replay',
    async () => {
      const sim = fixture(name, opId());
      const { program, calls } = sim,
        { adapter } = program,
        session = programSandbox(app, program);
      const first = issue(program),
        card = await session.submit(first);
      assert.deepEqual(await session.submit(first), card);
      assert.equal(calls.posts, 1);
      assert.equal((await readReport(adapter, 'bins')).data[0].id, program.bin);
      assert.equal((await readReport(adapter, 'balance')).data.balance, 10000);
      await assert.rejects(adapter.inspect({}), /No cardholder/);
      for (const op of ['freeze', 'unfreeze']) {
        const cmd = { op, cardId: card.cardId, operationId: opId() };
        const result = await session.submit(cmd);
        assert.deepEqual(await session.submit(cmd), result);
        assert.equal(
          (await readReport(adapter, 'cards')).data[0].status,
          op === 'freeze' ? 'frozen' : 'active',
        );
      }
      const initial = await journalStatus(app);
      const request = fund(card.cardId),
        proof = source(program, request);
      sim.fault.premature = true;
      const ack = await session.submit(request, proof);
      assert.equal(ack.state, 'pending');
      const stored = await row(request),
        plan = stored.fundingPlan;
      assert.equal(plan.netCents, 9600);
      assert.equal(ack.grossCents, plan.grossCents);
      assert.equal(
        (await journalStatus(app)).reservedCents,
        initial.reservedCents + ack.grossCents,
      );
      assert.equal((await readReport(adapter, 'cards')).data[0].balance, 0);
      assert.doesNotMatch(
        JSON.stringify(stored),
        /synthetic|@example|private|TAAAAA|receivedUnits/,
      );
      assert(!JSON.stringify(stored).includes(proof.txId));
      await assert.rejects(
        session.submit(
          { ...request, customerCents: 9999 },
          source(program, fund(card.cardId, 9999)),
        ),
        { status: 409 },
      );
      await assert.rejects(reconcileSandbox(app, stored.id), { status: 409 });
      sim.settle(ack.transferId, 'review');
      assert.equal((await session.submit(request, proof)).state, 'review');
      sim.settle(ack.transferId);
      const changed = programSandbox(app, {
        ...program,
        tariff: { ...program.tariff, version: 'new', retailBps: 500 },
      });
      const settled = await changed.reconcile(stored.id);
      assert.equal(settled.state, 'credited');
      assert.equal(settled.netCents, 9600);
      assert.deepEqual(await session.submit(request, proof), settled);
      assert.deepEqual(await changed.reconcile(stored.id), settled);
      assert.equal(calls.posts, 4);
      assert.equal((await row(request)).fundingPlan.version, 'fixture_v1');
      const totals = await journalStatus(app);
      assert.equal(totals.reservedCents, initial.reservedCents);
      assert.equal(totals.feeCents - initial.feeCents, plan.feeCents);
      assert.equal(totals.creditedNetCents - initial.creditedNetCents, 9600);
      assert.equal((await readReport(adapter, 'cards')).data[0].balance, 96);
      assert.equal(
        (await readReport(adapter, 'balance')).data.balance,
        (1000000 - plan.grossCents) / 100,
      );
      const tx = (await readReport(adapter, 'transactions', card.cardId)).data;
      assert.equal(tx.length, 1);
      assert.equal(tx[0].amount, 96);
      assert.equal(
        await app.db
          .query(entries)
          .count({ where: { closesKey: stored.operationKey } }),
        1,
      );
    },
  );

  test(
    name + ' / missing, forged and high-risk deposit evidence cannot dispatch',
    async () => {
      const { program, session, request, proof, calls } = await setup(name);
      const aml = proof.amlDetails;
      const bad = [
        { confirmed: false },
        { sanctions: undefined },
        { sanctions: true, amlDetails: { ...aml, score: 0 } },
        { otherFlags: true },
        { otherFlags: null },
        { amlStatus: null },
        { amlStatus: 'pending' },
        { amlDetails: null },
        { programKey: 'wrong' },
        { cardId: 'other' },
        { network: 'NILE' },
        { asset: 'USDC' },
        { contract: 'bad' },
        { receivedUnits: '99990000' },
        { txId: secret() },
        { transferIndex: 1 },
        { address: 'wrong' },
        ...[
          { score: 0.6 },
          { score: NaN },
          { score: -1 },
          { threshold: 90 },
          { uid: '' },
          { reason: 'mixer' },
          { txId: secret() },
          { units: '0' },
          { transferIndex: 3 },
          { address: 'other' },
        ].map((edit) => ({ amlDetails: { ...aml, ...edit } })),
      ];
      await assert.rejects(session.submit({ ...request, ...proof }), {
        status: 403,
      });
      for (const edit of bad)
        await assert.rejects(session.submit(request, { ...proof, ...edit }), {
          status: 403,
        });
      assert.equal(await row(request), null);
      assert.equal(calls.posts, 1);
      assert.equal(
        program.product,
        name === 'test-decimal' ? 'virtual-card' : 'apple-google-pay',
      );
    },
  );
}

test('Business requires both wallets, sandbox mode, explicit enablement and exact program', async () => {
  const { program, calls } = fixture('test-minor', opId());
  for (const edit of [
    { applePay: false },
    { googlePay: false },
    { googlePay: undefined },
  ])
    await assert.rejects(
      programSandbox(app, { ...program, ...edit }).submit(issue(program)),
      { status: 403 },
    );
  const session = programSandbox(app, program);
  await assert.rejects(
    session.submit({ ...issue(program), product: 'virtual-card' }),
    { status: 409 },
  );
  for (const key of ['SURF_PROVIDER_MODE', 'SURF_ISSUER_SANDBOX_COMMANDS']) {
    const value = process.env[key];
    process.env[key] = key.endsWith('MODE') ? 'live' : 'false';
    try {
      await assert.rejects(session.submit(issue(program)), { status: 403 });
    } finally {
      process.env[key] = value;
    }
  }
  assert.equal(calls.posts, 0);
  assert.throws(() =>
    programSandbox(app, {
      ...program,
      adapter: { ...program.adapter, mode: 'live' },
    }),
  );
});

test('each source event funds at most once across issuers. Two logs in the same transaction stay distinct', async () => {
  const a = await setup('test-decimal'),
    b = await setup('test-minor');
  const ack = await a.session.submit(a.request, a.proof);
  a.settle(ack.transferId);
  await a.session.submit(a.request, a.proof);
  // Same external card ID and transfer ID are legitimate at a different issuer.
  assert.equal(b.card.cardId, a.card.cardId);
  const same = { ...a.proof, programKey: b.proof.programKey };
  await assert.rejects(b.session.submit(b.request, same), { status: 409 });
  assert.equal(b.calls.posts, 1);
  assert.equal(await row(b.request), null);
  const other = {
    ...same,
    transferIndex: 1,
    amlDetails: { ...same.amlDetails, transferIndex: 1 },
  };
  const next = await b.session.submit(b.request, other);
  assert.equal(next.transferId, ack.transferId);
  b.settle(next.transferId);
  assert.equal((await b.session.submit(b.request, other)).state, 'credited');
  const req = fund(b.card.cardId);
  await assert.rejects(b.session.submit(req, other), { status: 409 });
  assert.equal(b.calls.posts, 2);
});

test('different program, BIN, account and duplicate IDs cannot borrow the original binding', async () => {
  const sim = await setup('test-decimal');
  const another = fixture('test-decimal', opId());
  const candidates = [
    another.program,
    { ...sim.program, bin: '900008' },
    {
      ...sim.program,
      product: 'apple-google-pay',
      applePay: true,
      googlePay: true,
    },
  ];
  for (const p of candidates) {
    const s = programSandbox(app, p);
    await assert.rejects(s.submit(sim.request, source(p, sim.request)), {
      status: 409,
    });
  }
  const ack = await sim.session.submit(sim.request, sim.proof);
  const pending = await row(sim.request);
  for (const p of candidates)
    await assert.rejects(programSandbox(app, p).reconcile(pending.id), {
      status: 409,
    });
  const second = programSandbox(app, another.program);
  const card = await second.submit(issue(another.program));
  const dup = { ...sim.request, cardId: card.cardId };
  await assert.rejects(second.submit(dup, source(another.program, dup)), {
    status: 409,
  });
  assert.equal(another.calls.posts, 1);
  sim.settle(ack.transferId);
  assert.equal((await sim.session.reconcile(pending.id)).state, 'credited');
});

for (const name of names) {
  test(
    name + ' / status and an independent statement must agree before a credit',
    async () => {
      const sim = await setup(name);
      const { request, proof, session, program, calls } = sim;
      const ack = await session.submit(request, proof);
      const stored = await row(request);
      sim.settle(ack.transferId);
      const expected = sim.statements.get(ack.transferId);
      const read = program.adapter.statement;
      const cases = [
        null,
        ...[
          { issuer: 'other' },
          { account: 'other' },
          { environment: 'live' },
          { currency: 'EUR' },
          { operationKey: secret() },
          { transferId: 'other' },
          { cardId: 'card_B' },
          { state: 'failed' },
          { debitCents: 0 },
          { feeCents: 0 },
          { creditCents: 1 },
        ].map((edit) => ({ ...expected, ...edit })),
      ];
      for (const line of cases) {
        program.adapter.statement = async () => line;
        await assert.rejects(session.reconcile(stored.id), { status: 409 });
      }
      program.adapter.statement = read;
      const status = program.adapter.fundingStatus;
      for (const patch of [
        { grossCents: 1 },
        { netCents: 1 },
        { transferId: 'other' },
        { cardId: 'other' },
        { op: 'issue' },
      ]) {
        program.adapter.fundingStatus = async (...args) => ({
          ...(await status(...args)),
          ...patch,
        });
        await assert.rejects(session.reconcile(stored.id), { status: 409 });
      }
      assert((await row(request)).targetLock);
      assert.equal(
        await app.db
          .query(entries)
          .count({ where: { closesKey: stored.operationKey } }),
        0,
      );
      program.adapter.fundingStatus = status;
      const race = await Promise.allSettled([
        session.reconcile(stored.id),
        session.reconcile(stored.id),
      ]);
      assert(
        race.some(
          (x) => x.status === 'fulfilled' && x.value.state === 'credited',
        ),
      );
      assert.equal(
        await app.db
          .query(entries)
          .count({ where: { closesKey: stored.operationKey } }),
        1,
      );
      assert.equal(calls.posts, 2);
    },
  );
  test(
    name +
      ' / a partial charge or contradictory failure neither releases nor retries',
    async () => {
      const sim = await setup(name);
      const { session, request, proof, program } = sim;
      const pre = await journalStatus(app);
      const ack = await session.submit(request, proof),
        stored = await row(request);
      sim.settle(ack.transferId, 'failed');
      const line = sim.statements.get(ack.transferId);
      const status = sim.transfers.get(ack.transferId).receipt;
      for (const field of ['creditCents', 'feeCents', 'debitCents']) {
        line[field] = 1;
        await assert.rejects(session.reconcile(stored.id), { status: 409 });
        line[field] = 0;
      }
      status.netCents = 1;
      await assert.rejects(session.reconcile(stored.id), { status: 409 });
      status.netCents = null;
      assert.equal(
        (await journalStatus(app)).reservedCents,
        pre.reservedCents + ack.grossCents,
      );
      assert.equal((await session.reconcile(stored.id)).state, 'failed');
      assert.equal((await session.submit(request, proof)).state, 'failed');
      assert.equal((await journalStatus(app)).reservedCents, pre.reservedCents);
      assert.equal(
        (await journalStatus(app)).releasedCents,
        pre.releasedCents + ack.grossCents,
      );
      assert.equal(sim.calls.posts, 2);
    },
  );
}

test('parallel operations compete for one daily budget. Denial rolls back the operation and source key', async () => {
  const a = await setup('test-decimal'),
    b = await setup('test-minor');
  const pre = await journalStatus(app);
  const pool = pre.limitCents - pre.availableCents;
  process.env.SURF_SANDBOX_DAILY_LIMIT_CENTS = String(pool + 10000);
  try {
    const race = await Promise.allSettled(
      [a, b].map((x) => x.session.submit(x.request, x.proof)),
    );
    assert.equal(race.filter((x) => x.status === 'fulfilled').length, 1);
    const i = race.findIndex((x) => x.status === 'fulfilled'),
      winner = [a, b][i],
      retry = [b, a][i];
    assert.equal(race[1 - i].reason.status, 409);
    assert.equal(winner.calls.posts + retry.calls.posts, 3);
    assert.equal(await row(retry.request), null);
    winner.settle(race[i].value.transferId, 'failed');
    await winner.session.submit(winner.request, winner.proof);
    const ack = await retry.session.submit(retry.request, retry.proof);
    retry.settle(ack.transferId);
    await retry.session.submit(retry.request, retry.proof);
  } finally {
    process.env.SURF_SANDBOX_DAILY_LIMIT_CENTS = String(pre.limitCents);
  }
});

test('issuer exposure covers multiple accounts and survives a new UTC day while daily throughput resets', async () => {
  const a = await setup('test-minor');
  const table = app.db.metadata.get(entries).tableName;
  const prior =
    (
      await app.db
        .connection(table)
        .where('provider', 'like', 'sandbox:test-minor:%')
        .where('kind', 'credit')
        .sum({ net: 'net_cents' })
        .first()
    ).net || 0;
  const maxExposureCents = Number(prior) + 19000;
  const session = programSandbox(app, { ...a.program, maxExposureCents });
  const ack = await session.submit(a.request, a.proof);
  a.settle(ack.transferId);
  await session.submit(a.request, a.proof);
  const stored = await row(a.request),
    before = await journalStatus(app);
  // Age both rows in the disposable DB to avoid changing the process clock.
  await app.db
    .connection(table)
    .whereIn('entry_key', [
      stored.operationKey,
      hash('close:' + stored.operationKey),
    ])
    .update({ utc_day: '2024-01-01' });
  const after = await journalStatus(app);
  assert.equal(after.availableCents - before.availableCents, ack.grossCents);
  const req = fund(a.card.cardId);
  await assert.rejects(
    session.submit(req, source(a.program, req)),
    /exposure limit/,
  );
  assert.equal(await row(req), null);
  assert.equal(a.calls.posts, 2);
  const other = await setup('test-minor');
  const second = programSandbox(app, { ...other.program, maxExposureCents });
  await assert.rejects(
    second.submit(other.request, other.proof),
    /exposure limit/,
  );
  assert.equal(other.calls.posts, 1);
});

test('lost response across Strapi restart. Only a verified lookup can bind an unknown ID, even during pause', async () => {
  const sim = await setup('test-decimal');
  const { request, proof, program, session, calls } = sim;
  sim.fault.timeout = true;
  await assert.rejects(session.submit(request, proof), { status: 409 });
  const lost = await row(request);
  assert(lost.targetLock && !lost.receipt);
  const before = await journalStatus(app);
  await app.destroy();
  app = undefined;
  await boot();
  const restored = programSandbox(app, program);
  assert.equal((await journalStatus(app)).reservedCents, before.reservedCents);
  await assert.rejects(restored.submit(request, proof), { status: 409 });
  const again = fund(request.cardId);
  await assert.rejects(restored.submit(again, source(program, again)), {
    status: 409,
  });
  assert.equal(calls.posts, 2);
  const find = program.adapter.findTransfer;
  for (const patch of [
    null,
    { issuer: 'other' },
    { operationKey: secret() },
    { cardId: 'wrong' },
    { account: 'other' },
    { environment: 'live' },
  ]) {
    program.adapter.findTransfer = async (key) =>
      patch ? { ...(await find(key)), ...patch } : null;
    await assert.rejects(restored.reconcile(lost.id), { status: 409 });
  }
  assert.equal((await row(request)).receipt, null);
  program.adapter.findTransfer = find;
  sim.settle('load_1');
  process.env.SURF_ISSUER_SANDBOX_COMMANDS = 'false';
  try {
    await assert.rejects(restored.submit(again, source(program, again)), {
      status: 403,
    });
    assert.equal((await restored.reconcile(lost.id)).state, 'credited');
    assert.equal((await restored.reconcile(lost.id)).state, 'credited');
    assert.equal(calls.posts, 2);
    assert.equal(calls.statuses, 1);
  } finally {
    process.env.SURF_ISSUER_SANDBOX_COMMANDS = 'true';
  }
});

test('synthetic signed notices are account-scoped, replay-safe and cannot settle a load', async () => {
  const { receiveNotice } = require('../../dist/src/finance/issuers/inbox');
  const { createHmac, timingSafeEqual } = require('node:crypto');
  const store = app.db.query('api::webhook-event.webhook-event');
  const initial = await store.count({});
  for (const name of names) {
    const sim = await setup(name);
    const { request, proof, session, program } = sim;
    const ack = await session.submit(request, proof);
    const stored = await row(request);
    const before = await journalStatus(app);
    const key = secret();
    const namespace = programScope(program).provider;
    const sign = (raw) => createHmac('sha256', key).update(raw).digest();
    // Test-only protocol. No assumption about a partner's signing algorithm.
    const channel = {
      namespace,
      verify(raw, header) {
        const signature = Buffer.from(header('signature'), 'hex');
        assert(timingSafeEqual(signature, sign(raw)));
        const { id, cardId, transferId, time, scope } = JSON.parse(raw);
        assert.equal(scope, namespace);
        assert(
          Number.isSafeInteger(time) && Math.abs(Date.now() - time) < 300000,
        );
        return {
          id,
          type: 'load.event',
          details: {
            kind: 'funding',
            cardId,
            transferId,
            created: Math.floor(time / 1000),
          },
        };
      },
    };
    const packet = {
      id: 'event1',
      time: Date.now(),
      scope: namespace,
      transferId: ack.transferId,
      cardId: request.cardId,
      opaque: 'never_store',
    };
    const send = (edit = {}, spoof = false) => {
      const raw = Buffer.from(JSON.stringify({ ...packet, ...edit }));
      return receiveNotice(app, channel, raw, () =>
        (spoof ? Buffer.alloc(32) : sign(raw)).toString('hex'),
      );
    };
    assert.equal(await send({}, true), 401);
    assert.equal(await send({ scope: 'wrong' }), 401);
    assert.equal(await send({ time: 1 }), 401);
    assert.equal(await send({ opaque: 'a'.repeat(65537) }), 413);
    assert.equal(await send(), 204);
    assert.equal(await send(), 204);
    assert.equal(await send({ transferId: 'changed' }), 409);
    const event = await store.findOne({ where: { provider: namespace } });
    assert.equal(event.signatureVerified, true);
    assert(!JSON.stringify(event).includes('never_store'));
    assert.equal(
      (await journalStatus(app)).reservedCents,
      before.reservedCents,
    );
    assert.equal((await row(request)).receipt.state, 'pending');
    sim.settle(ack.transferId);
    assert.equal((await session.reconcile(stored.id)).state, 'credited');
    assert.equal(await send(), 204);
    assert.equal((await row(request)).receipt.state, 'credited');
  }
  assert.equal(await store.count({}), initial + 2);
});

test('simultaneous attempts to spend the same transfer on two cards produce one reservation and one submission', async () => {
  const { session, program, request, proof, calls, settle } =
    await setup('test-minor');
  const second = await session.submit(issue(program));
  const b = fund(second.cardId);
  const pair = [
    [request, proof],
    [b, { ...proof, cardId: second.cardId }],
  ];
  const race = await Promise.allSettled(
    pair.map((args) => session.submit(...args)),
  );
  const i = race.findIndex((r) => r.status === 'fulfilled');
  assert(i >= 0);
  assert.equal(race[1 - i].reason.status, 409);
  assert.equal(calls.posts, 3);
  assert.equal(await row(pair[1 - i][0]), null);
  settle(race[i].value.transferId);
  assert.equal((await session.submit(...pair[i])).state, 'credited');
});

test('full account reconciliation spans pages, detects omissions, duplicates, cursor loops and drift', async () => {
  const { auditFunding } = require('../../dist/src/finance/issuers/audit');
  const { session, program, card, settle, statements } =
    await setup('test-minor');
  for (let n = 0; n < 8; n++) {
    const cmd = fund(card.cardId);
    const evidence = source(program, cmd);
    const ack = await session.submit(cmd, evidence);
    settle(ack.transferId, n === 7 ? 'failed' : 'credited');
    await session.submit(cmd, evidence);
  }
  const adapter = program.adapter;
  assert.equal((await readReport(adapter, 'transactions')).data.length, 5);
  const lines = [...statements.values()];
  const first = {
    snapshot: 'snapshot_1',
    lines: lines.slice(0, 4),
    next: 'p2',
  };
  const last = { snapshot: 'snapshot_1', lines: lines.slice(4), next: null };
  const audit = (edit) =>
    auditFunding(app, program, async (cursor) =>
      cursor ? { ...last, ...edit } : first,
    );
  const result = await audit({});
  assert.equal(result.total, 8);
  assert.equal(result.failed, 1);
  assert.equal(result.creditCents, 7 * 9600);
  assert.equal(
    result.debitCents,
    1000000 - Math.round((await adapter.balance()).balance * 100),
  );
  assert.equal(result.debitCents, result.feeCents + result.creditCents);
  const wrong = (edit) => [
    ...last.lines.slice(0, 3),
    { ...last.lines[3], ...edit },
  ];
  for (const edit of [
    { lines: lines.slice(5) },
    { lines: lines.slice(3) },
    { next: 'p2' },
    { snapshot: 'changed' },
    { lines: wrong({ account: 'other' }) },
    { lines: wrong({ feeCents: 100 }) },
    { lines: wrong({ operationKey: secret() }) },
  ])
    await assert.rejects(audit(edit), { status: 409 });
  assert.deepEqual(await audit({}), result);
});

test('a sandbox-only registration cannot be selected for customer routing or implicitly enable writes', async () => {
  const {
    registration,
    cardRoute,
  } = require('../../dist/src/finance/issuers/registry');
  const def = registration('izipay');
  const saved = { ...def };
  try {
    // Exercise the absence of live capability using a temporary definition in
    // this test process. The two candidate IDs never enter the registry.
    delete def.live;
    delete def.allowAdminTestCommands;
    process.env.SURF_PROVIDER = 'izipay';
    const view = issuerCatalog().issuers.find((x) => x.id === 'izipay');
    assert.deepEqual(view.modes, ['sandbox']);
    assert.equal(view.testCommandsSupported, false);
    assert.equal(view.testCommandsEnabled, false);
    assert.throws(() => adapterFor('izipay', 'live'));
    assert.throws(() =>
      cardRoute({ issuerProvider: 'izipay', issuerCardId: 'izipay:card_A' }),
    );
    await assert.rejects(
      submitSandbox(app, {
        operationId: opId(),
        op: 'issue',
        product: 'virtual-card',
      }),
      { status: 403 },
    );
    process.env.SURF_FLEX_ISSUER = 'izipay';
    assert.throws(() => providerForProduct('virtual-card'));
    assert.equal(
      cardRoute({ issuerCardId: 'card_A' }).provider,
      'usdtcryptocard',
    );
  } finally {
    Object.assign(def, saved);
    delete process.env.SURF_FLEX_ISSUER;
    delete process.env.SURF_PROVIDER;
  }
});

test('an adapter cannot change accounts under an active program binding', async () => {
  const sim = await setup('test-minor');
  sim.program.adapter.account = 'switched';
  await assert.rejects(sim.session.submit(sim.request, sim.proof), {
    status: 409,
  });
  assert.equal(sim.calls.posts, 1);
  assert.equal(await row(sim.request), null);
});

require('./management.cjs')(() => app);
