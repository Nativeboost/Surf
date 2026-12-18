import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Knex } from 'knex';
import { createHash } from 'node:crypto';
import { identifier, type Receipt } from './contract';

export const operations = 'api::issuer-operation.issuer-operation';
export const entries = 'api::issuer-entry.issuer-entry';
export const hash = (s: string) => createHash('sha256').update(s).digest('hex');
type Funding = Extract<Receipt, { op: 'fund' }>;

export class SandboxError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

// Only the internal transaction service writes these two collections. Hiding
// a content type from the admin navigation is not an access control.
export function protectJournal(app: Core.Strapi) {
  app.documents.use(async (ctx, next) => {
    if (
      (ctx.uid === entries || ctx.uid === operations) &&
      !['findOne', 'findFirst', 'findMany', 'count'].includes(ctx.action)
    )
      throw new errors.ForbiddenError('Issuer records are managed by Surf');
    return next();
  });
}

export function dailyLimit() {
  const raw = process.env.SURF_SANDBOX_DAILY_LIMIT_CENTS ?? '1000000';
  if (!/^(0|[1-9]\d{0,8})$/.test(raw))
    throw new SandboxError(503, 'Invalid sandbox limit');
  return Number(raw);
}

// Single shared budget across issuers. PostgreSQL workers take the same lock
// before reading or changing it. SQLite serializes writes on its connection.
// The issuer HTTP request is always outside these transactions.
export function withJournal<T>(
  app: Core.Strapi,
  fn: (trx: Knex.Transaction, day: string) => Promise<T>,
) {
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082352, 1)');
    return fn(trx, new Date().toISOString().slice(0, 10));
  });
}

function cents(raw: unknown) {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 0)
    throw new SandboxError(409, 'Invalid journal balance');
  return n;
}

// Each immutable opening has at most one closing entry. A transfer remains
// reserved across UTC midnight until the issuer confirms a terminal outcome.
async function budget(app: Core.Strapi, trx: Knex.Transaction, day: string) {
  const table = app.db.metadata.get(entries).tableName;
  const limitCents = dailyLimit();
  const groups = await trx({ r: table })
    .leftJoin({ c: table }, 'c.closes_key', 'r.entry_key')
    .where('r.kind', 'reserve')
    .andWhere(function () {
      this.whereNull('c.id').orWhere('c.utc_day', day);
    })
    .select('c.kind')
    .groupBy('c.kind')
    .sum<
      {
        kind: string | null;
        gross: string | number;
        net: string | number | null;
      }[]
    >({ gross: 'r.gross_cents', net: 'c.net_cents' });
  let reservedCents = 0,
    creditedGrossCents = 0,
    creditedNetCents = 0,
    releasedCents = 0;
  for (const row of groups) {
    if (row.kind === null) reservedCents = cents(row.gross);
    else if (row.kind === 'release') releasedCents = cents(row.gross);
    else if (row.kind === 'credit') {
      creditedGrossCents = cents(row.gross);
      creditedNetCents = cents(row.net);
    } else throw new SandboxError(409, 'Invalid journal entry');
  }
  // Old unresolved operations may have timed out before receiving a receipt.
  // There is no safe way to infer their amounts from a request fingerprint.
  const legacyLocks = await app.db.query(operations).count({
    where: { commandKind: { $null: true }, targetLock: { $notNull: true } },
  });
  const feeCents = cents(creditedGrossCents - creditedNetCents);
  const used = cents(reservedCents + creditedGrossCents);
  return {
    day,
    limitCents,
    reservedCents,
    creditedGrossCents,
    creditedNetCents,
    feeCents,
    releasedCents,
    legacyLocks,
    availableCents: legacyLocks ? 0 : Math.max(0, limitCents - used),
  };
}

export async function openReserve(
  app: Core.Strapi,
  trx: Knex.Transaction,
  day: string,
  key: string,
  provider: string,
  grossCents: number,
  actor: string,
  exposure?: { issuer: string; maxCents: number },
) {
  const { availableCents } = await budget(app, trx, day);
  if (grossCents > availableCents)
    throw new SandboxError(409, 'Insufficient sandbox daily budget');
  // Conservative sandbox ceiling across UTC days. Open debits plus all
  // confirmed loads, excluding fees. No spend/withdrawal inferred from UI data.
  if (exposure) {
    if (
      !/^[a-z0-9-]{1,40}$/.test(exposure.issuer) ||
      !provider.startsWith('sandbox:' + exposure.issuer + ':')
    )
      throw new SandboxError(409, 'Invalid exposure group');
    const table = app.db.metadata.get(entries).tableName;
    const totals = await trx({ r: table })
      .leftJoin({ c: table }, 'c.closes_key', 'r.entry_key')
      .where('r.kind', 'reserve')
      .where('r.provider', 'like', 'sandbox:' + exposure.issuer + ':%')
      .select(
        trx.raw(
          'coalesce(sum(coalesce(c.net_cents, r.gross_cents)), 0) as outstanding',
        ),
      )
      .first();
    if (cents(totals.outstanding) + grossCents > cents(exposure.maxCents))
      throw new SandboxError(409, 'Issuer exposure limit');
  }
  await app.db.query(entries).create({
    data: {
      entryKey: key,
      kind: 'reserve',
      provider,
      grossCents,
      netCents: 0,
      utcDay: day,
      actor,
    },
  });
}

export function transferKey(provider: string, id: string) {
  return hash(JSON.stringify(['sandbox', provider, identifier(id)]));
}

export async function recordFunding(
  app: Core.Strapi,
  operation: {
    id: number;
    operationKey: string;
    provider: string;
    targetLock: string;
    commandKind?: string | null;
  },
  receipt: Funding,
  actor: string,
) {
  const { id, operationKey, provider, targetLock } = operation;
  const { state, grossCents, netCents } = receipt;
  if (
    !['pending', 'review', 'credited', 'failed'].includes(state) ||
    !Number.isSafeInteger(grossCents) ||
    grossCents <= 0 ||
    (netCents !== null &&
      (!Number.isSafeInteger(netCents) ||
        netCents < 0 ||
        netCents > grossCents)) ||
    (state === 'credited' && !netCents) ||
    (state === 'failed' && netCents !== null && netCents !== 0) ||
    hash(provider + ':' + identifier(receipt.cardId)) !== targetLock
  )
    throw new SandboxError(409, 'Invalid funding receipt');
  const transfer = transferKey(provider, receipt.transferId);
  const terminal = state === 'credited' || state === 'failed';
  return withJournal(app, async (_trx, day) => {
    const journal = app.db.query(entries);
    const opening = await journal.findOne({
      where: { entryKey: operationKey },
    });
    if (!opening && operation.commandKind == null) {
      // An old pending transfer is already outstanding. Import the existing
      // obligation even if it exceeds today's cap. Never send it again.
      await journal.create({
        data: {
          entryKey: operationKey,
          kind: 'reserve',
          provider,
          grossCents,
          netCents: 0,
          utcDay: day,
          actor,
        },
      });
    } else if (
      !opening ||
      opening.kind !== 'reserve' ||
      opening.provider !== provider ||
      opening.grossCents !== grossCents
    ) {
      throw new SandboxError(409, 'Conflicting funding reservation');
    }
    const changed = await app.db.query(operations).updateMany({
      where: {
        id,
        operationKey,
        provider,
        targetLock,
        $or: [{ transferKey: { $null: true } }, { transferKey: transfer }],
      },
      data: {
        receipt,
        transferKey: transfer,
        commandKind: 'fund',
        targetLock: terminal ? null : targetLock,
      },
    });
    if (changed.count !== 1)
      throw new SandboxError(409, 'Check the latest status');
    if (terminal)
      await journal.create({
        data: {
          entryKey: hash('close:' + operationKey),
          closesKey: operationKey,
          provider,
          kind: state === 'credited' ? 'credit' : 'release',
          utcDay: day,
          grossCents,
          netCents: state === 'credited' ? netCents : 0,
          actor,
        },
      });
    return receipt;
  });
}

export function journalStatus(app: Core.Strapi, after = 0) {
  return withJournal(app, async (trx, day) => {
    const totals = await budget(app, trx, day);
    const rows = await app.db.query(operations).findMany({
      where: {
        id: { $gt: after },
        targetLock: { $notNull: true },
        $or: [{ commandKind: 'fund' }, { commandKind: { $null: true } }],
      },
      select: [
        'id',
        'provider',
        'operationKey',
        'receipt',
        'commandKind',
        'transferKey',
      ],
      orderBy: { id: 'asc' },
      limit: 21,
    });
    const page = rows.slice(0, 20);
    const openings = page.length
      ? await app.db.query(entries).findMany({
          where: {
            entryKey: { $in: page.map((row) => row.operationKey) },
            kind: 'reserve',
          },
          select: ['entryKey', 'grossCents', 'utcDay'],
        })
      : [];
    const pending = page.map((row) => {
      const opening = openings.find(
        (entry) => entry.entryKey === row.operationKey,
      );
      const legacy = row.commandKind == null;
      const receipt = row.receipt as Receipt | null;
      return {
        id: Number(row.id),
        provider: String(row.provider),
        day: opening?.utcDay as string | undefined,
        grossCents: opening ? cents(opening.grossCents) : null,
        canCheck:
          receipt?.op === 'fund' &&
          (legacy || !!row.transferKey) &&
          process.env.SURF_PROVIDER_MODE === 'sandbox' &&
          row.provider === process.env.SURF_PROVIDER,
      };
    });
    return {
      source: 'sandbox' as const,
      ...totals,
      pending,
      next: rows.length > 20 ? pending[19].id : null,
    };
  });
}
