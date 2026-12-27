import type { Core } from '@strapi/strapi';
import { timingSafeEqual } from 'node:crypto';
import type { Receipt } from '../finance/issuers/contract';
import { hash, operations, SandboxError } from '../finance/issuers/journal';
import { dashboardActor, reconcileSandbox, submitSandbox } from '../finance/issuers/sandbox';
import { izipay } from '../finance/issuers/izipay';
import { runFlex, type Attempt } from '../finance/issuers/flex-journey';

const path = '/api/izipay-staging-dashboard';
const notices = 'api::webhook-event.webhook-event';
const testCard = /^card_test_[A-Za-z0-9_-]+$/;

type Operation = {
  id: number;
  operationKey: string;
  fingerprint: string;
  commandKind: 'issue' | 'fund';
  dashboardCardLock: string | null;
  createdAt: string;
  receipt: Receipt | null;
};
type Event = {
  eventType: 'card.issued' | 'topup.completed' | 'card.transaction';
  providerEventId: string;
  issuerNotice: {
    cardId: string;
    created: number;
    transferId?: string;
    netUsd?: number;
    last4?: string;
    transactionId?: string;
    finalPurchaseDebit?: boolean;
    journal?: { amount?: string; currency?: string; status?: string };
  };
};

function sameSecret(input: string, secret: string) {
  const value = Buffer.from(input);
  const expected = Buffer.from(secret);
  return value.length === expected.length && timingSafeEqual(value, expected);
}

function completion(row: Operation, events: Event[], newer: Operation[]) {
  const receipt = row.receipt;
  if (!receipt || !testCard.test(receipt.cardId)) return;
  const forCard = events.filter(event => event.issuerNotice?.cardId === receipt.cardId);
  if (receipt.op === 'issue') return forCard.find(event => event.eventType === 'card.issued');
  if (receipt.op !== 'fund') return;

  const start = Math.floor(Date.parse(row.createdAt) / 1000);
  const next = newer.find(candidate =>
    candidate.receipt?.op === 'fund' && candidate.receipt.cardId === receipt.cardId);
  const end = next ? Math.floor(Date.parse(next.createdAt) / 1000) : Infinity;
  const matches = forCard.filter(({ eventType, issuerNotice: data }) => {
    if (eventType !== 'topup.completed') return false;
    if (data.transferId) return data.transferId === receipt.transferId &&
      (data.netUsd == null || receipt.netCents === null || Math.round(data.netUsd * 100) === receipt.netCents) &&
      (data.journal?.amount == null || (data.journal.currency === 'USD' &&
        Math.round(Number(data.journal.amount) * 100) === receipt.grossCents));
    // IZIPAY omits topup_id in balance-funded sandbox events. Consider only
    // this card's sole in-flight operation and require exact reported amounts.
    return data.created >= start && data.created < end &&
      data.journal?.currency === 'USD' &&
      Math.round(Number(data.journal.amount) * 100) === receipt.grossCents &&
      typeof data.netUsd === 'number' &&
      (receipt.netCents === null || Math.round(data.netUsd * 100) === receipt.netCents);
  });
  return matches.length === 1 ? matches[0] : undefined;
}

// Rebuild the exact sandbox.ts command fingerprint for historical rows.
function flexIssue(row: Operation) {
  if (row.commandKind !== 'issue' || !/^[a-f0-9]{64}$/.test(row.operationKey)) return false;
  const request = {
    op: 'issue', product: 'virtual-card',
    reference: 'test-' + row.operationKey.slice(0, 32),
    email: 'surf-' + row.operationKey.slice(0, 16) + '@example.test',
  };
  return row.fingerprint === hash(JSON.stringify(['izipay', request]));
}
const alias = (prefix: string, id: string) => prefix + '-' + hash(prefix + ':' + id).slice(0, 12).toUpperCase();
const purchaseKey = (cardId: string) => hash('surf:flex:first:' + cardId);
function view(row: Operation, event?: Event) {
  const receipt = row.receipt;
  const final = receipt?.state === 'failed' ? 'failed' :
    receipt?.op === 'issue' && event ? 'issued' :
    receipt?.op === 'fund' && receipt.state === 'credited' && event ? 'credited' :
    receipt ? 'pending' : 'review';
  return {
    id: row.id,
    operation: row.commandKind,
    order: flexIssue(row)
      ? alias('SB', row.operationKey) : null,
    status: final,
    cardId: receipt?.cardId ?? null,
    ...(receipt?.op === 'fund' && { grossCents: receipt.grossCents }),
    ...(final === 'credited' && receipt?.op === 'fund' && { netCents: receipt.netCents }),
    ...(event && (final === 'issued' || final === 'credited') && {
      event: event.eventType, eventId: event.providerEventId,
      last4: event.issuerNotice.last4 ?? null,
    }),
  };
}

const middleware: Core.MiddlewareFactory = (_config, { strapi }) => async (ctx, next) => {
  if (ctx.path !== path) return next();
  if (process.env.SURF_IZIPAY_DASHBOARD_ENABLED !== 'true' ||
    process.env.SURF_ENVIRONMENT !== 'staging' ||
    process.env.SURF_PROVIDER !== 'izipay' ||
    process.env.SURF_PROVIDER_MODE !== 'sandbox') return void (ctx.status = 404);
  const secret = process.env.IZIPAY_DASHBOARD_ACCESS_KEY;
  if (!secret || !sameSecret(ctx.get('X-Surf-Staging-Bridge'), secret)) return void (ctx.status = 401);
  if (ctx.method !== 'GET' && ctx.method !== 'POST') return void (ctx.status = 405);
  ctx.set('Cache-Control', 'no-store');

  const store = strapi.db.query(operations);
  const recent: Operation[] = await store.findMany({
    where: { dashboard: true, provider: 'izipay' },
    orderBy: { id: 'desc' },
    limit: 100,
  });
  const cards = new Set(recent.filter(flexIssue).flatMap(row =>
    row.receipt?.op === 'issue' && testCard.test(row.receipt.cardId) ? [row.receipt.cardId] : []));
  const lockedCards = new Map([...cards].map(id => [hash('izipay:' + id), id] as const));
  const rows = recent.filter(row => flexIssue(row) || (row.commandKind === 'fund' &&
    ((row.receipt?.op === 'fund' && cards.has(row.receipt.cardId)) ||
      (!row.receipt && lockedCards.has(row.dashboardCardLock ?? '')))));
  const events: Event[] = await strapi.db.query(notices).findMany({
    where: {
      provider: 'izipay-sandbox', signatureVerified: true,
      eventType: { $in: ['card.issued', 'topup.completed', 'card.transaction'] },
    },
    orderBy: { id: 'desc' },
    limit: 250,
  });
  const items = await Promise.all(rows.map(async (row, index) => {
    if (row.commandKind === 'fund' && !row.receipt) {
      return { ...view(row), cardId: lockedCards.get(row.dashboardCardLock ?? '') ?? null };
    }
    const newer = rows.slice(0, index).reverse();
    const event = completion(row, events, newer);
    if (!event || row.receipt?.op !== 'fund' ||
      !['pending', 'review'].includes(row.receipt.state)) return view(row, event);
    try {
      const current = { ...row, receipt: await reconcileSandbox(strapi, row.id, dashboardActor) };
      return view(current, completion(current, events, newer));
    } catch {
      return view(row);
    }
  }));
  if (ctx.method === 'GET') {
    const keys = items.flatMap(i => i.order && i.cardId ? [purchaseKey(i.cardId)] : []);
    const attempts: {operationKey: string; receipt: Attempt}[] = keys.length ?
      await store.findMany({ where: { provider: 'izipay', commandKind: 'first_purchase',
        operationKey: { $in: keys } }, limit: 100 }) : [];
    ctx.body = { items: items.map(item => {
      if (!item.order || !item.cardId) return item;
      const p = attempts.find(a => a.operationKey === purchaseKey(item.cardId))?.receipt;
      if (!p) return item;
      const transaction = p.result?.id;
      const proof = events.filter(e => e.eventType === 'card.transaction' &&
        e.issuerNotice?.cardId === item.cardId && e.issuerNotice?.transactionId === transaction &&
        (e.issuerNotice?.finalPurchaseDebit || e.issuerNotice?.journal?.status === 'reversed'));
      // Do not keep showing a previous success if contradictory evidence arrives.
      const current = p.state === 'settled' && (proof.length !== 1 ||
        proof[0].issuerNotice.journal?.status !== 'success') ? 'review' : p.state;
      return { ...item, purchase: {
        state: current, cents: 100, before: p.before, after: p.after, last4: p.last4,
        reference: transaction ? alias('TX', transaction) : null,
      } };
    }) };
    return;
  }
  try {
    const body = ctx.request.body as Record<string, unknown> | null;
    if (process.env.SURF_ISSUER_SANDBOX_COMMANDS !== 'true')
      throw new SandboxError(403, 'Test commands disabled');
    const issuer = izipay('sandbox');
    if (body?.op === 'purchase' || body?.op === 'verify') {
      const { cardId } = body;
      if (typeof cardId !== 'string' || !testCard.test(cardId))
        throw new SandboxError(400, 'Expected a test card');
      const issued = items.filter(i => i.order && i.cardId === cardId && i.status === 'issued');
      const funds = items.filter(i => i.cardId === cardId && i.operation === 'fund');
      const receipt = rows.find(r => r.id === funds[0]?.id)?.receipt;
      if (issued.length !== 1 || funds.length !== 1 || funds[0].status !== 'credited' ||
          receipt?.op !== 'fund' || receipt.netCents === null ||
          receipt.grossCents !== 1000 || receipt.state !== 'credited')
        throw new SandboxError(409, 'Verify one Flex+ issue and one 10 USD top-up first');
      const operationKey = purchaseKey(cardId);
      const targetLock = hash('izipay:' + cardId);
      const fingerprint = hash(JSON.stringify([issued[0].order, cardId, receipt.transferId, 100]));
      const previous = await store.findOne({ where: { operationKey } });
      if (previous && (previous.fingerprint !== fingerprint || !previous.receipt))
        throw new SandboxError(409, 'Check the existing reservation');
      const attempt = await runFlex(body.op, {
        cardId, last4: issued[0].last4 ?? null, transferId: receipt.transferId,
        gross: receipt.grossCents, credited: receipt.netCents,
        events: events.filter(e => e.eventType === 'card.transaction' && e.issuerNotice)
          .map(e => e.issuerNotice),
        previous: previous?.receipt ?? null,
        reserve: async draft => {
          try {
            await store.create({ data: {
              operationKey, fingerprint, targetLock, provider: 'izipay',
              commandKind: 'first_purchase', dashboard: false, receipt: draft,
            } });
          } catch {
            throw new SandboxError(409, 'Already reserved or card busy. Refresh and check.');
          }
        },
        save: async result => {
          await store.update({ where: { operationKey }, data: {
            receipt: result,
            ...(['settled', 'declined'].includes(result.state) && { targetLock: null }),
          } });
        },
      }, issuer);
      ctx.body = { state: attempt.state };
      return;
    }
    if (!issuer.checkTestAccount) throw new SandboxError(403, 'Sandbox unavailable');
    await issuer.checkTestAccount();
    const operationId = body?.operationId;
    if (typeof operationId !== 'string' || !/^[a-f0-9]{32}$/.test(operationId))
      throw new SandboxError(400, 'Invalid operation identifier');
    let command: Record<string, unknown>;
    if (body?.op === 'issue') {
      if (body.product !== 'virtual-card') throw new SandboxError(400, 'Flex+ only');
      command = { op: 'issue', product: 'virtual-card', operationId };
    } else if (body?.op === 'fund') {
      const { cardId, grossCents } = body;
      const order = items.find(item => item.order && item.cardId === cardId && item.status === 'issued');
      if (typeof cardId !== 'string' || !testCard.test(cardId) || !order)
        throw new SandboxError(409, 'Wait for the Flex+ issuance notification');
      if (grossCents !== 1000) throw new SandboxError(400, 'The pilot uses 10 test USD');
      if (items.some(i => i.operation === 'fund' && i.cardId === cardId))
        throw new SandboxError(409, 'A top-up exists. Refresh without sending another one.');
      // The same logical funding request survives tab closes and lost replies.
      command = { op: 'fund', cardId, grossCents,
        operationId: hash('surf:flex:fund:' + cardId).slice(0, 32) };
    } else {
      throw new SandboxError(400, 'Invalid sandbox command');
    }
    await submitSandbox(strapi, command, dashboardActor);
    ctx.status = 202;
    ctx.body = { accepted: true };
  } catch (error) {
    ctx.status = error instanceof SandboxError ? error.status : 503;
    ctx.body = { message: error instanceof SandboxError ? error.message : 'Sandbox temporarily unavailable' };
  }
};
export default middleware;
