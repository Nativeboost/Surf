import { initWasm } from '@trustwallet/wallet-core';

let core: ReturnType<typeof initWasm> | undefined;
export function walletCore() {
  core ??= initWasm().catch(error => { core = undefined; throw error; });
  return core;
}
const coins = { BASE:'ethereum', AVALANCHE: 'avalancheCChain', CELO: 'celo', APTOS: 'aptos', BITCOIN: 'bitcoin', ETHEREUM: 'ethereum', TRON: 'tron', SOLANA: 'solana', BNB: 'smartChain', ARBITRUM: 'arbitrum', POLYGON: 'polygon' } as const;
export async function validDestination(network: keyof typeof coins, address: string) {
  if (!Object.hasOwn(coins, network) || typeof address !== 'string' || !address) return false;
  const wallet = await walletCore();
  const coin = wallet.CoinType[coins[network]];
  if (!wallet.AnyAddress.isValid(address, coin)) return false;
  // Mixed-case EVM addresses encode an EIP-55 checksum. Wallet Core also accepts
  // unchecksummed input, so compare its canonical rendering for mixed case.
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return true;
  const hex = address.slice(2);
  if (hex === hex.toLowerCase() || hex === hex.toUpperCase()) return true;
  const parsed = wallet.AnyAddress.createWithString(address, coin);
  if (!parsed) return false;
  try {
    return parsed.description() === address;
  } finally {
    parsed.delete();
  }
}

type Block = { height: string; checkedAt: number };
let cached: Block | undefined;
let pending: Promise<Block> | undefined;

async function latestBlock(key: string): Promise<Block> {
  const response = await fetch('https://ethereum-mainnet.gateway.tatum.io/', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
    signal: AbortSignal.timeout(8000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Network unavailable');
  const body = await response.json() as { id?: number; jsonrpc?: string; result?: unknown; error?: unknown };
  if (body.id !== 1 || body.jsonrpc !== '2.0' || body.error !== undefined ||
      typeof body.result !== 'string' || !/^0x(?:0|[1-9a-f][0-9a-f]{0,63})$/i.test(body.result)) {
    throw new Error('Invalid block response');
  }
  return { height: BigInt(body.result).toString(), checkedAt: Date.now() };
}

export async function networkStatus() {
  const key = process.env.TATUM_API_KEY;
  if (!key) return { source: 'unconfigured', data: null };
  if (!cached || Date.now() - cached.checkedAt >= 30000) {
    pending ??= latestBlock(key).then(block => (cached = block)).finally(() => { pending = undefined; });
    return { source: 'tatum', data: await pending };
  }
  return { source: 'tatum', data: cached };
}
