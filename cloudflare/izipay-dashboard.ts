import template from './izipay-dashboard.html';

export const dashboardAPI = '/api/izipay-staging-dashboard';
const sessionName = '__Host-surf-izipay-stage';
const lifetime = 8 * 60 * 60;
const json = 'application/json';
const nonce = () => crypto.randomUUID().replaceAll('-', '');

function bytes(value: string) { return new TextEncoder().encode(value); }

const importHmac = (secret: string) => crypto.subtle.importKey(
  'raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'],
);

function unsignedResponse(status: number) {
  return new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });
}

function page(cookieActive: boolean) {
  const challenge = nonce();
  return new Response(template.replaceAll('__NONCE__', challenge).replace('__SIGNED_IN__', String(cookieActive)), {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${challenge}'; style-src 'nonce-${challenge}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function makeCookie(value: string, ttl: number) {
  return `${sessionName}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${ttl}`;
}

export async function stagingDashboard(
  request: Request,
  origin: string,
  secret: string | undefined,
  forward: (request: Request) => Promise<Response>,
) {
  const url = new URL(request.url);
  const api = url.pathname === dashboardAPI;
  const session = url.pathname === '/dashboard/session';
  if (!api && !session && !['/dashboard', '/dashboard/cards', '/dashboard/add-money'].includes(url.pathname)) {
    return unsignedResponse(404);
  }
  if (url.origin !== origin || !secret || !/^[A-Za-z0-9_-]{43,100}$/.test(secret)) {
    return unsignedResponse(503);
  }
  if (request.method === 'POST' && request.headers.get('Origin') !== origin) {
    return unsignedResponse(403);
  }
  const key = await importHmac(secret);
  const cookies = request.headers.get('Cookie') ?? '';
  const token = cookies.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith(sessionName + '='))
    ?.slice(sessionName.length + 1);
  const [expires, signature] = token?.split('.') ?? [];
  const active = /^\d{10}$/.test(expires ?? '') && Number(expires) > Math.floor(Date.now() / 1000) &&
    /^[0-9a-f]{64}$/.test(signature ?? '') &&
    await crypto.subtle.verify('HMAC', key,
      Uint8Array.from(signature.match(/../g)!, pair => parseInt(pair, 16)), bytes('session:' + expires));
  if (!api && !session) return request.method === 'GET' ? page(active) : unsignedResponse(405);
  if (session) {
    if (request.method !== 'POST') return unsignedResponse(405);
    if (!(request.headers.get('Content-Type') ?? '').startsWith(json)) return unsignedResponse(415);
    if (Number(request.headers.get('Content-Length') ?? 0) > 512) return unsignedResponse(413);
    const raw = await request.text();
    if (raw.length > 512) return unsignedResponse(413);
    let data;
    try { data = JSON.parse(raw); } catch { return unsignedResponse(400); }
    if (!data || typeof data !== 'object') return unsignedResponse(400);
    if (data.logout === true) return new Response(null, {
      status: 204, headers: { 'Set-Cookie': makeCookie('', 0), 'Cache-Control': 'no-store' },
    });
    const pass = data.passcode;
    if (typeof pass !== 'string' || pass.length !== secret.length) return unsignedResponse(401);
    const candidate = await importHmac(pass);
    const proof = await crypto.subtle.sign('HMAC', candidate, bytes('login'));
    if (!(await crypto.subtle.verify('HMAC', key, proof, bytes('login')))) return unsignedResponse(401);
    const until = String(Math.floor(Date.now() / 1000) + lifetime);
    const signed = await crypto.subtle.sign('HMAC', key, bytes('session:' + until));
    const hex = Array.from(new Uint8Array(signed), value => value.toString(16).padStart(2, '0')).join('');
    return new Response(null, {
      status: 204, headers: { 'Set-Cookie': makeCookie(until + '.' + hex, lifetime), 'Cache-Control': 'no-store' },
    });
  }
  if (!active) return unsignedResponse(401);
  if (request.method !== 'GET' && request.method !== 'POST') return unsignedResponse(405);
  if (request.method === 'POST' && !(request.headers.get('Content-Type') ?? '').startsWith(json)) {
    return unsignedResponse(415);
  }
  const body = request.method === 'POST' ? await request.text() : undefined;
  if (body && body.length > 512) return unsignedResponse(413);
  const result = await forward(new Request(origin + dashboardAPI, {
    method: request.method,
    headers: { 'Content-Type': json, 'X-Surf-Staging-Bridge': secret },
    body,
  }));
  return new Response(result.body, {
    status: result.status,
    headers: { 'Content-Type': json, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
