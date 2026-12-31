import { mailHost, mailTest, pilotMail } from './pilot-mail.mjs';
export { ContainerProxy } from '@cloudflare/containers';
import { riskSandbox } from '../src/finance/risk-sandbox';
/**
 * Experimental Cloudflare Containers adapter for the Strapi admin.
 *
 * SECURITY: Do not configure a public route until Cloudflare Access has an
 * allowlist/MFA policy covering the entire cms.surf.cards hostname.
 * workers_dev=false in Wrangler prevents the default public workers.dev URL.
 *
 * A separate Cron Trigger wakes the Nile monitor while invoices are outstanding.
 */
import { maintainSubscription, subscriptionSecret } from "./issuer-subscription.mjs";
import { issuerSummary, readCmsSummary } from "./issuer-summary.mjs";
import { probePilot, probeRelease, reportPilot } from "./readiness.mjs";
import { Container } from "@cloudflare/containers";
import { env } from "cloudflare:workers";
import cardsEntry from "./cards-entry.txt";
import accountModule from "../frontend/src/pages/account-view.mjs";
const accountView = accountModule.replace("export default function SurfDashboardRoute", "function SurfDashboardRoute");
import storefront from "./storefront.txt";
import catalogStyles from "../frontend/src/styles/catalog.css";

export class SurfStrapi extends Container {
  defaultPort = 1337;
  sleepAfter = "10m";

  // Probe only on the first scheduled ticks of a new Worker version.
  async warmRelease(version: string): Promise<void> {
    await probeRelease(this.ctx.storage, version, (request: Request) => this.forwardReady(request));
  }

  async checkMail() {
    return mailTest(this.ctx.storage,env);
  }

  async checkPilot(setting: string) {
    let cmsStatus = 0;
    const result = await probePilot(this.ctx.storage, setting, () =>
      readCmsSummary(env.ADMIN_JWT_SECRET, setting, async (req: Request) => {
        const response = await this.forwardReady(req);
        cmsStatus = response.status;
        return response;
      }));
    if (result?.unavailable) return issuerSummary(env, setting, Date.now(), cmsStatus);
    return result;
  }

  // These are private Durable Object RPCs. No public route can start a job or
  // read the signing secret. The legacy key only manages a fixed subscription.
  async checkSubscription() {
    return maintainSubscription(this.ctx.storage, env, async (until: string, last4: string) => {
      const check = await issuerSummary(env, [until,last4,800,200,150].join(":"));
      return check.priorEmailMatch && check.suffixActive && check.cardListRead && check.balanceRead;
    }, (request: Request) => this.forwardReady(request), () => this.stop());
  }

  async verifyManagedHook(body: Uint8Array, signature: string) {
    const secret = await subscriptionSecret(this.ctx.storage,env);
    return !!secret && verifyIssuerSignature(secret,body,signature);
  }

  async runLiveDeposits(): Promise<void> {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.ADMIN_JWT_SECRET), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode("surf-live-deposits-v1"));
    const auth = Array.from(new Uint8Array(mac),byte=>byte.toString(16).padStart(2,"0")).join("");
    const result = await this.forwardReady(new Request("https://cms.surf.cards/internal-live-deposits", {method:"POST",headers:{"X-Surf-Live-Job":auth}}));
    if (!result.ok) throw new Error("Mainnet reconciliation unavailable");
  }

  async runPendingJob(kind: "nile" | "activation"): Promise<void> {
    const isNile = kind === "nile";
    const watch = isNile ? "nile-watch" : "activation-watch";
    const marker = await this.ctx.storage.get<string>(watch);
    if (!marker) return;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.ADMIN_JWT_SECRET), {name:"HMAC", hash:"SHA-256"}, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(isNile ? "surf-nile-scan-v1" : "surf-activation-relay-v1")));
    const auth = Array.from(mac, byte => byte.toString(16).padStart(2,"0")).join("");
    const result = await this.forwardReady(new Request("https://cms.surf.cards" + (isNile ? "/internal-nile-scan" : "/internal-activation-relay"), {
      method:"POST", headers:{[isNile ? "X-Surf-Nile-Job" : "X-Surf-Activation-Job"]:auth},
    }));
    if (!result.ok) throw new Error("Scheduled Surf job unavailable");
    const body = await result.json() as { pending:boolean };
    if (body.pending === false && Date.now()-Number(marker.split("/")[0]) > 300000) {
      await this.ctx.storage.transaction(async tx => {
        if (await tx.get(watch) === marker) await tx.delete(watch);
      });
    }
  }

  async fetch(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/internal-izipay-readiness" || path === "/internal-live-deposits" || path === "/internal-nile-scan" || path === "/internal-activation-relay") return new Response(null,{status:404});
    const nileOrder = path === "/surf-account-invoices/nile" || path === "/surf-nile-guest-invoice" || path === "/surf-finance/sales/nile" || path === "/surf-finance/sales/nile-first-invoice";
    const activation = path === "/surf-account-invoices/simulate" || path === "/surf-finance/sales/test-receipts" ||
      /^\/surf-finance\/sales\/test\/[a-f0-9-]+\/confirm\/?$/.test(path);
    const watch = nileOrder ? "nile-watch" : "activation-watch";
    if ((!nileOrder && !activation) || request.method !== "POST") return this.forwardReady(request);
    const stamp = () => Date.now() + "/" + crypto.randomUUID();
    await this.ctx.storage.put(watch,stamp());
    const response = await this.forwardReady(request);
    if (response.ok) await this.ctx.storage.put(watch,stamp());
    return response;
  }

  private async forwardReady(request: Request): Promise<Response> {
    if ((await this.getState()).status !== "healthy") {
      if (!env.IZIPAY_FLEX_WEBHOOK_SECRET && env.SURF_IZIPAY_HOOK_STORAGE_KEY) {
        // A missing/corrupt record closes the paid channel, not the whole CMS.
        const secret = await subscriptionSecret(this.ctx.storage,env).catch(() => undefined);
        if (secret) this.envVars.IZIPAY_FLEX_WEBHOOK_SECRET = secret;
        else delete this.envVars.IZIPAY_FLEX_WEBHOOK_SECRET;
      }
      await this.startAndWaitForPorts({
        ports: this.defaultPort,
        cancellationOptions: {
          abort: request.signal,
          instanceGetTimeoutMS: 60_000,
          portReadyTimeoutMS: 240_000,
          waitInterval: 1_000,
        },
      });
    }
    return super.fetch(request);
  }

  // Secrets are injected through Cloudflare Worker Secrets, never committed.
  envVars = {
    NODE_ENV: "production",
    HOST: "0.0.0.0",
    PORT: "1337",
    PUBLIC_URL: "https://cms.surf.cards",
    SURF_ENVIRONMENT: "staging",
    SURF_SEED_PRODUCTS: "true",
    ...(env.SURF_TRON_TREASURY_ADDRESS ? { SURF_TRON_TREASURY_ADDRESS: env.SURF_TRON_TREASURY_ADDRESS } : {}),
    ...(env.SURF_TRON_RECEIVING_KEYSTORE ? { SURF_TRON_RECEIVING_KEYSTORE: env.SURF_TRON_RECEIVING_KEYSTORE } : {}),
    ...(env.SURF_TRON_KEYSTORE_PASSWORD ? { SURF_TRON_KEYSTORE_PASSWORD: env.SURF_TRON_KEYSTORE_PASSWORD } : {}),
    ...(env.SURF_TRON_FEE_LIMIT_SUN ? { SURF_TRON_FEE_LIMIT_SUN: env.SURF_TRON_FEE_LIMIT_SUN } : {}),
    ...(env.SURF_TRON_ACCOUNT_XPUB ? { SURF_TRON_ACCOUNT_XPUB: env.SURF_TRON_ACCOUNT_XPUB } : {}),
    ...(env.SURF_CARD_EMAIL && env.SURF_PILOT_MAIL_KEY ? {
      SURF_PILOT_MAIL_KEY: env.SURF_PILOT_MAIL_KEY,
      SURF_PILOT_MAIL_VERIFIED: env.SURF_PILOT_MAIL_VERIFIED ?? '',
    } : {}),
    ...(env.SURF_CARD_SMTP_URL ? { SURF_CARD_SMTP_URL: env.SURF_CARD_SMTP_URL } : {}),
    ...(env.SURF_CARD_MAIL_FROM ? { SURF_CARD_MAIL_FROM: env.SURF_CARD_MAIL_FROM } : {}),
    ...(env.SURF_ISSUER_PILOT_TOKEN ? { SURF_ISSUER_PILOT_TOKEN: env.SURF_ISSUER_PILOT_TOKEN } : {}),
    ...(env.SURF_REPORTING_ISSUERS ? { SURF_REPORTING_ISSUERS: env.SURF_REPORTING_ISSUERS } : {}),
    ...(env.SURF_PROVIDER ? { SURF_PROVIDER: env.SURF_PROVIDER } : {}),
    ...(env.SURF_FLEX_ISSUER ? { SURF_FLEX_ISSUER: env.SURF_FLEX_ISSUER } : {}),
    ...(env.SURF_BUSINESS_ISSUER ? { SURF_BUSINESS_ISSUER: env.SURF_BUSINESS_ISSUER } : {}),
    ...(env.SURF_ISSUER_SANDBOX_COMMANDS ? { SURF_ISSUER_SANDBOX_COMMANDS: env.SURF_ISSUER_SANDBOX_COMMANDS } : {}),
    ...(env.SURF_SANDBOX_DAILY_LIMIT_CENTS !== undefined ? { SURF_SANDBOX_DAILY_LIMIT_CENTS: env.SURF_SANDBOX_DAILY_LIMIT_CENTS } : {}),
    ...(env.SURF_IZIPAY_GATEWAY_INBOX === "true" && env.IZIPAY_GATEWAY_WEBHOOK_SECRET ? {
      SURF_IZIPAY_GATEWAY_INBOX: "true",
      IZIPAY_GATEWAY_WEBHOOK_SECRET: env.IZIPAY_GATEWAY_WEBHOOK_SECRET,
    } : {}),
    ...(env.SURF_IZIPAY_GATEWAY_REPORT === "true" ? { SURF_IZIPAY_GATEWAY_REPORT: "true" } : {}),
    ...(env.IZIPAY_SANDBOX_WEBHOOK_SECRET ? { IZIPAY_SANDBOX_WEBHOOK_SECRET: env.IZIPAY_SANDBOX_WEBHOOK_SECRET } : {}),
    ...(env.IZIPAY_SANDBOX_KEY ? { IZIPAY_SANDBOX_KEY: env.IZIPAY_SANDBOX_KEY } : {}),
    ...(env.IZIPAY_SANDBOX_SIGNING_SECRET ? { IZIPAY_SANDBOX_SIGNING_SECRET: env.IZIPAY_SANDBOX_SIGNING_SECRET } : {}),
    ...(env.IZIPAY_LIVE_KEY ? { IZIPAY_LIVE_KEY: env.IZIPAY_LIVE_KEY } : {}),
    ...(env.IZIPAY_LIVE_SIGNING_SECRET ? { IZIPAY_LIVE_SIGNING_SECRET: env.IZIPAY_LIVE_SIGNING_SECRET } : {}),
    ...(env.IZIPAY_CARD_KEY ? { IZIPAY_CARD_KEY: env.IZIPAY_CARD_KEY } : {}),
    ...(env.IZIPAY_CARD_SIGNING_SECRET ? { IZIPAY_CARD_SIGNING_SECRET: env.IZIPAY_CARD_SIGNING_SECRET } : {}),
    ...(env.IZIPAY_FLEX_PILOT_KEY ? { IZIPAY_FLEX_PILOT_KEY: env.IZIPAY_FLEX_PILOT_KEY,
      IZIPAY_FLEX_PILOT_SIGNING_SECRET: env.IZIPAY_FLEX_PILOT_SIGNING_SECRET ?? '' } : {}),
    SURF_FLEX_PILOT_EMAIL:env.SURF_FLEX_PILOT_EMAIL ?? "",
    // A verified invitation can hide demo flows before live credentials are configured.
    SURF_BUSINESS_PILOT_EMAIL: env.SURF_BUSINESS_PILOT_EMAIL ?? '',
    SURF_BUSINESS_PILOT_SUBJECT: env.SURF_BUSINESS_PILOT_SUBJECT ?? '',
    // Never select a credential by fallback, and never mix a partial pair.
    ...(env.IZIPAY_FLEX_ISSUE_KEY !== undefined ?
      { IZIPAY_FLEX_ISSUE_KEY: env.IZIPAY_FLEX_ISSUE_KEY } : {}),
    ...(env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET !== undefined ?
      { IZIPAY_FLEX_ISSUE_SIGNING_SECRET: env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET } : {}),
    ...(env.SURF_IZIPAY_BUSINESS_KEY_PIN !== undefined ?
      { SURF_IZIPAY_BUSINESS_KEY_PIN: env.SURF_IZIPAY_BUSINESS_KEY_PIN } : {}),
    ...(env.IZIPAY_FLEX_ISSUE_KEY || env.SURF_IZIPAY_BUSINESS_KEY_PIN ? {
      ...(env.SURF_BUSINESS_AML_MANDATE ? { SURF_BUSINESS_AML_MANDATE: env.SURF_BUSINESS_AML_MANDATE } : {}),
      // The pinned pilot checks receipt custody without moving funds.
      // Only an explicit true can authorize a new issuer debit from custody.
      SURF_BUSINESS_DIRECT_ISSUE: env.SURF_BUSINESS_DIRECT_ISSUE ?? (env.SURF_IZIPAY_BUSINESS_KEY_PIN ? 'verify' : 'false'),
      SURF_BUSINESS_SUBSIDY_MAX_CENTS: env.SURF_BUSINESS_SUBSIDY_MAX_CENTS ?? '',
      SURF_BUSINESS_PILOT_ENABLED: env.SURF_BUSINESS_PILOT_ENABLED ?? 'false',
      SURF_PAID_IZIPAY_ENABLED: env.SURF_PAID_IZIPAY_ENABLED ?? '',
      SURF_PAID_IZIPAY_TOPUP_ENABLED: env.SURF_PAID_IZIPAY_TOPUP_ENABLED ?? '',
      SURF_IZIPAY_MAX_TOPUP_CENTS: env.SURF_IZIPAY_MAX_TOPUP_CENTS ?? '',
      SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS: env.SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS ?? '',
      SURF_IZIPAY_MAX_ISSUE_CENTS: env.SURF_IZIPAY_MAX_ISSUE_CENTS ?? '',
      SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS: env.SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS ?? '',
    } : {}),
    ...(env.IZIPAY_FLEX_WEBHOOK_SECRET ? { IZIPAY_FLEX_WEBHOOK_SECRET: env.IZIPAY_FLEX_WEBHOOK_SECRET } : {}),
    SURF_PROVIDER_MODE: env.SURF_PROVIDER_MODE || "demo",
    ...(env.SURF_CUSTOMER_LEDGER_ENABLED === "true" ? { SURF_CUSTOMER_LEDGER_ENABLED: "true" } : {}),
    ...(env.SURF_PAID_PILOT_EMAIL ? { SURF_PAID_PILOT_EMAIL: env.SURF_PAID_PILOT_EMAIL } : {}),
    ...(env.SURF_PROVIDER_TOKEN ? { SURF_PROVIDER_TOKEN: env.SURF_PROVIDER_TOKEN } : {}),
    ...(env.TATUM_TESTNET_API_KEY ? { TATUM_TESTNET_API_KEY: env.TATUM_TESTNET_API_KEY } : {}),
    ...(env.TATUM_API_KEY ? { TATUM_API_KEY: env.TATUM_API_KEY } : {}),
    ...(env.AMLBOT_ENABLED ? { AMLBOT_ENABLED: env.AMLBOT_ENABLED } : {}),
    ...(env.AMLBOT_ACCESS_ID ? { AMLBOT_ACCESS_ID: env.AMLBOT_ACCESS_ID } : {}),
    ...(env.AMLBOT_ACCESS_KEY ? { AMLBOT_ACCESS_KEY: env.AMLBOT_ACCESS_KEY } : {}),
    ...(env.AMLBOT_REVIEW_PERCENT ? { AMLBOT_REVIEW_PERCENT: env.AMLBOT_REVIEW_PERCENT } : {}),
    ...(env.SCORECHAIN_MODE ? { SCORECHAIN_MODE: env.SCORECHAIN_MODE } : {}),
    ...(env.SCORECHAIN_API_KEY ? { SCORECHAIN_API_KEY: env.SCORECHAIN_API_KEY } : {}),
    ...(env.SCORECHAIN_MIN_SCORE ? { SCORECHAIN_MIN_SCORE: env.SCORECHAIN_MIN_SCORE } : {}),
    TRUST_PROXY: "true",
    DATABASE_CLIENT: "postgres",
    DATABASE_URL: env.DATABASE_URL,
    DATABASE_SSL: "true",
    APP_KEYS: env.APP_KEYS,
    API_TOKEN_SALT: env.API_TOKEN_SALT,
    ADMIN_JWT_SECRET: env.ADMIN_JWT_SECRET,
    TRANSFER_TOKEN_SALT: env.TRANSFER_TOKEN_SALT,
    JWT_SECRET: env.JWT_SECRET,
    ENCRYPTION_KEY: env.ENCRYPTION_KEY,
  };
}

// Use the Container setter so the host handler is registered in the proxy isolate.
SurfStrapi.outboundByHost = { [mailHost]:pilotMail };

interface SurfEnv {
  SURF_PILOT_MAIL_TEST?: string;
  SCORECHAIN_TEST?: { checkOfacTron(): Promise<unknown> };
  SURF_VERSION: { id: string };
  SURF_IZIPAY_PILOT_CHECK?: string;
  SURF_IZIPAY_HOOK_JOB?: string;
  SURF_IZIPAY_HOOK_STORAGE_KEY?: string;
  TATUM_API_KEY?: string;
  IZIPAY_FLEX_WEBHOOK_SECRET?: string;
  SURF_ISSUER_PILOT_TOKEN?: string;
  SURF_STRAPI: DurableObjectNamespace<SurfStrapi>;
  ISSUER_DEMO_LIMIT: { limit(input: {key: string}): Promise<{success: boolean}> };
  NILE_VISITOR_LIMIT: { limit(input: {key: string}): Promise<{success: boolean}> };
}

const checkoutPrefix = '/dashboard/cards/pay-test/';
const checkoutPaths = new Map([
  [checkoutPrefix, '/sandbox-checkout/index.html'],
  [checkoutPrefix + 'checkout.css', '/sandbox-checkout/checkout.css'],
  [checkoutPrefix + 'checkout.js', '/sandbox-checkout/checkout.js'],
  [checkoutPrefix + 'invoice', '/sandbox-invoice-view'],
]);

async function serveCheckout(request: Request, app: DurableObjectStub<SurfStrapi>, path: string) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const headers = new Headers();
  if (path === '/sandbox-invoice-view' || path === '/internal-activation-receipt') {
    const bearer = request.headers.get('Authorization');
    if (!bearer || bearer.length > 100) return new Response(null, { status: 404 });
    headers.set('Authorization', bearer);
  }
  const query = path === '/sandbox-invoice-view' && url.searchParams.get('status') === '1' ? '?status=1' : '';
  const reply = await app.fetch(new Request('https://cms.surf.cards' + path + query, { method: request.method, headers }));
  const resultHeaders = new Headers({
    'Content-Type': reply.headers.get('Content-Type') || 'text/plain',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  return new Response(reply.ok ? reply.body : null, { status: reply.status, headers: resultHeaders });
}

async function boundedBytes(request: Request, limit: number) {
  const reader=request.body?.getReader();
  if (!reader) return null;
  const bytes=new Uint8Array(limit);
  let used=0;
  for (;;) {
    const {done,value}=await reader.read();
    if(done) return bytes.subarray(0,used);
    if(used+value.length>limit){await reader.cancel();return null;}
    bytes.set(value,used);used+=value.length;
  }
}
async function boundedText(request: Request, limit: number) {
  const bytes = await boundedBytes(request, limit);
  return bytes ? new TextDecoder().decode(bytes) : null;
}

async function verifyIssuerSignature(secret: string, body: Uint8Array, signature: string) {
  const bytes = Uint8Array.from(signature.match(/../g)!, byte=>parseInt(byte,16));
  const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  return crypto.subtle.verify('HMAC',key,bytes,body);
}

async function paidIssuerWebhook(request: Request, env: SurfEnv) {
  const status = (code: number) => new Response(null, { status: code, headers: { 'Cache-Control':'no-store' } });
  if (request.method !== 'POST') return status(405);
  if (request.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') return status(415);
  const signature = request.headers.get('X-Izipay-Signature') ?? '';
  const timestamp = request.headers.get('X-Izipay-Timestamp') ?? '';
  const event = request.headers.get('X-Izipay-Event') ?? '';
  const secret = env.IZIPAY_FLEX_WEBHOOK_SECRET;
  if (!secret && !env.SURF_IZIPAY_HOOK_STORAGE_KEY) return status(404);
  if (!/^[0-9a-f]{64}$/i.test(signature) || !/^\d{10}$/.test(timestamp) ||
      !['card.issued','card.failed','card.transaction'].includes(event)) return status(401);
  const created = Number(timestamp);
  const now = Math.floor(Date.now()/1000);
  if (created < now - 4*3600 || created > now+300) return status(401);
  const body = await boundedBytes(request,65536);
  if (!body) return status(413);
  try {
    const app = env.SURF_STRAPI.getByName('cms');
    const valid = secret ? await verifyIssuerSignature(secret,body,signature)
      : await app.verifyManagedHook(body,signature);
    if (!valid) return status(401);
    const reply = await app.fetch(new Request(
      'https://cms.surf.cards/api/issuer-webhooks/izipay/paid-flex', {
        method:'POST', body,
        headers:{'Content-Type':'application/json','X-Izipay-Signature':signature,
          'X-Izipay-Timestamp':timestamp,'X-Izipay-Event':event},
      }));
    return status(reply.status);
  } catch {
    return status(503);
  }
}

async function demoAction(request:Request, env:SurfEnv) {
  const headers={'Cache-Control':'private, no-store'};
  if(request.method!=='POST') return new Response(null,{status:405,headers});
  if(request.headers.get('Origin')!=='https://surf.cards') return new Response(null,{status:403,headers});
  if(request.headers.get('Content-Type')?.split(';')[0]!=='application/json') return new Response(null,{status:415,headers});
  const ip=request.headers.get('CF-Connecting-IP');
  if(!ip || !(await env.ISSUER_DEMO_LIMIT.limit({key:ip})).success) return new Response(null,{status:429,headers});
  const body=await boundedText(request,12000);
  if(!body) return new Response(null,{status:400,headers});
  const reply=await env.SURF_STRAPI.getByName('cms').fetch(new Request('https://cms.surf.cards/surf-dashboard-issuer-demo',{
    method:'POST',headers:{'Content-Type':'application/json'},body
  }));
  if (![200,400].includes(reply.status) || !reply.headers.get('Content-Type')?.includes('application/json'))
    return new Response(null,{status:503,headers});
  return new Response(reply.body,{status:reply.status,headers:{...headers,'Content-Type':'application/json','X-Content-Type-Options':'nosniff'}});
}

async function issueVisitorInvoice(request: Request, env: SurfEnv) {
  const headers = { 'Cache-Control':'private, no-store', 'Referrer-Policy':'no-referrer' };
  const fail = (code: string, status: number) => Response.json({code}, {status, headers});
  if (env.SURF_PROVIDER_MODE !== 'sandbox') return fail('unavailable', 404);
  if (request.method !== 'POST') return fail('method', 405);
  if (request.headers.get('Origin') !== 'https://surf.cards') return fail('origin', 403);
  const type = request.headers.get('Content-Type')?.split(';')[0];
  if (type !== 'application/json' && type !== 'text/plain') return fail('invalid', 415);
  const size = request.headers.get('Content-Length');
  if (size !== null && (!/^\d+$/.test(size) || Number(size) > 1024)) return fail('invalid', 400);
  const ip = request.headers.get('CF-Connecting-IP');
  if (!ip || !(await env.NILE_VISITOR_LIMIT.limit({key:'nile-guest:' + ip})).success)
    return Response.json({code:'limited'}, {status:429, headers:{...headers, 'Retry-After':'60'}});
  const order=await boundedText(request,1024);
  if (!order) return fail('invalid',400);
  let input;
  if (type === 'text/plain') {
    const [slug, qty, nonce, ...extra] = order.split('|');
    if (extra.length) return fail('invalid', 400);
    input = {slug, quantity: Number(qty), nonce};
  } else {
    try { input = JSON.parse(order); } catch { return fail('invalid', 400); }
  }
  if (!input || !['virtual-card','apple-google-pay'].includes(input.slug) ||
      !Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 100 ||
      typeof input.nonce !== 'string' || !/^[a-f0-9]{64}$/.test(input.nonce)) return fail('invalid', 400);
  const {slug, quantity, nonce, cardholderEmail} = input;
  if (cardholderEmail !== undefined && (typeof cardholderEmail !== 'string' || cardholderEmail.length > 260))
    return fail('invalid_email', 422);
  const response = await env.SURF_STRAPI.getByName('cms').fetch(new Request('https://cms.surf.cards/surf-nile-guest-invoice', {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({slug, quantity, nonce, cardholderEmail})
  }));
  if (response.status === 422) {
    const error = await response.json() as {code?: string};
    return fail(error.code === 'email_required' ? 'email_required' : 'invalid_email', 422);
  }
  if (response.status === 400) return fail('invalid_order', 400);
  if (!response.ok) return fail(response.status === 404 ? 'service_updating' : 'network_unavailable', 503);
  const result = await response.json() as {code?:string; checkoutUrl?:string};
  if (result.code === 'wallet_pending') return fail('wallet_pending', 503);
  if (!result.checkoutUrl) return fail('network_unavailable', 503);
  return Response.json({checkoutUrl:result.checkoutUrl}, {headers});
}

async function accountInvoiceApi(request:Request, env:SurfEnv, action:string) {
  const headers={'Cache-Control':'private, no-store','Content-Type':'application/json'};
  const fail=(status:number)=>Response.json({status},{status,headers});
  if (!['list','view','create','business-review','live-tron','live-fund','live-fund-quote','test-card-details','nile','simulate','portfolio','fund','card-name','card-status','card-code','card-details','wallet-acknowledge','card-balance'].includes(action)) return fail(404);
  if (request.method!=='POST') return fail(405);
  if (request.headers.get('Origin')!=='https://surf.cards') return fail(403);
  if (request.headers.get('Content-Type')?.split(';')[0]!=='application/json') return fail(415);
  const authorization=request.headers.get('Authorization') || '';
  if (!/^Bearer [A-Za-z0-9_.-]{16,4096}$/.test(authorization)) return fail(401);
  const limiter=['create','business-review','live-tron','live-fund','live-fund-quote','test-card-details','nile','simulate','fund','card-name','card-status','card-code','card-details','wallet-acknowledge'].includes(action)?env.NILE_VISITOR_LIMIT:env.ISSUER_DEMO_LIMIT;
  const ip=request.headers.get('CF-Connecting-IP');
  if (!ip || !(await limiter.limit({key:'account-invoice:'+ip})).success) return fail(429);
  const body=await boundedText(request,1024);
  if (!body) return fail(400);
  try {
    const response=await env.SURF_STRAPI.getByName('cms').fetch(new Request('https://cms.surf.cards/surf-account-invoices/'+action,{
      method:'POST',headers:{'Content-Type':'application/json',authorization},body,
    }));
    if (!response.ok) return fail([400,401,404,422,429].includes(response.status)?response.status:503);
    return new Response(response.body,{headers});
  } catch { return fail(503); }
}

// The production Pages project serves a compiled React storefront. Adapt only its two
// account route elements, inside its existing auth guard and Router. Other routes
// keep their original code. Check the production bundle anchors in the release test.
function connectAccountRoutes(source: string) {
  const bindings = 'React:_,Shell:Wr,Icon:j,H:F,C:I,Catalog:Yr,Networks:qr,useIdentity:Vr,useLocation:vt';
  const originalHome = 'path:`/dashboard`,element:(0,A.jsx)(Kr,{})';
  const originalCards = 'path:`/dashboard/cards`,element:(0,A.jsx)(Yr,{})';
  if (!source.includes(originalHome) || !source.includes(originalCards)) return source;
  // Append the owner's cards below the original full-width pricing grid. The catalogue,
  // quantity controls and sidebar continue to be rendered by the Pages component.
  const catalogStart = 'function Yr(){let[e,t]=(0,_.useState)(1)';
  const catalogEnd = 'Choose the same network in your wallet. Your card is issued after payment confirmation.`})]})]})]})}';
  if (!source.includes(catalogStart) || !source.includes(catalogEnd)) return source;
  return source
    .replace(catalogStart, catalogStart.replace('Yr()', 'Yr({accountFooter=null,ownedCount=0}={})'))
    .replace(catalogEnd, catalogEnd.slice(0,-4) + ',accountFooter]})}')
    .replace('className:I.backBtn,to:`/dashboard`,children:`← Back to cards`', 'className:I.backBtn,to:ownedCount?"/dashboard/cards#owned-cards":"/dashboard",children:ownedCount?"Your cards ("+ownedCount+") ↓":"← Back to cards"')
    .replace(originalHome, 'path:`/dashboard`,element:(0,A.jsx)(SurfDashboardRoute,{page:"home",'+bindings+'})')
    .replace(originalCards, 'path:`/dashboard/cards`,element:(0,A.jsx)(SurfDashboardRoute,{page:"cards",'+bindings+'})')
    + '\n;' + accountView;
}

export default {
  async scheduled(_event: ScheduledController, env: SurfEnv, ctx: ExecutionContext) {
    const app = env.SURF_STRAPI.getByName("cms");
    ctx.waitUntil(app.warmRelease(env.SURF_VERSION.id));
    if (env.SURF_PILOT_MAIL_TEST) ctx.waitUntil(app.checkMail().then(result => {
      if (result) console.info("Surf mail test " + JSON.stringify(result));
    }));
    if (env.SURF_IZIPAY_HOOK_JOB) ctx.waitUntil(app.checkSubscription().then(flags => {
      if (flags) console.info("Surf webhook status " + JSON.stringify(flags));
    }));
    const check = env.SURF_IZIPAY_PILOT_CHECK;
    if (check) ctx.waitUntil(reportPilot(() => app.checkPilot(check), console.info, env));
    if (env.TATUM_API_KEY) ctx.waitUntil(app.runLiveDeposits());
    ctx.waitUntil(app.runPendingJob("nile"));
    ctx.waitUntil(app.runPendingJob("activation"));
  },
  async fetch(request: Request, env: SurfEnv): Promise<Response> {
    // Only configure this Worker behind a correctly enforced Cloudflare
    // Access application. A JWT header check alone is NOT authorization.
    const url = new URL(request.url);
    const host = url.hostname;
    if (host === "surf.cards") {
      if (url.pathname === '/dashboard/issuer-webhooks/izipay') return paidIssuerWebhook(request,env);
      if (['/register', '/register/', '/dashboard/email-code', '/dashboard/email-code/'].includes(url.pathname) &&
          ['GET', 'HEAD'].includes(request.method)) {
        const origin = await fetch(request);
        if (origin.ok && origin.headers.get('X-Surf-UI') === 'source-v1') return origin;
      }
      if (/^\/register\/?$/.test(url.pathname) && ['GET', 'HEAD'].includes(request.method)) {
        const signup = new URL('/dashboard/email-code', url);
        signup.searchParams.set('intent', 'signup');
        const next = url.searchParams.get('next');
        signup.searchParams.set('next', next === 'lab' || next === 'cards' ? next : 'dashboard');
        return new Response(null, { status: 302, headers: { Location: signup.href, 'Cache-Control': 'no-store' } });
      }
      if (url.pathname === checkoutPrefix + 'catalog.css') {
        if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405 });
        return new Response(request.method === 'HEAD' ? null : catalogStyles, { headers: {
          'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff',
        } });
      }
      if (url.pathname === '/dashboard/payment-lab/activation-receipt') {
        const proof = request.headers.get('Authorization') ?? '';
        if (request.method !== 'GET' || !/^Bearer [a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(proof))
          return new Response(null,{status:404,headers:{'Cache-Control':'no-store'}});
        const ip = request.headers.get('CF-Connecting-IP');
        if (!ip || !(await env.ISSUER_DEMO_LIMIT.limit({key:'activation-receipt:'+ip})).success)
          return new Response(null,{status:429,headers:{'Cache-Control':'no-store'}});
        return serveCheckout(request,env.SURF_STRAPI.getByName('cms'),'/internal-activation-receipt');
      }
      if (url.pathname === '/dashboard/payment-lab' && ['GET','HEAD'].includes(request.method)) {
        const id = url.searchParams.get('invoice'), slug = url.searchParams.get('product');
        const target = new URL('/dashboard/email-code?next=dashboard',url);
        if (id && /^[0-9a-f-]{36}$/.test(id)) {
          target.pathname = '/dashboard/cards'; target.search = new URLSearchParams({invoice:id}).toString();
        } else if (['virtual-card','apple-google-pay'].includes(slug ?? '')) {
          target.pathname = '/dashboard/cards'; target.search = new URLSearchParams({buy:slug!,quantity:url.searchParams.get('quantity') || '1'}).toString();
        }
        return new Response(null,{status:302,headers:{Location:target.href,'Cache-Control':'no-store'}});
      }
      if (url.pathname.startsWith('/dashboard/account-api/'))
        return accountInvoiceApi(request,env,url.pathname.slice('/dashboard/account-api/'.length));
      if (url.pathname.startsWith('/dashboard/payment-lab/api/'))
        return accountInvoiceApi(request,env,url.pathname.slice('/dashboard/payment-lab/api/'.length));
      const accountPages:Record<string,string>={
        '/dashboard/email-code':'/customer-checkout/email.html',
        '/dashboard/email-code/auth.css':'/customer-checkout/auth/auth.css',
        '/dashboard/email-code/surf-logo.png':'/customer-checkout/auth/surf-logo.png',
        '/dashboard/email-code/close.png':'/customer-checkout/auth/close.png',
        '/dashboard/email-code/wallet-desktop.webp':'/customer-checkout/auth/wallet-desktop.webp',
        '/dashboard/email-code/hero-desktop.webp':'/customer-checkout/auth/hero-desktop.webp',
        '/dashboard/payment-lab/ui.js':'/customer-checkout/ui.js',
        '/dashboard/payment-lab/auth.js':'/customer-checkout/auth.js',
        '/dashboard/payment-lab/ui.css':'/customer-checkout/ui.css',
      };
      if (Object.hasOwn(accountPages,url.pathname)) {
        const page=await serveCheckout(request,env.SURF_STRAPI.getByName('cms'),accountPages[url.pathname]);
        const headers=new Headers(page.headers);
        headers.set('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self' https://api.surf.cards; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        return new Response(page.body,{status:page.status,headers});
      }
      if (url.pathname==='/dashboard/issuer-demo/run') return demoAction(request,env);
      const demoPage=url.pathname==='/dashboard' && url.searchParams.get('issuer')==='demo';
      if (demoPage || ['/dashboard/issuer-demo/ui.js','/dashboard/issuer-demo/ui.css'].includes(url.pathname)){
        const path=demoPage?'/issuer-demo/index.html':url.pathname.slice('/dashboard'.length);
        return serveCheckout(request,env.SURF_STRAPI.getByName('cms'),path);
      }
      if (url.pathname.startsWith('/assets/index-')) {
        const origin = await fetch(request);
        if (request.method !== 'GET' || origin.status !== 200 || request.headers.has('Range') ||
            !/^\/assets\/index-[\w-]+\.js$/.test(url.pathname) ||
            !/javascript/.test(origin.headers.get('Content-Type') || '')) return origin;
        // A client-side link from the landing page does not request fresh dashboard HTML.
        // Load the optional Cards feature on that navigation; ordinary pages keep their existing UI.
        const bootstrap = "\n;(()=>{function cards(){if(['/dashboard','/dashboard/cards','/login','/register'].includes(location.pathname))import('/dashboard/cards/pay-test/cards-entry.js').catch(()=>{});}cards();window.navigation?.addEventListener('currententrychange',cards);window.addEventListener('popstate',cards);document.addEventListener('click',e=>{const a=e.target?.closest?.('a');if(['/dashboard','/dashboard/cards','/login','/register'].includes(a?.pathname))import('/dashboard/cards/pay-test/cards-entry.js').catch(()=>{});},true);})();\n";
        const headers = new Headers(origin.headers);
        for (const header of ['Content-Length','Content-Encoding','ETag','Last-Modified','Content-MD5','Content-Digest']) headers.delete(header);
        headers.set('Cache-Control','public, max-age=300, must-revalidate');
        return new Response(connectAccountRoutes(await origin.text()) + '\n;' + storefront + bootstrap, {headers});
      }
      if (url.pathname === checkoutPrefix + 'new') {
        try { return await issueVisitorInvoice(request, env); }
        catch { return Response.json({code:'unavailable'}, {status:503, headers:{'Cache-Control':'no-store'}}); }
      }
      const invoicePage = url.pathname === '/dashboard/cards' && url.searchParams.get('step') === 'payment' && url.searchParams.get('test') === 'nile';
      if (!invoicePage && !url.pathname.startsWith(checkoutPrefix)) {
        const origin = await fetch(request);
        if (origin.headers.get('X-Surf-UI') === 'source-v1' || !(url.pathname === '/dashboard' || url.pathname.startsWith('/dashboard/')) || request.method !== 'GET' || origin.status !== 200 ||
            !origin.headers.get('Content-Type')?.includes('text/html')) return origin;
        return new HTMLRewriter().on('body', { element(body) {
          body.append('<script defer src="/dashboard/cards/pay-test/cards-entry.js"></script>', { html: true });
        } }).transform(origin);
      }
      if (url.pathname === checkoutPrefix + 'cards-entry.js') {
        if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, {status: 405});
        return new Response(request.method === 'HEAD' ? null : cardsEntry, {headers: {
          'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=300',
          'X-Content-Type-Options': 'nosniff',
        }});
      }
      const path = invoicePage ? '/sandbox-checkout/index.html' : checkoutPaths.get(url.pathname);
      if (!path) return new Response(null, { status: 404 });
      try { return await serveCheckout(request, env.SURF_STRAPI.getByName("cms"), path); }
      catch { return new Response("Checkout temporarily unavailable", { status: 503,
        headers: { "Retry-After": "10", "Cache-Control": "no-store" } }); }
    }
    if (host !== "cms.surf.cards") {
      return new Response("Not found", { status: 404 });
    }
    // The visitor endpoint is available only through the public route with its origin and rate checks.
    // Normalize the path before forwarding to Koa, which also accepts optional trailing slashes.
    const cmsPath = url.pathname.replace(/\/+$/, '');
    if (cmsPath === '/internal-live-deposits' || cmsPath === '/api/issuer-webhooks/izipay/paid-flex' || cmsPath.startsWith('/internal-activation-') || cmsPath === '/api/card-activations/receive' || cmsPath.startsWith('/surf-account-invoices/') || cmsPath.startsWith('/api/auth/email-code/') || cmsPath === '/surf-nile-guest-invoice' || cmsPath === '/internal-nile-guest' || cmsPath === '/surf-dashboard-issuer-demo') return new Response(null, {status:404});
    if (request.method === "TRACE") {
      return new Response("Method not allowed", { status: 405 });
    }
    try {
      if (request.method === 'POST' && url.pathname === '/surf-finance/risk-sandbox' && env.SCORECHAIN_TEST) {
        const auth = await env.SURF_STRAPI.getByName("cms").fetch(request);
        if (auth.status !== 200 || auth.headers.get('X-Surf-Risk-Fixture') !== 'ofac-tron-v1') return auth;
        let reply: unknown;
        try { reply = await env.SCORECHAIN_TEST.checkOfacTron(); }
        catch { reply = null; }
        return Response.json({source:'rpc', ...riskSandbox(reply)}, {
          headers:{'Cache-Control':'private, no-store'},
        });
      }
      return await env.SURF_STRAPI.getByName("cms").fetch(request);
    } catch (error) {
      // An instance can stop between the readiness check and the proxied request.
      // Only a browser navigation can refresh itself; do not replay a write.
      console.error("Strapi container request failed", error instanceof Error ? error.name : "unknown");
      const navigation = request.method === "GET" && request.headers.get("Accept")?.includes("text/html");
      const headers = { "Cache-Control": "no-store", "Retry-After": "10" };
      if (navigation) {
        return new Response(
          '<!doctype html><html lang="ru"><meta charset="utf-8"><meta http-equiv="refresh" content="10"><title>Surf Card CMS</title><h1>Strapi временно недоступна</h1><p>Повторная попытка через 10 секунд.</p></html>',
          { status: 503, headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } },
        );
      }
      return Response.json({ error: "CMS temporarily unavailable" }, { status: 503, headers });
    }
  },
};
