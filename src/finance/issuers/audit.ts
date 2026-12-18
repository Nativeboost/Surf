import type { Core } from '@strapi/strapi';
import { identifier } from './contract';
import {
  operations,
  entries,
  hash,
  transferKey,
  SandboxError,
} from './journal';
import {
  programScope,
  verifyLine,
  type Program,
  type Statement,
} from './program';

type FundingPage = {
  snapshot: string;
  next: string | null;
  lines: Statement[];
};

// Offline acceptance check of a complete, quiescent sandbox funding account.
// Read the issuer's stable export first. Never hold a DB lock during pagination.
// All programs on this account are included. No widget truncation or writes.
export async function auditFunding(
  app: Core.Strapi,
  program: Program,
  page: (cursor: string | null) => Promise<FundingPage>,
) {
  const { provider } = programScope(program);
  const remote = new Map<string, Statement>();
  const cursors = new Set<string>();
  let cursor: string | null = null,
    snapshot: string | undefined;
  const invalid = () =>
    new SandboxError(409, 'Incomplete or inconsistent funding export');
  const limit = 10000;
  do {
    const block = await page(cursor);
    const current = identifier(block.snapshot);
    if (
      (snapshot !== undefined && snapshot !== current) ||
      !Array.isArray(block.lines) ||
      block.lines.length + remote.size > limit ||
      cursors.size >= limit
    )
      throw invalid();
    snapshot = current;
    for (const line of block.lines) {
      const key = identifier(line.transferId);
      if (remote.has(key)) throw invalid();
      remote.set(key, { ...line });
    }
    cursor = block.next;
    if (cursor !== null) {
      // Opaque page tokens are not paths. Bound their length and never log them.
      if (
        typeof cursor !== 'string' ||
        !cursor.length ||
        cursor.length > 512 ||
        cursors.has(cursor) ||
        block.lines.length === 0
      )
        throw invalid();
      cursors.add(cursor);
    }
  } while (cursor !== null);

  return app.db.transaction(async () => {
    const rows = await app.db.query(operations).findMany({
      where: { provider, commandKind: 'fund' },
      limit: limit + 1,
      select: [
        'operationKey',
        'fundingPlan',
        'receipt',
        'targetLock',
        'transferKey',
      ],
    });
    if (rows.length !== remote.size) throw invalid();
    const records = await app.db.query(entries).findMany({
      where: { provider },
      limit: limit * 2 + 1,
      select: ['entryKey', 'closesKey', 'kind', 'grossCents', 'netCents'],
    });
    if (records.length !== 2 * rows.length) throw invalid();
    const journal = new Map(records.map((entry) => [entry.entryKey, entry]));
    let debitCents = 0,
      creditCents = 0,
      feeCents = 0,
      failed = 0;
    for (const row of rows) {
      const key = row.operationKey,
        r = row.receipt,
        plan = row.fundingPlan;
      if (
        row.targetLock ||
        !r ||
        !plan ||
        row.transferKey !== transferKey(provider, r.transferId)
      )
        throw invalid();
      const line = remote.get(r.transferId);
      if (!line) throw invalid();
      verifyLine(program.adapter, key, plan, r, line);
      const reserve = journal.get(key),
        close = journal.get(hash('close:' + key));
      if (
        reserve?.kind !== 'reserve' ||
        reserve.grossCents !== plan.grossCents ||
        close?.closesKey !== key ||
        close.kind !== (r.state === 'credited' ? 'credit' : 'release') ||
        close.grossCents !== reserve.grossCents ||
        close.netCents !== line.creditCents ||
        line.debitCents !== line.creditCents + line.feeCents
      )
        throw invalid();
      remote.delete(r.transferId);
      debitCents += line.debitCents;
      creditCents += line.creditCents;
      feeCents += line.feeCents;
      if (r.state === 'failed') failed++;
    }
    if (
      remote.size ||
      !Number.isSafeInteger(debitCents) ||
      debitCents !== creditCents + feeCents
    )
      throw invalid();
    return { total: rows.length, failed, creditCents, debitCents, feeCents };
  });
}
