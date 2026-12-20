const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  managePlans,
  plans,
} = require('../../dist/src/finance/issuers/management');
const {
  blankProfile,
  allowance,
} = require('../../dist/src/finance/issuers/planning');
const {
  providerForProduct,
} = require('../../dist/src/finance/issuers/registry');
const { journalStatus } = require('../../dist/src/finance/issuers/journal');

module.exports = (app) => {
  const flex = 'virtual-card',
    business = 'apple-google-pay';
  const run = (revision, action, data) =>
    managePlans(app(), 'admin:1', { revision, action, data });
  const read = async () => (await managePlans(app(), 'admin:1')).plan;
  const fresh = (name) => ({ ...blankProfile(), name, wallets: true });
  const save = (revision, profile) => run(revision, 'save', profile);

  test('issuer plans are private, strict and separate from adapter routing', async () => {
    const start = await read();
    assert.equal(start.revision, 0);
    assert.equal(start.profiles.length, 0);
    await assert.rejects(
      app()
        .documents(plans)
        .create({
          data: {
            snapshot: start,
            revision: 1,
            actor: 'admin:2',
            action: 'save',
          },
        }),
      /Private issuer/,
    );
    await assert.rejects(app().documents(plans).findMany(), /Private issuer/);
    const a = fresh('North');
    for (const invalid of [
      { ...a, id: 'custom' },
      { ...a, name: ' ' },
      { ...a, name: 'https://invalid.test' },
      { ...a, apiKey: 'abc' },
      { ...a, mode: 'live' },
      { ...a, dailyCents: -1 },
      { ...a, dailyCents: 2.5 },
      { ...a, active: 'true' },
      { ...a, terms: { [flex]: a.terms[flex] } },
      ...[
        { retailBps: 10_000 },
        { costBps: 401 },
        { costBps: '0' },
        { dailyCents: -1 },
        { fixedCents: 0.2 },
        { host: 'example.test' },
      ].map((v) => ({
        ...a,
        terms: { ...a.terms, [business]: { ...a.terms[business], ...v } },
      })),
    ])
      await assert.rejects(save(0, invalid), { status: 400 });
    await assert.rejects(run(0, 'issue', {}), { status: 400 });
    assert.deepEqual(await read(), start);
  });

  test('issuer settings, program assignments and UTC limits remain isolated and versioned', async () => {
    const start = await read();
    const live = [flex, business].map(providerForProduct);
    const before = await journalStatus(app());
    const a = fresh('North');
    a.dailyCents = 19650;
    a.terms[flex].dailyCents = 9850;
    a.terms[business].fixedCents = 25;
    const {
      plan: {
        profiles: [first],
      },
    } = await save(start.revision, a);
    const b = { ...fresh('South'), wallets: false };
    await assert.rejects(save(1, fresh('  nOrtH  ')), { status: 400 });
    const {
      plan: {
        profiles: [, second],
      },
    } = await save(1, b);
    const assign = (revision, f, b) =>
      run(revision, 'assign', { [flex]: f, [business]: b });
    await assert.rejects(assign(2, first.id, second.id), { status: 400 });
    await assert.rejects(assign(2, 'missing', first.id), { status: 400 });
    await assign(2, first.id, first.id);
    await assert.rejects(save(3, { ...first, active: false }), { status: 400 });
    await assert.rejects(save(3, { ...first, wallets: false }), {
      status: 400,
    });
    const operation = { day: start.day, product: flex, customerCents: 10000 };
    const { quote } = await run(3, 'preview', operation);
    assert.deepEqual(
      [
        quote.retailFeeCents,
        quote.netCents,
        quote.feeCents,
        quote.grossCents,
        quote.marginCents,
        quote.fits,
      ],
      [300, 9700, 150, 9850, 150, true],
    );
    assert.equal((await read()).revision, 3);
    const concurrent = await Promise.allSettled([
      run(3, 'record', operation),
      run(3, 'record', operation),
    ]);
    assert.equal(concurrent.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(
      concurrent.find((r) => r.status === 'rejected').reason.status,
      409,
    );
    await assert.rejects(run(4, 'record', operation), { status: 400 });
    const biz = { ...operation, product: business };
    await assert.rejects(run(4, 'preview', { ...biz, customerCents: 100 }), {
      status: 400,
    });
    await assert.rejects(run(4, 'record', { ...biz, day: '2001-12-31' }), {
      status: 409,
    });
    const over = await run(4, 'preview', biz);
    assert.equal(over.quote.retailFeeCents, 350);
    assert.equal(over.quote.feeCents, 225);
    assert.equal(over.quote.remainingCents, 9800);
    assert.equal(over.quote.fits, false);
    await assert.rejects(run(4, 'record', biz), { status: 400 });
    await run(4, 'record', { ...biz, customerCents: 5000 });
    await assign(5, second.id, null);
    await assert.rejects(run(6, 'preview', biz), { status: 400 });
    assert.equal((await run(6, 'preview', operation)).quote.issuer, 'South');
    await save(6, { ...first, name: 'Renamed', dailyCents: 1 });
    await assign(7, first.id, first.id);
    await assert.rejects(run(8, 'record', biz), { status: 400 });
    const plan = await read();
    assert.equal(allowance(plan, plan.profiles[0], flex).usedCents, 14800);
    assert.equal(allowance(plan, plan.profiles[0], business).remainingCents, 0);
    assert.deepEqual([flex, business].map(providerForProduct), live);
    assert.deepEqual(await journalStatus(app()), before);
    const row = await app()
      .db.query(plans)
      .findOne({ where: { revision: 4 } });
    assert.equal(row.actor, 'admin:1');
    assert.equal(row.snapshot.profiles[0].name, 'North');
    assert.equal(row.snapshot.usage[first.id][business], 0);
    // Simulate a previous UTC day without changing the server clock.
    await app()
      .db.query(plans)
      .create({
        data: {
          actor: 'test',
          action: 'fixture',
          revision: 9,
          snapshot: { ...plan, day: '2001-12-31', revision: 9 },
        },
      });
    const next = await read();
    assert.deepEqual(next.usage, {});
    assert.deepEqual(next.assignments, plan.assignments);
    assert.equal(allowance(next, next.profiles[0], business).remainingCents, 1);
  });
};
