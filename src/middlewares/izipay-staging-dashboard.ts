import type { Core } from '@strapi/strapi';
import { timingSafeEqual } from 'node:crypto';
import type { Receipt } from '../finance/issuers/contract';
import { hash, operations, SandboxError } from '../finance/issuers/journal';
import { dashboardActor, reconcileSandbox, submitSandbox } from '../finance/issuers/sandbox';

const path = '/api/izipay-staging-dashboard';
const notices = 'api::webhook-event.webhook-event';
const testCard = /^card_test_[A-Za-z0-9_-]+$/;

type Operation = {
  id: number;
  commandKind: 'issue' | 'fund';
  dashboardCardLock: string | null;
  createdAt: string;
  receipt: Receipt | null;
};
type Event = {
  eventType: 'card.issued' | 'topup.completed';
  providerEventId: string;
  issuerNotice: {
    cardId: string;
    created: number;
    transferId?: string;
    netUsd?: number;
    last4?: string;
    journal?: { amount?: string; currency?: string };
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
    if (data.transferId) return data.transferId === receipt.transferId;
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

function view(row: Operation, event?: Event) {
  const receipt = row.receipt;
  const final = receipt?.state === 'failed' ? 'failed' :
    receipt?.op === 'issue' && event ? 'issued' :
    receipt?.op === 'fund' && receipt.state === 'credited' && event ? 'credited' :
    receipt ? 'pending' : 'review';
  return {
    id: row.id,
    operation: row.commandKind,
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
  const rows: Operation[] = await store.findMany({
    where: { dashboard: true, provider: 'izipay' },
    orderBy: { id: 'desc' },
    limit: 100,
  });
  const events: Event[] = await strapi.db.query(notices).findMany({
    where: {
      provider: 'izipay-sandbox', signatureVerified: true,
      eventType: { $in: ['card.issued', 'topup.completed'] },
    },
    orderBy: { id: 'desc' },
    limit: 250,
  });
  const items = await Promise.all(rows.map(async (row, index) => {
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
    ctx.body = { items };
    return;
  }
  try {
    const body = ctx.request.body as Record<string, unknown> | null;
    const operationId = body?.operationId;
    if (typeof operationId !== 'string' || !/^[a-f0-9]{32}$/.test(operationId))
      throw new SandboxError(400, 'Invalid operation identifier');
    const existing = await store.findOne({
      where: { operationKey: hash('surf:sandbox:' + operationId), dashboard: true },
    });
    let command: Record<string, unknown>;
    if (body?.op === 'issue') {
      command = { op: 'issue', product: body.product, operationId };
    } else if (body?.op === 'fund') {
      const { cardId, grossCents } = body;
      if (typeof cardId !== 'string' || !testCard.test(cardId) ||
        !items.some(item => item.cardId === cardId && item.status === 'issued'))
        throw new SandboxError(409, 'Wait for the card issuance notification');
      if (typeof grossCents !== 'number' || !Number.isSafeInteger(grossCents) ||
        grossCents < 500 || grossCents > 10000)
        throw new SandboxError(400, 'Enter 5 to 100 test USD');
      const lock = hash('izipay:' + cardId);
      const locked = rows.find(row => row.dashboardCardLock === lock);
      if (locked && locked.id !== existing?.id) {
        const acknowledged = items.find(item => item.id === locked.id)?.status;
        if (acknowledged !== 'credited' && acknowledged !== 'failed')
          throw new SandboxError(409, 'Wait for the previous top-up notification');
        await store.updateMany({
          where: { id: locked.id, dashboardCardLock: lock },
          data: { dashboardCardLock: null },
        });
      }
      command = { op: 'fund', cardId, grossCents, operationId };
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
