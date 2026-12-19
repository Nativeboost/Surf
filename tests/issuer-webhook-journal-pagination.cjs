// Run after Strapi compilation: node --test tests/issuer-webhook-journal-pagination.cjs
// SQLite is in memory; no Strapi startup, credentials or network calls.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { parseJournalQuery, journalSql, journalResult } = require('../dist/src/finance/issuers/webhook-journal-query');
const { journalStates } = require('../dist/src/finance/issuers/journal-status');

test('150 synthetic events: server paging, filters, dates, channel boundaries and sanitized projection', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE surf_webhook_events (id INTEGER PRIMARY KEY, provider TEXT, signature_verified INTEGER, issuer_event_key TEXT, provider_event_id TEXT, event_type TEXT, received_at, issuer_notice TEXT)');
    const insert = db.prepare('INSERT INTO surf_webhook_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
    const fixtures = [];
    for (let i = 1; i <= 150; i++) {
      const channel = i <= 110 ? 'gateway' : i <= 135 ? 'sandbox' : 'local';
      const type = channel === 'sandbox' ? 'card.transaction' : ['payment.confirmed', 'payout.pending', 'payout.completed', 'payout.failed'][i % 4];
      const status = channel === 'sandbox' ? ['pending', 'success', 'failed', 'reversed', null][i % 5] : null;
      const customer = i % 3 ? 'cus_alpha' : 'cus_beta';
      const date = new Date(Date.UTC(2026, 11, 1 + i % 10, 23, 59, 59, 999));
      const id = 'evt_' + i;
      fixtures.push({ i, channel, type, status, customer, date, id });
      insert.run(i, 'izipay-' + channel, 1, channel + ':' + id, id, type, i % 2 ? date.toISOString() : date.getTime(), JSON.stringify({ reference: 'private_reference', journal: { customer, status, last4: '1234', amount: '5.00', currency: 'USD', fee: '0.25', feeCurrency: 'USD' } }));
    }
    // Ineligible rows must never contribute to totals or result sets.
    for (const [id, provider, signature, key] of [[151, 'izipay-gateway', 0, 'unsigned'], [152, 'izipay-gateway', 1, null], [153, 'other', 1, 'other']]) {
      insert.run(id, provider, signature, key, 'evt_ineligible', 'payment.confirmed', '2026-12-05T00:00:00.000Z', '{}');
    }
    const read = (query = {}) => {
      const parsed = parseJournalQuery({ channel: 'gateway', ...query });
      const { sql, bindings } = journalSql(parsed, 'sqlite');
      return journalResult(db.prepare(sql).all(...bindings), parsed);
    };
    for (const size of [20, 50, 100]) {
      const collected = [];
      for (let p = 1; p <= Math.ceil(110 / size); p++) {
        const result = read({ page: String(p), pageSize: String(size) });
        assert.equal(result.pagination.total, 110);
        assert.equal(result.pagination.pageCount, Math.ceil(110 / size));
        collected.push(...result.rows.map(r => r.id));
      }
      assert.deepEqual(collected, fixtures.filter(f => f.channel === 'gateway').reverse().map(f => f.id));
      assert.equal(new Set(collected).size, 110);
    }
    assert.deepEqual(read({ search: 'EVT_1', pageSize: '100' }).rows.map(r => r.id), fixtures.filter(f => f.channel === 'gateway' && f.id.includes('evt_1')).reverse().map(f => f.id));
    assert.equal(read({ search: 'evt_2', pageSize: '100' }).rows.some(r => r.id === 'evt_2'), true);
    assert.equal(read({ search: '%' }).pagination.total, 0);
    assert.equal(read({ search: "' OR 1=1 --" }).pagination.total, 0);
    assert.equal(read({ search: 'private_reference' }).pagination.total, 0);
    assert.equal(read({ channel: 'sandbox' }).pagination.total, 25);
    assert.equal(read({ channel: 'local' }).pagination.total, 15);
    for (const channel of ['gateway','sandbox','local']) {
      for (const label of [...new Set(Object.values(journalStates).map(([, label]) => label)), 'Нет статуса']) {
        const expected = fixtures.filter(f => f.channel === channel && ((journalStates[f.type === 'card.transaction' ? f.status : f.type]?.[1] || 'Нет статуса') === label));
        assert.equal(read({ channel, status: label }).pagination.total, expected.length);
      }
    }
    const combined = { search: 'evt_', customer: 'CUS_ALPHA', event: 'payout.completed', status: 'Выполнена', from: '2026-12-04', to: '2026-12-08', pageSize: '100' };
    const result = read(combined);
    const expected = fixtures.filter(f => f.channel === 'gateway' && f.customer === 'cus_alpha' && f.type === 'payout.completed' && f.date >= new Date('2026-12-04') && f.date < new Date('2026-12-09')).reverse();
    assert.ok(expected.length > 0);
    assert.deepEqual(result.rows.map(r => r.id), expected.map(f => f.id));
    assert.equal(result.pagination.total, expected.length);
    const out = read({ page: '999' });
    assert.equal(out.pagination.total, 110);
    assert.deepEqual(out.rows, []);
    assert.equal(read({ from: '2026-12-11' }).pagination.total, 0);
    assert.doesNotMatch(JSON.stringify(result), /private_reference|issuer_notice|issuer_event_key/);
    assert.equal(result.rows[0].last4, '1234');
    assert.equal(result.rows[0].fee, '0.25');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM surf_webhook_events').get().n, 153);
  } finally { db.close(); }
});

test('strict query validation and PostgreSQL parameterization', () => {
  for (const patch of [
    { channel: 'unknown' }, { channel: '__proto__' }, { page: '0' },
    { page: ['1','2'] }, { pageSize: '1000' }, { page: '1.5' }, { status: 'unknown' },
    { from: '2026-02-30' }, { from: '2026-12-15', to: '2026-12-14' },
    { provider: 'izipay-local' }, { search: 'x'.repeat(129) },
  ]) assert.throws(() => parseJournalQuery({ channel: 'gateway', ...patch }));
  const parsed = parseJournalQuery({ channel: 'sandbox', search: "' OR 1=1 --", customer: 'cus_alpha', status: 'Выполнена', to: '2026-12-19' });
  const { sql, bindings } = journalSql(parsed, 'postgres');
  assert.match(sql, /issuer_notice::jsonb/);
  assert.match(sql, /CAST\(\? AS timestamptz\)/);
  assert.equal(bindings[0], 'izipay-sandbox');
  assert.equal(bindings[1], true);
  assert.ok(bindings.includes('2026-12-20T00:00:00.000Z'));
  assert.ok(!sql.includes(parsed.search));
  assert.equal((sql.match(/\?/g) || []).length, bindings.length);
});
