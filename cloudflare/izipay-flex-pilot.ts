import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  cents,
  number,
  record,
  requestJson,
  requireValue,
  type Notice,
} from '../src/finance/issuers/contract';
import { izipayLiveCardNotice } from '../src/finance/issuers/izipay-notice';

const webhookPath = '/api/issuer-webhooks/izipay/live';
const product = 'Flex+';
const cardType = 'mastercard_online';
const referencePattern = /^surf-flex-pilot-[a-f0-9]{32}$/;
const limit = 65536;
const noCache = { 'Cache-Control': 'no-store' };

interface Env {
  FLEX_INBOX: DurableObjectNamespace<FlexPilotInbox>;
  FLEX_PILOT_OPERATOR_KEY?: string;
  IZIPAY_LIVE_KEY?: string;
  IZIPAY_LIVE_SIGNING_SECRET?: string;
  IZIPAY_LIVE_CARD_WEBHOOK_SECRET?: string;
}

const status = (code: number) => new Response(null, { status: code, headers: noCache });
const json = (value: unknown) => Response.json(value, { headers: noCache });
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest();

function operator(request: Request, key?: string) {
  const header = request.headers.get('Authorization') ?? '';
  return !!key && /^[a-zA-Z0-9_-]{43,100}$/.test(key) && header.length <= 107 &&
    timingSafeEqual(digest(header), digest('Bearer ' + key));
}

async function body(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function nullableCents(value: unknown) {
  return value == null ? null : cents(value);
}

function count(value: unknown) {
  if (value == null) return null;
  const result = number(value);
  requireValue(Number.isSafeInteger(result) && result >= 0);
  return result;
}

// Keep the one allowed upstream action explicit. Installing the key does not
// install a client for issuing or funding real cards.
async function terms(env: Env) {
  const key = env.IZIPAY_LIVE_KEY;
  if (!key || !/^izpk_live_[A-Za-z0-9_-]+$/.test(key)) return status(503);
  const path = '/api/v1/balance';
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + key,
    'User-Agent': 'SurfCards-IZIPAY/1.0',
  };
  if (env.IZIPAY_LIVE_SIGNING_SECRET) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    headers['X-Timestamp'] = timestamp;
    headers['X-Signature'] = createHmac('sha256', env.IZIPAY_LIVE_SIGNING_SECRET)
      .update([timestamp, 'GET', path, ''].join('\n')).digest('hex');
  }
  const response = await requestJson('https://izipay.me' + path, headers);
  const data = record(response.data);
  const account = record(data.account_balance);
  requireValue(response.success === true && ![response, data, account].some(row => row.sandbox === true));
  const pricing = record(data.pricing);
  const limits = record(data.limits);
  const fees = record(pricing.topup_network_fee_by_network ?? {});
  const topUpPercent = pricing.visa_topup_commission_pct == null
    ? null : number(pricing.visa_topup_commission_pct);
  requireValue(topUpPercent == null || topUpPercent >= 0 && topUpPercent <= 100);
  return json({
    product,
    cardType,
    liveWrites: false,
    balanceCents: cents(account.balance_usd),
    issueCents: nullableCents(pricing.visa_issue_usd),
    topUpPercent,
    networkFeesCents: Object.fromEntries(
      ['trc20', 'bsc', 'polygon', 'eth'].map(network => [network, nullableCents(fees[network])]),
    ),
    requestsPerMinute: count(limits.rate_limit_per_min),
    cardsPerDay: count(limits.max_cards_per_day),
    cardsUsedToday: count(limits.cards_used_today),
    cardsRemainingToday: count(limits.cards_remaining_today),
  });
}

type CardNotice = Notice & { details: Extract<Notice['details'], { cardId: string }> };

export class FlexPilotInbox extends DurableObject<Env> {
  private get sql() { return this.ctx.storage.sql; }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec('CREATE TABLE IF NOT EXISTS cards (card_id TEXT PRIMARY KEY, client_ref TEXT NOT NULL UNIQUE)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (
      seq INTEGER PRIMARY KEY, event_id TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, type TEXT NOT NULL,
      card_id TEXT NOT NULL, related_id TEXT, created INTEGER NOT NULL
    )`);
  }

  list() {
    return this.sql.exec(`SELECT event_id, type, card_id, related_id, created
      FROM events ORDER BY seq DESC LIMIT 20`).toArray();
  }

  accept(notice: CardNotice, hash: string, issuedRef: string | null) {
    const { cardId, created, transactionId, transferId } = notice.details;
    return this.ctx.storage.transactionSync(() => {
      const previous = this.sql.exec<{ hash: string }>(
        'SELECT hash FROM events WHERE event_id = ?', notice.id,
      ).toArray()[0];
      if (previous) return previous.hash === hash ? 204 : 409;

      const binding = this.sql.exec<{ client_ref: string }>(
        'SELECT client_ref FROM cards WHERE card_id = ?', cardId,
      ).toArray()[0];
      if (binding && issuedRef && binding.client_ref !== issuedRef) return 409;
      if (!binding) {
        if (!issuedRef) return 204;
        const existing = this.sql.exec(
          'SELECT card_id FROM cards WHERE client_ref = ?', issuedRef,
        ).toArray()[0];
        if (existing) return 409;
        this.sql.exec('INSERT INTO cards VALUES (?, ?)', cardId, issuedRef);
      }
      this.sql.exec(`INSERT INTO events (event_id, hash, type, card_id, related_id, created)
        VALUES (?, ?, ?, ?, ?, ?)`, notice.id, hash, notice.type, cardId, transactionId ?? transferId ?? null, created);
      return 204;
    });
  }
}

function onlineIssue(raw: Buffer) {
  const data = record(record(JSON.parse(raw.toString('utf8'))).data);
  // The issuer's event supplies a masked number and the client reference.
  // Both are required to bind a card to this pilot. Wallet cards use another range.
  return typeof data.client_card_ref === 'string' && referencePattern.test(data.client_card_ref) &&
    typeof data.card_number_masked === 'string' && /^(5378|2234)[\d*]{0,11}\d{4}$/.test(data.card_number_masked) &&
    data.card_number_masked.includes('*') ? data.client_card_ref : null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.search) return status(404);
    if (url.pathname === '/healthz') return request.method === 'GET' ? status(204) : status(405);
    if (url.pathname === webhookPath) {
      if (request.method !== 'POST') return status(405);
      const secret = env.IZIPAY_LIVE_CARD_WEBHOOK_SECRET;
      if (!secret || [env.IZIPAY_LIVE_KEY, env.IZIPAY_LIVE_SIGNING_SECRET, env.FLEX_PILOT_OPERATOR_KEY].includes(secret))
        return status(503);
      if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) return status(415);
      const raw = await body(request).catch(() => undefined);
      if (raw === undefined) return status(400);
      if (raw === null) return status(413);
      let notice: Notice | null;
      let issuedRef: string | null = null;
      try {
        notice = izipayLiveCardNotice(raw, name => request.headers.get(name) ?? '', secret);
        if (notice?.type === 'card.issued') issuedRef = onlineIssue(raw);
      } catch {
        return status(401);
      }
      if (!notice || !('cardId' in notice.details)) return status(204);
      if (notice.type === 'card.issued' && !issuedRef) return status(204);
      try {
        const inbox = env.FLEX_INBOX.getByName('flex-live');
        return status(await inbox.accept(notice as CardNotice, digest(raw).toString('hex'), issuedRef));
      } catch {
        return status(503);
      }
    }
    if (!['/operator/terms', '/operator/events'].includes(url.pathname) ||
      !operator(request, env.FLEX_PILOT_OPERATOR_KEY)) return status(404);
    if (request.method !== 'GET') return status(405);
    try {
      if (url.pathname === '/operator/terms') return await terms(env);
      return json({ events: await env.FLEX_INBOX.getByName('flex-live').list() });
    } catch {
      return status(502);
    }
  },
};
