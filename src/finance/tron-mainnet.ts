import { mainnets } from './custody';
import { addressHex } from './nile';

const contract = mainnets.TRON.tokens.USDT;
const event = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word = /^[0-9a-f]{64}$/i;
type Receipt = {
  id?: string; blockNumber?: number; blockTimeStamp?: number; result?: string;
  receipt?: { result?: string };
  log?: { address?: string; topics?: string[]; data?: string }[];
};

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('https://api.trongrid.io/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'TRON-PRO-API-KEY': process.env.SURF_TRONGRID_KEY! },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(7000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Mainnet lookup unavailable');
  return response.json() as Promise<T>;
}

export async function checkMainnetReader() {
  const head = await request<{block_header?:{raw_data?:{timestamp?:number; number?:number}}}>('walletsolidity/getnowblock',{});
  const raw = head.block_header?.raw_data;
  if (!raw?.number || !raw.timestamp || !Number.isSafeInteger(raw.timestamp) ||
      Math.abs(Date.now()-raw.timestamp) > 300000) throw new Error('No recent solid TRON block');
}

export function receiptTransfers(receipt: Receipt, id: string, address: string) {
  if (receipt.id !== id || !Number.isSafeInteger(receipt.blockNumber) || !receipt.blockNumber ||
      !Number.isSafeInteger(receipt.blockTimeStamp) || !receipt.blockTimeStamp ||
      receipt.result === 'FAILED' || receipt.receipt?.result !== 'SUCCESS') return [];
  const recipient = addressHex(address).padStart(64,'0');
  return (receipt.log || []).flatMap((log, index) => {
    const topics = log.topics || [];
    if (log.address?.toLowerCase() !== addressHex(contract) || topics.length !== 3 ||
        topics[0]?.toLowerCase() !== event || !/^0{24}[0-9a-f]{40}$/i.test(topics[1] || '') ||
        topics[2]?.toLowerCase() !== recipient || !word.test(log.data || '')) return [];
    const units = BigInt('0x' + log.data);
    return units > 0n ? [{ id, index, units, from:topics[1].slice(-40).toLowerCase(), at: receipt.blockTimeStamp! }] : [];
  });
}

export async function mainnetTransfers(address: string, openedAt: string, destination?: string) {
  const params = new URLSearchParams({ only_confirmed:'true', ...(destination ? {only_from:'true'} : {only_to:'true'}), limit:'20',
    order_by:'block_timestamp,asc', contract_address:contract, min_timestamp:String(Date.parse(openedAt)) });
  const history = await request<{success: boolean; data: {type:string; to:string; transaction_id:string}[]; meta?:{links?:{next?:string}}}>(
    'v1/accounts/' + address + '/transactions/trc20?' + params);
  if (!history.success || !Array.isArray(history.data)) throw new Error('Invalid mainnet history');
  const ids = new Set(history.data.filter(x => x.type === 'Transfer' && x.to === (destination ?? address)).map(x => x.transaction_id));
  const transfers: ReturnType<typeof receiptTransfers> = [];
  // Any overflow needs operator reconciliation. Never confirm from a truncated history.
  if (history.meta?.links?.next || ids.size > 3) return { transfers, overflow: true };
  for (const id of ids) {
    if (!word.test(id)) throw new Error('Invalid mainnet transaction');
    const receipt = await request<Receipt>('walletsolidity/gettransactioninfobyid', {value:id});
    if (!receipt.id) throw new Error('Solid receipt is not available yet');
    transfers.push(...receiptTransfers(receipt,id,destination ?? address));
  }
  return { transfers: transfers.filter(t => t.at >= Date.parse(openedAt) && (!destination || t.from===addressHex(address))), overflow:false };
}
