import { initWasm } from '@trustwallet/wallet-core';

let core: ReturnType<typeof initWasm> | undefined;
const coins = { ETHEREUM: 'ethereum', TRON: 'tron', SOLANA: 'solana', BNB: 'ethereum', POLYGON: 'polygon' } as const;
export async function validDestination(network: keyof typeof coins, address: string) {
  if (!coins[network] || !address) return false;
  core ??= initWasm().catch(error => { core = undefined; throw error; });
  const wallet = await core;
  return wallet.AnyAddress.isValid(address, wallet.CoinType[coins[network]]);
}

let cached: { height: string; checkedAt: number } | undefined;
export async function networkStatus() {
  const key = process.env.TATUM_API_KEY;
  if (!key) return { source: 'unconfigured', data: null };
  if (!cached || Date.now() - cached.checkedAt >= 30000) {
    const response = await fetch('https://ethereum-mainnet.gateway.tatum.io/', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
      signal: AbortSignal.timeout(8000), redirect: 'error',
    });
    if (!response.ok) throw new Error('Network unavailable');
    const body = await response.json() as { result?: string };
    if (typeof body.result !== 'string' || !/^0x[0-9a-f]+$/i.test(body.result)) throw new Error('Invalid block height');
    cached = { height: BigInt(body.result).toString(), checkedAt: Date.now() };
  }
  return { source: 'tatum', data: cached };
}
