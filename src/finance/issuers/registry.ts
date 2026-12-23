import { izipayGatewayNotice, izipayLiveCardNotice } from './izipay-notice';
import {
  identifier,
  requireValue,
  type IssuerAdapter,
  type Mode,
  type Product,
} from './contract';
import { usdtCryptoCard } from './usdtcryptocard';
import { izipay } from './izipay';

type Scope = 'admin' | 'customer';
type Factory = (scope: Scope) => IssuerAdapter;
type Registration = {
  name: string;
  documentation: string;
  products: readonly Product[];
  allowAdminTestCommands?: boolean;
  webhookSecret?: () => string | undefined;
} & ({ live: Factory; sandbox?: Factory } | { live?: never; sandbox: Factory });

// Server-only allowlist. The keys are durable routing IDs stored on orders.
// Never load module names, hosts, credential names or factories from a request.
const definitions = {
  usdtcryptocard: {
    name: 'USDT Crypto Card',
    documentation: 'https://usdtcryptocard.com/en/api-docs',
    products: ['virtual-card', 'apple-google-pay'],
    live: usdtCryptoCard,
  },
  izipay: {
    name: 'IZIPAY Business',
    documentation: 'https://izipay.me/api-docs/',
    products: ['virtual-card', 'apple-google-pay'],
    live: (scope: Scope) => izipay('live', scope),
    sandbox: (scope: Scope) => izipay('sandbox', scope),
    allowAdminTestCommands: true,
    webhookSecret: () => process.env.IZIPAY_SANDBOX_WEBHOOK_SECRET,
  },
} satisfies Record<string, Registration>;

export type ProviderId = keyof typeof definitions;
const legacy: ProviderId = 'usdtcryptocard';
export const registeredIssuers = Object.freeze(
  Object.keys(definitions) as ProviderId[],
);

export function providerId(value: unknown): ProviderId {
  if (typeof value !== 'string' || !Object.hasOwn(definitions, value))
    throw new Error('Unknown card provider');
  return value as ProviderId;
}

export function registration(id: ProviderId): Registration {
  return definitions[providerId(id)];
}

export function defaultIssuer() {
  return providerId(process.env.SURF_PROVIDER ?? legacy);
}

export function providerForProduct(slug: unknown): ProviderId {
  if (slug !== 'virtual-card' && slug !== 'apple-google-pay')
    throw new Error('Unknown card product');
  const key =
    slug === 'virtual-card' ? 'SURF_FLEX_ISSUER' : 'SURF_BUSINESS_ISSUER';
  const id = providerId(process.env[key] ?? legacy);
  if (!registration(id).live || !registration(id).products.includes(slug))
    throw new Error('Unsupported issuer product');
  return id;
}

export function adapterFor(
  id: ProviderId,
  mode: Mode,
  scope: Scope = 'admin',
): IssuerAdapter {
  requireValue(mode === 'sandbox' || mode === 'live');
  requireValue(scope === 'admin' || scope === 'customer');
  const factory = registration(id)[mode];
  if (!factory) throw new Error('Unsupported issuer environment');
  const adapter = factory(scope);
  requireValue(adapter.id === id && adapter.mode === mode);
  if (mode === 'live' || scope === 'customer')
    requireValue(!adapter.submitTest);
  return adapter;
}

// A reporting allowlist never enables callbacks or commands.
export function sandboxWebhook(value: string) {
  if (
    process.env.SURF_PROVIDER_MODE !== 'sandbox' ||
    process.env.SURF_PROVIDER !== value ||
    !Object.hasOwn(definitions, value)
  )
    return null;
  const id = providerId(value);
  const def = registration(id);
  const secret = def.webhookSecret?.();
  if (!def.sandbox || !secret?.trim()) return null;
  const adapter = adapterFor(id, 'sandbox');
  if (!adapter.verifyTestNotice) return null;
  return {
    namespace: id + '-sandbox',
    verify: (raw: Buffer, header: (name: string) => string) =>
      adapter.verifyTestNotice!(raw, header, secret),
  };
}

// Receiving signed gateway events must never enable reporting or card commands.
export function gatewayWebhook(issuer: string) {
  const secret = process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET;
  if (
    issuer !== 'izipay' ||
    process.env.SURF_IZIPAY_GATEWAY_INBOX !== 'true' ||
    !dedicatedWebhookSecret(secret, process.env.IZIPAY_LIVE_CARD_WEBHOOK_SECRET)
  )
    return null;
  return {
    namespace: 'izipay-gateway',
    verify: (raw: Buffer, header: (name: string) => string) =>
      izipayGatewayNotice(raw, header, secret),
  };
}

function dedicatedWebhookSecret(
  secret: string | undefined,
  otherLiveWebhookSecret: string | undefined,
): secret is string {
  return (
    !!secret?.trim() &&
    secret === secret.trim() &&
    ![
      otherLiveWebhookSecret,
      process.env.IZIPAY_SANDBOX_WEBHOOK_SECRET,
      process.env.IZIPAY_LIVE_SIGNING_SECRET,
      process.env.IZIPAY_SANDBOX_SIGNING_SECRET,
      process.env.IZIPAY_CARD_SIGNING_SECRET,
      process.env.IZIPAY_LIVE_KEY,
      process.env.IZIPAY_CARD_KEY,
      process.env.IZIPAY_SANDBOX_KEY,
    ].includes(secret)
  );
}

export function liveCardWebhook(issuer: string) {
  const secret = process.env.IZIPAY_LIVE_CARD_WEBHOOK_SECRET;
  if (
    issuer !== 'izipay' ||
    process.env.SURF_PROVIDER_MODE !== 'live' ||
    process.env.SURF_IZIPAY_LIVE_CARD_INBOX !== 'true' ||
    !dedicatedWebhookSecret(secret, process.env.IZIPAY_GATEWAY_WEBHOOK_SECRET)
  )
    return null;
  return {
    namespace: 'izipay-live-card',
    verify: (raw: Buffer, header: (name: string) => string) =>
      izipayLiveCardNotice(raw, header, secret),
  };
}

// Keep the existing UNIQUE constraint. Legacy IDs have no colon. A new
// provider's ID cannot collide with a legacy card or be used on another route.
export function storedCardId(id: ProviderId, external: string) {
  return (providerId(id) === legacy ? '' : id + ':') + identifier(external);
}
export function cardRoute(row: {
  issuerProvider?: unknown;
  issuerCardId?: unknown;
}) {
  const provider = providerId(row.issuerProvider ?? legacy);
  requireValue(registration(provider).live);
  const stored = row.issuerCardId;
  requireValue(typeof stored === 'string');
  const id = identifier(stored.split(':').pop());
  requireValue(storedCardId(provider, id) === stored);
  return { provider, id };
}
