const { test } = require('node:test');
const assert = require('node:assert/strict');
const mainnet = require('../dist/src/finance/tron-mainnet');
const { checkLiveDeposit } = require('../dist/src/finance/live-deposit');

const now = Date.UTC(2026, 0, 1, 12);
const transfer = { id: 'fixture-transfer', index: 0, units: 1000000n, at: now };

const cases = [
  { title: 'exactly 1 USDT at the deadline', transfers: [transfer], expected: 'received' },
  { title: 'underpayment', transfers: [{ ...transfer, units: 900000n }], expected: 'review' },
  { title: 'overpayment', transfers: [{ ...transfer, units: 1000001n }], expected: 'review' },
  { title: 'two half payments', transfers: ['first', 'second'].map(id => ({ ...transfer, id, units: 500000n })), expected: 'review' },
  { title: 'payment one millisecond late', transfers: [{ ...transfer, at: now + 1 }], expected: 'review' },
  { title: 'incomplete transfer history', transfers: [transfer], overflow: true, expected: 'review' },
  { title: 'unpaid at deadline', transfers: [], expected: 'expired' },
  { title: 'unpaid before deadline', transfers: [], deadline: now + 1000, expected: null },
  { title: 'timely payment found after expiry', transfers: [transfer], state: 'expired', expected: 'received' },
  { title: 'another worker already claimed the check', transfers: [transfer], claimed: false, expected: null },
];

for (const scenario of cases) {
  test('live deposit: ' + scenario.title, async t => {
    const oldKey = process.env.TATUM_API_KEY;
    process.env.TATUM_API_KEY = 'unit-test';
    t.after(() => {
      if (oldKey === undefined) delete process.env.TATUM_API_KEY;
      else process.env.TATUM_API_KEY = oldKey;
    });
    t.mock.method(Date, 'now', () => now);
    const lookup = t.mock.method(mainnet, 'mainnetTransfers', async () => ({
      transfers: scenario.transfers, overflow: scenario.overflow ?? false,
    }));
    const writes = [];
    const journal=[];
    const app = { db: { transaction: async fn=>fn({}), query: uid => ({
      findOne: async ()=>({reference:'fixture',...writes.at(-1)}),
      create: async ({data})=>{assert.equal(uid,'api::payment-event.payment-event');journal.push(data)},
      updateMany: async ({ data }) => {
        writes.push(data);
        return { count: scenario.claimed === false ? 0 : 1 };
      },
    }) } };
    await checkLiveDeposit(app, {
      id: 1, address: 'order-address', paymentState: scenario.state ?? 'awaiting', totalCents: 100,
      openedAt: new Date(now - 60000).toISOString(),
      expiresAt: new Date(scenario.deadline ?? now).toISOString(),
    });
    assert.deepEqual(journal.map(e=>e.eventKind),scenario.expected?[scenario.expected==='received'?'accepted':scenario.expected]:[]);
    assert.equal(lookup.mock.callCount(), scenario.claimed === false ? 0 : 1);
    assert.deepEqual(writes.slice(1).map(write => write.paymentState), scenario.expected ? [scenario.expected] : []);
    if (scenario.expected === 'received') {
      assert.match(writes[1].activationNoticeId, /^[0-9a-f-]{36}$/);
      assert.ok(writes[1].activationNotifyAt instanceof Date);
      assert.equal(writes[1].sweepState, 'waiting');
      assert.equal(writes[1].receivedUnits, '1000000');
      assert.equal(writes[1].txId, transfer.id);
    }
    if (scenario.expected === 'review') {
      assert.equal(writes[1].activationNotifyAt, undefined);
      assert.equal(writes[1].sweepState, null);
      assert.equal(writes[1].issuerState, 'not_requested');
    }
  });
}

test('Tatum mainnet reader fails closed on missing key, invalid history and pagination',async t=>{
  const previous=process.env.TATUM_API_KEY;
  t.after(()=>{if(previous===undefined)delete process.env.TATUM_API_KEY;else process.env.TATUM_API_KEY=previous});
  let result={error:'unavailable'};
  const mock=t.mock.method(global,'fetch',async()=>Response.json(result));
  delete process.env.TATUM_API_KEY;
  await assert.rejects(mainnet.transferHistory('fixture',0),/key unavailable/);
  assert.equal(mock.mock.callCount(),0);
  process.env.TATUM_API_KEY='fixture';
  await assert.rejects(mainnet.transferHistory('fixture',0),/Invalid Tatum history/);
  result={transactions:[{transaction_id:'bad'}]};
  await assert.rejects(mainnet.transferHistory('fixture',0),/Invalid Tatum transaction/);
  result={transactions:[],next:'page2'};
  assert.equal((await mainnet.transferHistory('fixture',0)).overflow,true);
});
