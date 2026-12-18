// Shared data only. A planning ID is never an adapter name or a card binding.
import type { Product } from './contract';
import { DEFAULT_TOP_UP_BPS, tariffs } from '../top-up';

export const products: Product[] = ['virtual-card', 'apple-google-pay'];
export const labels: Record<Product, string> = {
  'virtual-card': 'Flex+',
  'apple-google-pay': 'Business',
};
export const planningPath = '/surf-finance/issuer-plans';
export type Terms = {
  retailBps: number;
  costBps: number;
  fixedCents: number;
  dailyCents: number | null;
};
export type Profile = {
  id: string;
  name: string;
  dailyCents: number;
  wallets: boolean;
  active: boolean;
  terms: Record<Product, Terms>;
};
export type Assignments = Record<Product, string | null>;
export type Plan = {
  revision: number;
  day: string;
  profiles: Profile[];
  assignments: Assignments;
  usage: Record<string, Record<Product, number>>;
};

function defaults(costBps: number): Terms {
  return {
    retailBps: DEFAULT_TOP_UP_BPS,
    costBps,
    fixedCents: 0,
    dailyCents: null,
  };
}
export function blankProfile(): Profile {
  return {
    id: '',
    name: '',
    dailyCents: 1_000_000,
    wallets: false,
    active: true,
    terms: {
      'virtual-card': defaults(tariffs.virtual_top_up_v1.costBps),
      'apple-google-pay': defaults(tariffs.apple_google_top_up_v1.costBps),
    },
  };
}

export function eligible(profile: Profile, product: Product) {
  return profile.active && (product === 'virtual-card' || profile.wallets);
}

export function allowance(plan: Plan, profile: Profile, product: Product) {
  const spent = plan.usage[profile.id] ?? {
    'virtual-card': 0,
    'apple-google-pay': 0,
  };
  const usedCents = spent['virtual-card'] + spent['apple-google-pay'];
  const sharedCents = Math.max(0, profile.dailyCents - usedCents);
  const limit = profile.terms[product].dailyCents;
  return {
    usedCents,
    sharedCents,
    remainingCents:
      limit === null
        ? sharedCents
        : Math.max(0, Math.min(sharedCents, limit - spent[product])),
  };
}
