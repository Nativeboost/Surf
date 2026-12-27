import { mainnets } from './custody';
import { addressHex } from './nile';
import { walletCore } from './network';

const contract = mainnets.TRON.tokens.USDT;
const event = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const word = /^[0-9a-f]{64}$/i;
type Receipt = {
  id?: string; blockNumber?: number; blockTimeStamp?: number; result?: string;
  receipt?: { result?: string };
  log?: { address?: string; topics?: string[]; data?: string }[];
};

async function tatumResponse(path: string, body?: object) {
  const key = process.env.TATUM_API_KEY?.trim();
  if (!key) throw new Error('Tatum mainnet key unavailable');
  const base = path.startsWith('v3/') ? 'https://api.tatum.io/' : 'https://tron-mainnet.gateway.tatum.io/';
  const response = await fetch(base + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', 'x-api-key': key },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(7000), redirect: 'error',
  });
  if (!response.ok) throw new Error('Mainnet lookup unavailable');
  return response;
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await tatumResponse(path,body);
  return response.json() as Promise<T>;
}

// This is a list match on the actual TRC-20 sender. It cannot clear an
// invoice, establish who controls a wallet, or score a transaction.
export async function checkTatumSender(from: string): Promise<'not_listed'|'flagged'|'unavailable'> {
  if (!/^[0-9a-f]{40}$/.test(from) || /^0+$/.test(from)) return 'unavailable';
  try {
    const wallet = await walletCore();
    const address = wallet.Base58.encode(Buffer.from('41'+from,'hex'));
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address) || addressHex(address) !== from)
      return 'unavailable';
    const response = await tatumResponse('v3/security/address/'+address);
    if (response.status !== 200) return 'unavailable';
    const result = await response.json() as {status?:unknown;address?:unknown};
    if (result?.status === 'invalid') return 'flagged';
    // Tatum also returns a bare {status:'valid'}. Do not ignore a conflicting
    // echo, sanctions data or unexpected fields on a purported negative match.
    if (result?.status !== 'valid' || (result.address !== undefined && result.address !== address) ||
        Object.keys(result).some(k => k !== 'status' && k !== 'address')) return 'unavailable';
    return 'not_listed';
  } catch {
    return 'unavailable';
  }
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

export async function confirmedTransfers(id: string, recipient: string) {
  if (!word.test(id)) throw new Error('Invalid mainnet transaction');
  const receipt = await request<Receipt>('walletsolidity/gettransactioninfobyid', {value:id});
  if (!receipt.id) throw new Error('Solid receipt is not available yet');
  return receiptTransfers(receipt,id,recipient);
}

// Tatum history only supplies candidate hashes. Only a solid receipt can credit a payment.
export async function transferHistory(address: string, since: number, outgoing = false) {
  const params = new URLSearchParams({ onlyConfirmed:'true', ...(outgoing ? {onlyFrom:'true'} : {onlyTo:'true'}),
    contractAddress:contract, minTimestamp:String(since) });
  const result = await request<{transactions?: unknown; data?: unknown; next?: unknown; success?: boolean}>(
    'v3/tron/transaction/account/' + encodeURIComponent(address) + '/trc20?' + params);
  const rows = result.transactions ?? result.data;
  if (result.success === false || !Array.isArray(rows)) throw new Error('Invalid Tatum history');
  const ids = new Set<string>();
  for (const row of rows) {
    const id = row?.transaction_id ?? row?.transactionId ?? row?.txID ?? row?.txId;
    if (typeof id !== 'string' || !word.test(id)) throw new Error('Invalid Tatum transaction');
    ids.add(id.toLowerCase());
  }
  return { ids, overflow: Boolean(result.next) || rows.length >= 200 || ids.size > 3 };
}

export async function mainnetTransfers(address: string, openedAt: string, destination?: string) {
  const {ids, overflow} = await transferHistory(address, Date.parse(openedAt), Boolean(destination));
  const transfers: ReturnType<typeof receiptTransfers> = [];
  if (overflow) return { transfers, overflow: true };
  for (const id of ids) {
    if (!word.test(id)) throw new Error('Invalid mainnet transaction');
    transfers.push(...await confirmedTransfers(id,destination ?? address));
  }
  return { transfers: transfers.filter(t => t.at >= Date.parse(openedAt) && (!destination || t.from===addressHex(address))), overflow:false };
}
