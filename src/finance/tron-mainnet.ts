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

// Only bounded labels reach logs. Never include a URL, response body or request headers.
function stage(path:string) {
  if (path.startsWith('v3/tron/transaction/account/')) return path.includes('onlyFrom=') ? 'history-out' : 'history-in';
  if (path==='walletsolidity/gettransactioninfobyid') return 'solid-receipt';
  if (path==='wallet/broadcasttransaction') return 'broadcast';
  if (path.startsWith('v3/security/')) return 'sender';
  return 'rpc';
}

class TatumFailure extends Error {
  constructor(path:string,reason:'transport'|'timed out'|'json'|'Invalid Tatum history'|'Invalid Tatum transaction'|'Solid receipt is not available yet'|'key unavailable'|number) {
    super('Tatum '+stage(path)+' '+(typeof reason==='number' ? 'HTTP '+reason : reason));
  }
}

export function tronFailure(error:unknown) {
  return error instanceof TatumFailure ? error.message : 'local verification';
}

async function tatumResponse(path: string, body?: object) {
  const key = process.env.TATUM_API_KEY?.trim();
  if (!key) throw new TatumFailure(path,'key unavailable');
  const base = path.startsWith('v3/') ? 'https://api.tatum.io/' : 'https://tron-mainnet.gateway.tatum.io/';
  const readOnly = path.startsWith('v3/tron/transaction/account/') || path==='walletsolidity/gettransactioninfobyid';
  for (let attempt=0;;attempt++) {
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(7000), redirect: 'error',
    }).catch(error=>{
      const timedOut=error?.name==='TimeoutError' || /timed out/i.test(error?.message ?? '');
      throw new TatumFailure(path,timedOut ? 'timed out' : 'transport');
    });
    if (response.ok) return response;
    const retry=response.headers?.get('retry-after') ?? '1';
    await response.body?.cancel().catch(()=>{});
    // Retry one short server-directed rate limit for history or receipt reads only.
    // Longer delays, unavailable credentials and exhausted credits wait for a later tick.
    if (!readOnly || attempt || response.status!==429 || !/^[012]$/.test(retry))
      throw new TatumFailure(path,response.status);
    await new Promise(resolve=>setTimeout(resolve,Math.max(1,Number(retry))*1000));
  }
}

export async function request<T>(path: string, body?: object): Promise<T> {
  const response = await tatumResponse(path,body);
  try { return await response.json() as T; }
  catch { throw new TatumFailure(path,'json'); }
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
  if (!receipt?.id) throw new TatumFailure('walletsolidity/gettransactioninfobyid','Solid receipt is not available yet');
  return receiptTransfers(receipt,id,recipient);
}

// Tatum history only supplies candidate hashes. Only a solid receipt can credit a payment.
export async function transferHistory(address: string, since: number, outgoing = false) {
  const params = new URLSearchParams({ onlyConfirmed:'true', ...(outgoing ? {onlyFrom:'true'} : {onlyTo:'true'}),
    contractAddress:contract, minTimestamp:String(since) });
  const path='v3/tron/transaction/account/' + encodeURIComponent(address) + '/trc20?' + params;
  const result = await request<{transactions?: unknown; data?: unknown; next?: unknown; success?: boolean}>(path);
  const rows = result?.transactions ?? result?.data;
  if (result?.success === false || !Array.isArray(rows)) throw new TatumFailure(path,'Invalid Tatum history');
  const ids = new Set<string>();
  for (const row of rows) {
    const id = row?.transaction_id ?? row?.transactionId ?? row?.txID ?? row?.txId;
    if (typeof id !== 'string' || !word.test(id)) throw new TatumFailure(path,'Invalid Tatum transaction');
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
