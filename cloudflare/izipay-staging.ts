import { Container } from '@cloudflare/containers';
import { stagingDashboard } from './izipay-dashboard';

const webhookPath = '/api/issuer-webhooks/izipay/sandbox';
const maxBodyBytes = 65_536;
const secretNames = [
  'DATABASE_URL',
  'APP_KEYS',
  'ADMIN_JWT_SECRET',
  'API_TOKEN_SALT',
  'TRANSFER_TOKEN_SALT',
  'JWT_SECRET',
  'ENCRYPTION_KEY',
  'IZIPAY_SANDBOX_WEBHOOK_SECRET',
] as const;

type StagingEnv = {
  IZIPAY_STAGING: DurableObjectNamespace<SurfIzipayStaging>;
  STAGING_PUBLIC_URL: string;
  IZIPAY_DASHBOARD_ACCESS_KEY?: string;
  IZIPAY_SANDBOX_KEY?: string;
  IZIPAY_SANDBOX_SIGNING_SECRET?: string;
} & Record<(typeof secretNames)[number], string>;

const canRunDashboard = (env: StagingEnv) =>
  /^izpk_test_[A-Za-z0-9_-]+$/.test(env.IZIPAY_SANDBOX_KEY ?? '') &&
  /^izps_[A-Za-z0-9_-]+$/.test(env.IZIPAY_SANDBOX_SIGNING_SECRET ?? '') &&
  /^[A-Za-z0-9_-]{43,100}$/.test(env.IZIPAY_DASHBOARD_ACCESS_KEY ?? '');

function isStagingDatabase(value: string) {
  try {
    const url = new URL(value);
    return (
      url.protocol === 'postgresql:' &&
      url.hostname.endsWith('.neon.tech') &&
      url.pathname === '/surf_izipay_staging'
    );
  } catch {
    return false;
  }
}

export class SurfIzipayStaging extends Container<StagingEnv> {
  defaultPort = 1337;
  sleepAfter = '2m';

  async fetch(request: Request): Promise<Response> {
    if ((await this.getState()).status !== 'healthy') {
      try {
        await this.startAndWaitForPorts({
          ports: this.defaultPort,
          cancellationOptions: {
            abort: request.signal,
            instanceGetTimeoutMS: 60_000,
            portReadyTimeoutMS: 240_000,
            waitInterval: 1_000,
          },
        });
      } catch {
        return new Response(null, { status: 503 });
      }
    }
    return super.fetch(request);
  }

  envVars = {
    NODE_ENV: 'development',
    HOST: '0.0.0.0',
    PORT: '1337',
    PUBLIC_URL: this.env.STAGING_PUBLIC_URL,
    STRAPI_TELEMETRY_DISABLED: 'true',
    SURF_OFFLINE_TESTS: 'true',
    SURF_ENVIRONMENT: 'staging',
    SURF_SEED_PRODUCTS: 'false',
    SURF_PROVIDER: 'izipay',
    SURF_PROVIDER_MODE: 'sandbox',
    SURF_ISSUER_SANDBOX_COMMANDS: String(canRunDashboard(this.env)),
    SURF_SANDBOX_DAILY_LIMIT_CENTS: '10000',
    SURF_IZIPAY_GATEWAY_INBOX: 'false',
    SURF_IZIPAY_GATEWAY_REPORT: 'false',
    AMLBOT_ENABLED: 'false',
    DATABASE_CLIENT: 'postgres',
    DATABASE_SSL: 'true',
    ...Object.fromEntries(secretNames.map(name => [name, this.env[name]])),
    ...(canRunDashboard(this.env) && {
      SURF_IZIPAY_DASHBOARD_ENABLED: 'true',
      IZIPAY_DASHBOARD_ACCESS_KEY: this.env.IZIPAY_DASHBOARD_ACCESS_KEY!,
      IZIPAY_SANDBOX_KEY: this.env.IZIPAY_SANDBOX_KEY!,
      IZIPAY_SANDBOX_SIGNING_SECRET: this.env.IZIPAY_SANDBOX_SIGNING_SECRET!,
    }),
  };
}

function response(status: number) {
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function boundedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(maxBodyBytes);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.slice(0, length);
      if (length + value.byteLength > maxBodyBytes) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export default {
  async fetch(request: Request, env: StagingEnv): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path !== webhookPath) {
      if (!canRunDashboard(env)) return response(404);
      if (!secretNames.every(name => env[name]?.trim()) || !isStagingDatabase(env.DATABASE_URL)) return response(503);
      return stagingDashboard(request, env.STAGING_PUBLIC_URL, env.IZIPAY_DASHBOARD_ACCESS_KEY,
        forward => env.IZIPAY_STAGING.getByName('izipay-staging').fetch(forward));
    }
    if (request.method !== 'POST') return response(405);
    if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      return response(415);
    }
    if (!secretNames.every(name => env[name]?.trim()) || !isStagingDatabase(env.DATABASE_URL)) {
      return response(503);
    }

    // Verify at the edge before waking the container. Strapi verifies the
    // original bytes and deduplicates the event before it commits to Postgres.
    const signature = request.headers.get('X-Izipay-Signature') ?? '';
    if (!/^[0-9a-f]{64}$/i.test(signature)) return response(401);
    const body = await boundedBody(request);
    if (!body) return response(413);
    const bytes = Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16));
    const key = await crypto.subtle.importKey(
      'raw', new TextEncoder().encode(env.IZIPAY_SANDBOX_WEBHOOK_SECRET),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'],
    );
    if (!(await crypto.subtle.verify('HMAC', key, bytes, body))) return response(401);

    const headers = new Headers();
    for (const header of ['Content-Type', 'X-Izipay-Event', 'X-Izipay-Timestamp', 'X-Izipay-Signature']) {
      const value = request.headers.get(header);
      if (value) headers.set(header, value);
    }
    const forward = new Request(env.STAGING_PUBLIC_URL + webhookPath, {
      method: 'POST', headers, body,
    });
    const result = await env.IZIPAY_STAGING.getByName('izipay-staging').fetch(forward);
    await result.body?.cancel();
    return response(result.status);
  },
} satisfies ExportedHandler<StagingEnv>;
