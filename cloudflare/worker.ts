/**
 * Experimental Cloudflare Containers adapter for the Strapi admin.
 *
 * SECURITY: Do not configure a public route until Cloudflare Access has an
 * allowlist/MFA policy covering the entire cms.surf.cards hostname.
 * workers_dev=false in Wrangler prevents the default public workers.dev URL.
 *
 * The payment monitor must run independently from this on-demand admin
 * container: this container can sleep, restart, or be redeployed.
 */
import { Container } from "@cloudflare/containers";
import { env } from "cloudflare:workers";

export class SurfStrapi extends Container {
  defaultPort = 1337;
  sleepAfter = "10m";

  async fetch(request: Request): Promise<Response> {
    if ((await this.getState()).status !== "healthy") {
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
    SURF_PROVIDER_MODE: env.SURF_PROVIDER_MODE || "demo",
    ...(env.SURF_PROVIDER_TOKEN ? { SURF_PROVIDER_TOKEN: env.SURF_PROVIDER_TOKEN } : {}),
    ...(env.TATUM_API_KEY ? { TATUM_API_KEY: env.TATUM_API_KEY } : {}),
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

interface SurfEnv {
  SURF_STRAPI: DurableObjectNamespace<SurfStrapi>;
}

const checkoutPrefix = '/dashboard/cards/pay-test/';
const checkoutPaths = new Map([
  [checkoutPrefix, '/sandbox-checkout/index.html'],
  [checkoutPrefix + 'checkout.css', '/sandbox-checkout/checkout.css'],
  [checkoutPrefix + 'checkout.js', '/sandbox-checkout/checkout.js'],
  [checkoutPrefix + 'invoice', '/sandbox-invoice-view'],
]);

async function serveCheckout(request: Request, app: DurableObjectStub<SurfStrapi>) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405 });
  const url = new URL(request.url);
  const path = checkoutPaths.get(url.pathname);
  if (!path) return new Response(null, { status: 404 });
  const headers = new Headers();
  if (path === '/sandbox-invoice-view') {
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

export default {
  async fetch(request: Request, env: SurfEnv): Promise<Response> {
    // Only configure this Worker behind a correctly enforced Cloudflare
    // Access application. A JWT header check alone is NOT authorization.
    const host = new URL(request.url).hostname;
    if (host === "surf.cards") {
      try { return await serveCheckout(request, env.SURF_STRAPI.getByName("cms")); }
      catch { return new Response("Checkout temporarily unavailable", { status: 503,
        headers: { "Retry-After": "10", "Cache-Control": "no-store" } }); }
    }
    if (host !== "cms.surf.cards") {
      return new Response("Not found", { status: 404 });
    }
    if (request.method === "TRACE") {
      return new Response("Method not allowed", { status: 405 });
    }
    try {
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
