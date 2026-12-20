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
      let cursor;
      for (let p = 1; p <= Math.ceil(110 / size); p++) {
        const result = read({ page: String(p), pageSize: String(size), ...(cursor ? { cursor } : {}) });
        assert.equal(result.pagination.total, 110);
        assert.equal(result.pagination.pageCount, Math.ceil(110 / size));
        collected.push(...result.rows.map(r => r.id));
        cursor = result.pagination.nextCursor;
        assert.equal(Boolean(cursor), p < Math.ceil(110 / size));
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
    assert.throws(() => read({ page: '999' }), /Cursor required/);
    const empty = read({ from: '2026-12-11' });
    assert.equal(empty.pagination.total, 0);
    assert.equal(empty.pagination.nextCursor, null);
    assert.deepEqual(empty.rows, []);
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
    { page: '2' }, { cursor: 'not!valid' }, { cursor: 'A'.repeat(513) }, { cursor: ['a','b'] },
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



test('append events between every page: no repeats, omissions or drift, and refresh sees new events', () => {
  for (const size of [20, 50, 100]) {
    const db = new DatabaseSync(':memory:');
    try {
      db.exec('CREATE TABLE surf_webhook_events (id INTEGER PRIMARY KEY, provider TEXT, signature_verified INTEGER, issuer_event_key TEXT, provider_event_id TEXT, event_type TEXT, received_at, issuer_notice TEXT)');
      const insert = db.prepare('INSERT INTO surf_webhook_events VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
      const add = (i, channel = 'gateway', verified = 1, customer = 'cus_alpha', event = 'payout.completed', date = '2026-12-05T00:00:00.000Z') =>
        insert.run(i, 'izipay-' + channel, verified, channel + ':evt_' + i, 'evt_' + i, event, date, JSON.stringify({ journal: { customer } }));
      for (let i = 1; i <= 150; i++) add(i, i <= 110 ? 'gateway' : i <= 135 ? 'sandbox' : 'local');
      const filters = { channel: 'gateway', pageSize: String(size), search: 'evt_', customer: 'cus_alpha', event: 'payout.completed', status: 'Выполнена', from: '2026-12-01', to: '2026-12-05' };
      const read = (params = {}) => {
        const query = parseJournalQuery({ ...filters, ...params });
        const { sql, bindings } = journalSql(query, 'sqlite');
        assert.doesNotMatch(sql, /\bOFFSET\b/i);
        return journalResult(db.prepare(sql).all(...bindings), query);
      };
      const pages = [];
      const seen = [];
      let page = read();
      let nextId = 151;
      while (true) {
        pages.push(page);
        seen.push(...page.rows.map(row => row.id));
        assert.equal(page.pagination.total, 110);
        assert.equal(page.pagination.pageCount, Math.ceil(110 / size));
        // New matching events (including backdated received_at), other channels,
        // invalid signatures, and nonmatching filters must not shift this view.
        add(nextId++);
        add(nextId++, 'gateway', 1, 'cus_alpha', 'payout.completed', '2026-12-01T00:00:00.000Z');
        add(nextId++, 'sandbox');
        add(nextId++, 'local');
        add(nextId++, 'gateway', 0);
        add(nextId++, 'gateway', 1, 'cus_beta');
        if (!page.pagination.nextCursor) break;
        page = read({ page: String(page.pagination.page + 1), cursor: page.pagination.nextCursor });
      }
      assert.deepEqual(seen, Array.from({ length: 110 }, (_, j) => 'evt_' + (110 - j)));
      assert.equal(new Set(seen).size, 110);
      // Navigate backward over the same upper bound and then forward again.
      for (const previous of pages.slice().reverse()) {
        const replay = read({ page: String(previous.pagination.page), cursor: previous.pagination.cursor });
        assert.deepEqual(replay, previous);
      }
      const again = read({ page: '2', cursor: pages[0].pagination.nextCursor });
      assert.deepEqual(again, pages[1]);
      const refreshed = read();
      assert.equal(refreshed.pagination.total, 110 + pages.length * 2);
      assert.notEqual(refreshed.rows[0].id, pages[0].rows[0].id);
      assert.equal(refreshed.rows[0].id, 'evt_' + (nextId - 5));
      assert.equal(read({ channel: 'sandbox' }).pagination.total, 25 + pages.length);
      assert.equal(read({ channel: 'local' }).pagination.total, 15 + pages.length);

      const token = pages[0].pagination.nextCursor;
      const parsed = parseJournalQuery({ ...filters, page: '2', cursor: token });
      const pg = journalSql(parsed, 'postgres');
      assert.match(pg.sql, /WHERE id < CAST\(\? AS BIGINT\)/);
      assert.doesNotMatch(pg.sql, /\bOFFSET\b/i);
      assert.equal(pg.bindings.at(-1), size + 1);
      assert.equal((pg.sql.match(/\?/g) || []).length, pg.bindings.length);
      for (const change of [{ channel: 'sandbox' }, { channel: 'local' }, { search: 'different' }, { event: '' }, { customer: '' }, { status: '' }, { from: '' }, { to: '' }, { pageSize: size === 20 ? '50' : '20' }, { page: '3' }])
        assert.throws(() => read({ page: '2', cursor: token, ...change }), /Invalid cursor/);
      const decoded = JSON.parse(Buffer.from(token, 'base64url'));
      for (const patch of [[2, '-1'], [2, '9223372036854775808'], [3, '0'], [3, '999999'], [3, '1 OR 1=1'], [4, 3]]) {
        const invalid = [...decoded];
        invalid[patch[0]] = patch[1];
        assert.throws(() => read({ page: '2', cursor: Buffer.from(JSON.stringify(invalid)).toString('base64url') }), /Invalid cursor/);
      }
    } finally { db.close(); }
  }
});

test('lookahead handles exact page boundaries, empty snapshots and lower-ID late inserts/deletes', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE surf_webhook_events (id INTEGER PRIMARY KEY, provider TEXT, signature_verified INTEGER, issuer_event_key TEXT, provider_event_id TEXT, event_type TEXT, received_at, issuer_notice TEXT)');
    const add = db.prepare("INSERT INTO surf_webhook_events VALUES (?, 'izipay-gateway', 1, ?, ?, 'payment.confirmed', '2026-12-05T00:00:00.000Z', '{}')");
    const insert = i => add.run(i, 'key_' + i, 'evt_' + i);
    const read = (params = {}) => {
      const query = parseJournalQuery({ channel: 'gateway', ...params });
      const { sql, bindings } = journalSql(query, 'sqlite');
      return journalResult(db.prepare(sql).all(...bindings), query);
    };
    const empty = read();
    assert.equal(empty.pagination.nextCursor, null);
    for (let i = 2; i <= 80; i += 2) insert(i);
    assert.deepEqual(read({ cursor: empty.pagination.cursor }), empty);
    const first = read();
    assert.equal(first.pagination.total, 40);
    const second = read({ page: '2', cursor: first.pagination.nextCursor });
    assert.equal(second.rows.length, 20);
    assert.equal(second.pagination.nextCursor, null);
    // A simulated sequence allocation committed late before/after the page
    // boundary, plus removal before the boundary: keyset must not duplicate
    // previously seen IDs or omit existing lower IDs.
    insert(79);
    insert(39);
    db.exec('DELETE FROM surf_webhook_events WHERE id = 80');
    const later = read({ page: '2', cursor: first.pagination.nextCursor });
    assert.equal(later.rows[0].id, 'evt_40');
    assert.equal(later.rows[1].id, 'evt_39');
    const last = read({ page: '3', cursor: later.pagination.nextCursor });
    const lower = [...later.rows, ...last.rows].map(r => r.id);
    assert.equal(lower.length, 21);
    assert.equal(new Set(lower).size, 21);
    assert.ok(second.rows.every(row => lower.includes(row.id)));
    assert.ok(first.rows.every(row => !lower.includes(row.id)));
    assert.equal(last.pagination.nextCursor, null);
  } finally { db.close(); }
});
