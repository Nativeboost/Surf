import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { validDestination } from './network';

// Mainnet token identifiers, including explicitly labeled bridged representations. These are token contracts/mints, never deposit addresses.
export const mainnets = {
  ETHEREUM: {
    tatum: 'ethereum-mainnet',
    tokens: {
      USDT: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
      USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    },
  },
  BNB: {
    tatum: 'bsc-mainnet',
    tokens: { USDT: '0x55d398326f99059fF775485246999027B3197955' },
  },
  ARBITRUM: {
    tatum: 'arbitrum-one-mainnet',
    tokens: { USDT: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9' },
  },
  SOLANA: {
    tatum: 'solana-mainnet',
    tokens: {
      USDT: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
      USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    },
  },
  AVALANCHE: {
    tatum: 'avax-mainnet',
    tokens: {
      USDT: '0x9702230a8ea53601f5cd2dc00fdbc13d4df4a8c7',
      USDC: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',
    },
  },
  CELO: {
    tatum: 'celo-mainnet',
    tokens: {
      USDT: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
      USDC: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C',
    },
  },
  APTOS: {
    tatum: 'aptos-mainnet',
    tokens: {
      USDT: '0xf73e887a8754f540ee6e1a93bdc6dde2af69fc7ca5de32013e89dd44244473cb',
      USDC: '0xbae207659db88bea0cbead6da0ed00aac12edcdda169e591cd41c94180b46f3b',
    },
  },
  BASE: { tatum: 'base-mainnet', tokens: { USDT:'0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2' } },
  TRON: { tatum: 'tron-mainnet', tokens: { USDT: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' } },
} as const;
type Chain = keyof typeof mainnets;

export function guardTreasuryPairs(strapi: Core.Strapi) {
  strapi.documents.use(async (ctx, next) => {
    if (
      (ctx.uid === 'api::treasury-wallet.treasury-wallet' || ctx.uid === 'api::card-order.card-order') &&
      (ctx.action === 'create' || ctx.action === 'update')
    ) {
      const data = ctx.params.data as {
        network?: string;
        asset?: string;
        publicAddress?: string;
        addressSource?: string;
      };
      if (
        data &&
        ['network', 'asset', 'publicAddress', 'addressSource'].some((k) => Object.hasOwn(data, k))
      ) {
        const old =
          ctx.action === 'update'
            ? await strapi.db.query(ctx.uid).findOne({
                where: { documentId: ctx.params.documentId },
                select:
                  ctx.uid === 'api::treasury-wallet.treasury-wallet'
                    ? ['network', 'asset', 'publicAddress', 'addressSource']
                    : ['network', 'asset'],
              })
            : null;
        const entry = { ...old, ...data };
        if (entry.network === 'TRON' && entry.asset && entry.asset !== 'USDT') {
          throw new errors.ValidationError('Surf supports only USDT on TRON.');
        }
        if (entry.addressSource === 'trust_wallet') await validateReceivingPool(entry);
      }
    }
    return next();
  });
}

async function readJson(url: string, headers: Record<string, string>) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(8000), redirect: 'error' });
  if (!response.ok) throw new Error('Upstream unavailable');
  return response.json();
}

export async function validateReceivingPool(entry: {
  network: string;
  asset: string;
  publicAddress?: string;
}) {
  const chain = entry.network as Chain;
  if (!Object.hasOwn(mainnets, chain) || !Object.hasOwn(mainnets[chain].tokens, entry.asset))
    throw new errors.ValidationError('Unsupported network and asset for this pool.');
  const addr = entry.publicAddress;
  if (!addr || addr.length > 100 || !(await validDestination(chain, addr)))
    throw new errors.ValidationError('Enter the public receive address for the selected network.');
  const normalise = (s: string) => (s.startsWith('0x') ? s.toLowerCase() : s);
  if (
    /^0x0+$/i.test(addr) ||
    addr === '11111111111111111111111111111111' ||
    addr === 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb' ||
    Object.values(mainnets).some((n) =>
      Object.values(n.tokens).some((t) => normalise(t) === normalise(addr))
    )
  )
    throw new errors.ValidationError(
      'Use a wallet receive address, not a token identifier or null address.'
    );
}

async function supportedAlerts() {
  if (!process.env.TATUM_API_KEY) return { status: 'noToken' as const };
  try {
    const result = (await readJson('https://api.tatum.io/v4/subscription/chains', {
      'x-api-key': process.env.TATUM_API_KEY,
    })) as { chains?: unknown };
    if (
      !Array.isArray(result.chains) ||
      !result.chains.every(
        (c: Record<string, unknown>) =>
          c && typeof c.chain === 'string' && typeof c.testnet === 'boolean' && Array.isArray(c.types)
      )
    )
      throw new Error('Unexpected catalog');
    const chains = new Set<string>(
      result.chains
        .filter(
          (c: { testnet: boolean; types: string[] }) =>
            !c.testnet && c.types.includes('INCOMING_FUNGIBLE_TX')
        )
        .map((c: { chain: string }) => c.chain)
    );
    return { status: 'ok' as const, chains };
  } catch {
    return { status: 'unavailable' as const };
  }
}
export async function custodyStatus(strapi: Core.Strapi) {
  const [available, pools] = await Promise.all([
    supportedAlerts(),
    strapi.db.query('api::treasury-wallet.treasury-wallet').findMany({
      where: { addressSource: 'trust_wallet', active: true },
      select: ['network', 'asset', 'publicAddress', 'poolRef'],
      orderBy: { poolRef: 'asc' },
    }),
  ]);
  return (Object.keys(mainnets) as Chain[]).flatMap((chain) =>
    Object.entries(mainnets[chain].tokens).map(([asset, token]) => ({
      chain,
      asset,
      token,
      addresses: pools
        .filter((p) => p.network === chain && p.asset === asset)
        .map((p) => p.publicAddress),
      alerts:
        available.status === 'ok'
          ? available.chains.has(mainnets[chain].tatum)
            ? 'supported'
            : 'unsupported'
          : available.status,
    }))
  );
}
