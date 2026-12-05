import { listTopUpTariffs } from './top-up-settings';
import type { Core } from '@strapi/strapi';
import { columns, inspect, usd, type Deposit, type Pool, type Row, type Section } from './ledger';
import { isTopUp, paymentLabels } from './top-up';
import { fixture } from './fixture';

export type Query = {
  section: Section;
  days: number;
  page: number;
  search: string;
  status: string;
  demo: boolean;
  csv: boolean;
};
export function parseQuery(params: Record<string, unknown>): Query {
  const {
    section = 'deposits',
    days = '30',
    page = '1',
    search = '',
    status = '',
    source = 'ledger',
    format = 'json',
  } = params;
  if (
    typeof section !== 'string' ||
    !Object.hasOwn(columns, section) ||
    !['7', '30', '90'].includes(String(days)) ||
    !/^\d{1,7}$/.test(String(page)) ||
    Number(page) < 1 ||
    typeof search !== 'string' ||
    search.length > 150 ||
    typeof status !== 'string' ||
    status.length > 24 ||
    !['ledger', 'demo'].includes(String(source)) ||
    !['json', 'csv'].includes(String(format))
  ) {
    throw new Error('Invalid report parameters');
  }
  return {
    section: section as Section,
    days: Number(days),
    page: Number(page),
    search: search.trim().toLowerCase(),
    status,
    demo: source === 'demo',
    csv: format === 'csv',
  };
}
async function* readDeposits(strapi: Core.Strapi, since: string, until: string) {
  let cursor: number | undefined;
  for (;;) {
    const batch: Deposit[] = await strapi.db.query('api::crypto-payment.crypto-payment').findMany({
      where: { createdAt: { $gte: since, $lte: until }, ...(cursor ? { id: { $lt: cursor } } : {}) },
      orderBy: { id: 'desc' },
      limit: 200,
      populate: {
        order: { select: ['orderRef'] },
        paymentAddress: { populate: { treasuryWallet: { select: ['poolRef'] } } },
        conversions: { populate: { fundings: { populate: { transactions: true } } } },
      },
    });
    for (const d of batch) yield d;
    if (batch.length < 200) break;
    cursor = batch[batch.length - 1].id;
  }
}
export async function report(strapi: Core.Strapi, q: Query) {
  const now = new Date(),
    since = new Date(now.getTime() - q.days * 86400000).toISOString();
  const demo = q.demo ? fixture(now.getTime()) : null;
  const pools: Pool[] =
    demo?.pools ??
    (await strapi.db.query('api::treasury-wallet.treasury-wallet').findMany({ orderBy: { poolRef: 'asc' } }));
  const previousStart = new Date(now.getTime() - 2 * q.days * 86400000).toISOString();
  const deposits = demo?.deposits ?? readDeposits(strapi, previousStart, now.toISOString());
  const emptyAmounts = () => ({
    sale: 0n,
    topUp: 0n,
    fees: 0n,
    cost: 0n,
    margin: 0n,
    due: 0n,
    funded: 0n,
    networkFee: 0n,
  });
  const current = emptyAmounts(),
    previous = emptyAmounts();
  type AmountKey = keyof typeof current;
  const amountKeys = Object.keys(current) as AmountKey[];
  const dayMs = 86400000;
  const firstDay = Date.parse(since.slice(0, 10) + 'T00:00:00Z');
  const daily = Array.from({ length: Math.floor((now.getTime() - firstDay) / dayMs) + 1 }, (_, i) => ({
    day: new Date(firstDay + i * dayMs).toISOString().slice(0, 10),
    ...emptyAmounts(),
  }));
  const networkCounts = new Map<string, number>();
  const poolTotals = new Map<string, bigint>();
  let unvalued = 0,
    unclassified = 0,
    total = 0,
    confirmed = 0,
    exchanged = 0,
    credited = 0;
  const assigned = new Set<string>();
  let matches = 0;
  const rows: string[][] = [];
  const statuses = new Set<string>();
  const append = (row: Row) => {
    statuses.add(row.status);
    if (
      (q.status && row.status !== q.status) ||
      (q.search && !(row.cells.join(' ') + ' ' + (row.search ?? '')).toLowerCase().includes(q.search))
    )
      return;
    if (q.csv || Math.floor(matches / 20) === q.page - 1) rows.push(row.cells);
    matches++;
  };
  for await (const d of deposits) {
    const r = inspect(d),
      order = d.order?.orderRef ?? '—';
    const stamp = new Date(d.createdAt).getTime();
    const inPeriod = stamp >= Date.parse(since);
    const amounts = emptyAmounts();
    const purpose = d.paymentPurpose;
    const label = purpose ? paymentLabels[purpose] : 'Не классифицировано';
    const topUp = isTopUp(purpose),
      quote = r.quote;
    if (d.entryStatus === 'confirmed') {
      amounts.networkFee = r.networkFee;
      if (purpose === 'card_purchase') amounts.sale = r.value ?? 0n;
      if (topUp) {
        amounts.topUp = r.value ?? 0n;
        amounts.funded = r.credited;
        if (quote) {
          amounts.fees = quote.fee;
          amounts.cost = quote.cost;
          amounts.margin = quote.margin;
          amounts.due = quote.card;
        }
      }
    }
    const totals = inPeriod ? current : previous;
    for (const key of amountKeys) totals[key] += amounts[key];
    if (!inPeriod) continue;
    const bucket = daily[Math.floor((stamp - firstDay) / dayMs)];
    for (const key of amountKeys) bucket[key] += amounts[key];
    networkCounts.set(d.network, (networkCounts.get(d.network) ?? 0) + 1);
    total++;
    if (d.paymentAddress) assigned.add(d.network + ':' + d.toAddress);
    if (d.entryStatus === 'confirmed') {
      confirmed++;
      if (!purpose) unclassified++;
      if (r.value === null) unvalued++;
      else {
        const pool = d.paymentAddress?.treasuryWallet?.poolRef;
        if (pool) poolTotals.set(pool, (poolTotals.get(pool) ?? 0n) + r.value);
      }
    }
    if (topUp && d.entryStatus === 'confirmed') {
      if (r.converted) exchanged++;
      if (r.funded) credited++;
    }
    const value = r.value === null ? '—' : usd(r.value);
    if (q.section === 'deposits')
      append({
        status: d.entryStatus,
        search: d.toAddress,
        cells: [
          new Date(d.detectedAt ?? d.createdAt).toISOString().slice(0, 16).replace('T', ' '),
          d.txHash,
          d.asset,
          d.network,
          String(d.amount),
          value,
          label,
          d.entryStatus,
          order,
        ],
      });
    if (q.section === 'reconciliation')
      append({
        status: r.state,
        cells: [
          d.txHash,
          order,
          label,
          value,
          usd(r.networkFee),
          quote ? usd(quote.card) : '—',
          usd(r.credited),
          r.state,
        ],
      });
    if (q.section === 'conversions' && topUp)
      append({
        status: r.state,
        search: order,
        cells: [
          d.txHash,
          label,
          value,
          d.topUpFeeBps == null ? '—' : String(d.topUpFeeBps / 100),
          ...(['fee', 'card', 'cost', 'issuer', 'margin'] as const).map((k) => (quote ? usd(quote[k]) : '—')),
          usd(r.credited),
          r.state,
        ],
      });
    for (const c of d.conversions) {
      if (q.section === 'transactions')
        for (const f of c.fundings)
          for (const t of f.transactions) {
            append({
              status: t.entryStatus,
              search: order,
              cells: [
                t.reference,
                f.reference,
                t.merchant ?? '—',
                t.kind,
                usd(BigInt(t.amountUsdCents)),
                t.entryStatus,
              ],
            });
          }
    }
  }
  const wallets = pools.map((p) => [
    p.poolRef,
    p.asset,
    p.network,
    p.publicAddress || '—',
    p.active ? 'active' : 'paused',
    p.rotationEnabled ? 'Вкл' : 'Выкл',
    usd(poolTotals.get(p.poolRef) ?? 0n),
  ]);
  if (q.section === 'wallets') for (const cells of wallets) append({ cells, status: cells[4] });
  return {
    daily: daily.map((d) => ({
      day: d.day,
      sale: usd(d.sale),
      topUp: usd(d.topUp),
      funded: usd(d.funded),
      margin: usd(d.margin),
    })),
    networks: [...networkCounts]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name, count]) => ({ name, count })),
    tariffs: q.section === 'conversions' ? await listTopUpTariffs(strapi, q.demo) : [],
    columns: columns[q.section],
    rows,
    matches,
    statuses: [...statuses].sort(),
    pageSize: 20,
    wallets: wallets.slice(0, 5),
    metrics: {
      ...Object.fromEntries(amountKeys.map((k) => [k, usd(current[k])])),
      unclassified,
      total,
      confirmed,
      assigned: assigned.size,
      exchanged,
      credited,
      unvalued,
    },
    changes: Object.fromEntries(
      amountKeys.map((k) => [
        k,
        previous[k] === 0n ? null : Number(((current[k] - previous[k]) * 1000n) / previous[k]) / 10,
      ])
    ),
    poolIds: Object.fromEntries(pools.map((p) => [p.poolRef, p.documentId])),
    asOf: now.toISOString(),
  };
}
export function csv(rows: string[][]) {
  return (
    '\uFEFF' +
    rows
      .map((row) =>
        row
          .map((cell) => {
            const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
            return '"' + safe.replace(/"/g, '""') + '"';
          })
          .join(',')
      )
      .join('\r\n')
  );
}
