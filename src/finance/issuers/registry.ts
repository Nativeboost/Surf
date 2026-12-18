import {
  identifier,
  requireValue,
  type IssuerAdapter,
  type Mode,
  type ProviderId,
} from './contract';
import { usdtCryptoCard } from './usdtcryptocard';
import { izipay } from './izipay';

type Scope = 'admin' | 'customer';
const factories: Record<
  ProviderId,
  (mode: Mode, scope: Scope) => IssuerAdapter
> = {
  usdtcryptocard(mode) {
    if (mode !== 'live') throw new Error('Unsupported issuer environment');
    return usdtCryptoCard();
  },
  izipay,
};
export function providerId(value: unknown): ProviderId {
  if (typeof value !== 'string' || !Object.hasOwn(factories, value))
    throw new Error('Unknown card provider');
  return value as ProviderId;
}
export function providerForProduct(slug: unknown): ProviderId {
  const key =
    slug === 'virtual-card'
      ? 'SURF_FLEX_ISSUER'
      : slug === 'apple-google-pay'
        ? 'SURF_BUSINESS_ISSUER'
        : null;
  if (!key) throw new Error('Unknown card product');
  return providerId(process.env[key] ?? 'usdtcryptocard');
}
export function adapterFor(id: ProviderId, mode: Mode, scope: Scope = 'admin') {
  requireValue(mode === 'sandbox' || mode === 'live');
  return factories[providerId(id)](mode, scope);
}
// Keep the existing UNIQUE constraint. Legacy IDs have no colon. A new
// provider's ID cannot collide with a legacy card or be used on another route.
export function storedCardId(id: ProviderId, external: string) {
  return (
    (providerId(id) === 'usdtcryptocard' ? '' : id + ':') + identifier(external)
  );
}
export function cardRoute(row: {
  issuerProvider?: unknown;
  issuerCardId?: unknown;
}) {
  const provider = providerId(row.issuerProvider ?? 'usdtcryptocard');
  const stored = row.issuerCardId;
  requireValue(typeof stored === 'string');
  const id = identifier(stored.split(':').pop());
  requireValue(storedCardId(provider, id) === stored);
  return { provider, id };
}
