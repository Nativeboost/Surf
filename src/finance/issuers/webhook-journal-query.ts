import { createHash } from 'node:crypto';
import { displayFields } from './notice-fields';
import { journalStates, journalStatuses } from './journal-status';

type Dialect = 'sqlite' | 'postgres';
const providers = { gateway: 'izipay-gateway', sandbox: 'izipay-sandbox', local: 'izipay-local' } as const;
export type Channel = keyof typeof providers;
const keys = ['channel', 'page', 'pageSize', 'cursor', 'search', 'event', 'customer', 'status', 'from', 'to'];
const maxPage = 1000000;
type JournalCursor = { scope: string; snapshot: string; before: string | null; page: number };
const maxId = 9223372036854775807n;
const validId = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9]\d{0,18})$/.test(value) && BigInt(value) <= maxId;

// The cursor is an opaque navigation hint, not an authorization credential.
// Scope checks prevent accidental reuse with different filters, page sizes or channels;
// SQL always enforces the verified-event and provider predicates independently.
function encodeCursor(cursor: JournalCursor) {
  return Buffer.from(JSON.stringify([1, cursor.scope, cursor.snapshot, cursor.before, cursor.page])).toString('base64url');
}

function decodeCursor(token: string, scope: string, page: number): JournalCursor {
  if (!/^[A-Za-z0-9_-]+$/.test(token)) throw new Error('Invalid cursor');
  const buffer = Buffer.from(token, 'base64url');
  if (buffer.toString('base64url') !== token) throw new Error('Invalid cursor');
  const value: unknown = JSON.parse(buffer.toString('utf8'));
  if (!Array.isArray(value) || value.length !== 5) throw new Error('Invalid cursor');
  const [version, savedScope, snapshot, before, savedPage] = value;
  if (version !== 1 || savedScope !== scope || savedPage !== page || !validId(snapshot) ||
      (page === 1 ? before !== null : !validId(before) || before === '0' || BigInt(before) > BigInt(snapshot)))
    throw new Error('Invalid cursor');
  return { scope, snapshot, before, page };
}

export function parseJournalQuery(query: Record<string, unknown>) {
  if (Object.keys(query).some((key) => !keys.includes(key))) throw new Error('Invalid journal query');
  function read(key: string, max = 128) {
    const value = query[key];
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error('Invalid journal query');
    return value.trim();
  }
  function integer(key: string, fallback: number) {
    const value = read(key, 12);
    if (!value) return fallback;
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > maxPage) throw new Error('Invalid page');
    return Number(value);
  }
  function date(key: string) {
    const value = read(key, 10);
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid date');
    const result = new Date(value + 'T00:00:00.000Z');
    if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, 10) !== value) throw new Error('Invalid date');
    return result;
  }
  const channel = read('channel');
  if (!Object.hasOwn(providers, channel)) throw new Error('Invalid channel');
  const page = integer('page', 1), pageSize = integer('pageSize', 20);
  if (![20, 50, 100].includes(pageSize)) throw new Error('Invalid page size');
  const event = read('event'), customer = read('customer'), status = read('status');
  if (status && !journalStatuses.includes(status)) throw new Error('Invalid status');
  const from = date('from'), to = date('to');
  if (from && to && from > to) throw new Error('Invalid period');
  if (to) to.setUTCDate(to.getUTCDate() + 1);
  const search = read('search');
  const scope = createHash('sha256').update(JSON.stringify([channel, pageSize, search, event, customer, status, from, to])).digest('hex');
  const token = read('cursor', 512);
  if (!token && page !== 1) throw new Error('Cursor required');
  const cursor = token ? decodeCursor(token, scope, page) : null;
  return { channel: channel as Channel, page, pageSize, search, event, customer, status, from, to, scope, cursor };
}
export type JournalQuery = ReturnType<typeof parseJournalQuery>;

// The table and JSON field names are fixed by the webhook-event schema.
// Only display-safe fields participate in search; all user values are bindings.
export function journalSql(query: JournalQuery, dialect: Dialect) {
  const json = (key: 'customer' | 'status') => dialect === 'postgres'
    ? `(issuer_notice::jsonb #>> '{journal,${key}}')`
    : `json_extract(issuer_notice, '$.journal.${key}')`;
  const conditions = ['provider = ?', 'signature_verified = ?', 'issuer_event_key IS NOT NULL'];
  const bindings: (string | number | boolean)[] = [providers[query.channel], dialect === 'postgres' ? true : 1];
  const add = (condition: string, ...values: (string | number | boolean)[]) => { conditions.push(condition); bindings.push(...values); };
  const pattern = (value: string) => '%' + value.toLowerCase().replace(/[!%_]/g, '!$&') + '%';
  const like = (field: string) => `lower(${field}) LIKE ? ESCAPE '!'`;
  if (query.search) add(`(${like('provider_event_id')} OR ${like('event_type')} OR ${like(json('customer'))})`, ...Array(3).fill(pattern(query.search)));
  if (query.event) add('event_type = ?', query.event);
  if (query.customer) add(like(json('customer')), pattern(query.customer));
  if (query.status) {
    const caseParts: string[] = [];
    const labels: string[] = [];
    for (const [key, [, label]] of Object.entries(journalStates)) {
      caseParts.push(key.includes('.') ? 'WHEN event_type = ? THEN ?' : `WHEN event_type = 'card.transaction' AND ${json('status')} = ? THEN ?`);
      labels.push(key, label);
    }
    add(`(CASE ${caseParts.join(' ')} ELSE 'Нет статуса' END) = ?`, ...labels, query.status);
  }
  // SQLite date fields may be epoch milliseconds or ISO text; PostgreSQL uses timestamps.
  const dateExpr = dialect === 'postgres' ? 'received_at' : "CASE WHEN typeof(received_at) IN ('integer','real') THEN julianday(received_at / 1000.0, 'unixepoch') ELSE julianday(received_at) END";
  const dateParam = dialect === 'postgres' ? 'CAST(? AS timestamptz)' : 'julianday(?)';
  if (query.from) add(`${dateExpr} >= ${dateParam}`, query.from.toISOString());
  if (query.to) add(`${dateExpr} < ${dateParam}`, query.to.toISOString());
  // Capture a high-water ID in the first statement. Later pages exclude newer IDs
  // and seek strictly below the last displayed ID, never using a moving offset.
  // The journal is append-only; this is not a cross-request MVCC snapshot (a
  // late-committing lower ID may still appear below the cursor).
  const boundary = query.cursor ? 'SELECT CAST(? AS BIGINT) AS snapshot' : 'SELECT COALESCE(MAX(id), 0) AS snapshot FROM matched';
  const before = query.cursor?.before;
  return {
    sql: `WITH matched AS (SELECT id, provider_event_id, event_type, received_at, issuer_notice FROM surf_webhook_events WHERE ${conditions.join(' AND ')}),
    boundary AS (${boundary}),
    bounded AS (SELECT matched.* FROM matched CROSS JOIN boundary WHERE matched.id <= boundary.snapshot),
    page_rows AS (SELECT * FROM bounded ${before ? 'WHERE id < CAST(? AS BIGINT)' : ''} ORDER BY id DESC LIMIT ?),
    totals AS (SELECT COUNT(*) AS total FROM bounded)
    SELECT page_rows.provider_event_id, page_rows.event_type, page_rows.received_at, page_rows.issuer_notice,
      CAST(page_rows.id AS TEXT) AS cursor_id, totals.total, CAST(boundary.snapshot AS TEXT) AS snapshot
    FROM totals CROSS JOIN boundary LEFT JOIN page_rows ON 1=1 ORDER BY page_rows.id DESC`,
    bindings: [...bindings, ...(query.cursor ? [query.cursor.snapshot] : []), ...(before ? [before] : []), query.pageSize + 1],
  };
}

type RawRow = { cursor_id: string | null; snapshot: string; provider_event_id: string; event_type: string; received_at: string | number | Date; issuer_notice: string | { journal?: Record<string, unknown> } | null; total: number | string };
export function journalResult(raw: RawRow[], query: JournalQuery) {
  const total = Number(raw[0]?.total ?? 0);
  const snapshot = raw[0]?.snapshot ?? '0';
  const pageRows = raw.filter((row) => row.cursor_id !== null);
  const visible = pageRows.slice(0, query.pageSize);
  const rows = visible.map((row) => {
    const notice = typeof row.issuer_notice === 'string' ? JSON.parse(row.issuer_notice) : row.issuer_notice;
    return { ...displayFields(notice?.journal), issuer: 'Izipay', id: String(row.provider_event_id), type: String(row.event_type), receivedAt: new Date(row.received_at).toISOString() };
  });
  const cursor = encodeCursor({ scope: query.scope, snapshot, before: query.cursor?.before ?? null, page: query.page });
  const last = visible.at(-1)?.cursor_id;
  const nextCursor = pageRows.length > query.pageSize && last && query.page < maxPage
    ? encodeCursor({ scope: query.scope, snapshot, before: last, page: query.page + 1 })
    : null;
  return { channel: query.channel, rows, pagination: { page: query.page, pageSize: query.pageSize, total, pageCount: Math.ceil(total / query.pageSize), cursor, nextCursor } };
}
