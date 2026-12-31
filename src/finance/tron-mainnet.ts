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
  readonly historyQuota:boolean;
  constructor(path:string,reason:'transport'|'timed out'|'json'|'Invalid Tatum history'|'Invalid Tatum transaction'|'Solid receipt is not available yet'|'key unavailable'|number) {
    super('Tatum '+stage(path)+' '+(typeof reason==='number' ? 'HTTP '+reason : reason));
    this.historyQuota = reason===402 && stage(path)==='history-in';
  }
}

class GridFailure extends Error {}

export function tronFailure(error:unknown) {
  return error instanceof TatumFailure || error instanceof GridFailure ? error.message : 'local verification';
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

// This reader cannot discover a new payment. Its only inputs from the signed
// order are an already public address and transaction hash. No API credentials.
async function gridRead<T>(kind:'history'|'receipt',value:string):Promise<T> {
  const history=kind==='history';
  const path=history
    ? '/v1/accounts/'+value+'/transactions/trc20?only_confirmed=true&contract_address='+contract+'&limit=20'
    : '/walletsolidity/gettransactioninfobyid';
  const response=await fetch('https://api.trongrid.io'+path,{
    method:history?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(7000),
    ...(history?{}:{headers:{'Content-Type':'application/json'},body:JSON.stringify({value})}),
  }).catch(()=>{throw new GridFailure('TronGrid '+kind+' unavailable');});
  if(response.status!==200) {
    await response.body?.cancel().catch(()=>{});
    throw new GridFailure('TronGrid '+kind+' HTTP '+response.status);
  }
  try {return await response.json() as T;}
  catch {throw new GridFailure('TronGrid '+kind+' json');}
}

// Both directions, no time filter. An isolated Surf address must have exactly
// one USDT event. Never use an explorer's summary alone as settlement evidence.
async function gridReceipt(address:string,id:string) {
  if(!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address) || !word.test(id))
    throw new GridFailure('TronGrid invalid reference');
  const history=await gridRead<{success:boolean;meta?:{at:number;page_size:number;fingerprint?:string;links?:{next?:string}};
    data?:{transaction_id:string;type:string;from:string;to:string;value:string;block_timestamp:number;
      token_info?:{address:string;decimals:number}}[]}>('history',address);
  const meta=history?.meta;
  if(history?.success!==true || !meta || !Number.isSafeInteger(meta.at) || Math.abs(Date.now()-meta.at)>120000 ||
      !Array.isArray(history.data) || !history.data.length || meta.page_size!==history.data.length ||
      meta.fingerprint || meta.links?.next)
    throw new GridFailure('TronGrid incomplete history');
  if(history.data.length!==1) return null;
  const entry=history.data[0];
  if(entry?.type!=='Transfer' || entry.token_info?.address!==contract || entry.token_info.decimals!==6 ||
      entry.transaction_id!==id || entry.to!==address || entry.from===address || entry.value!=='5000000')
    return null;
  // Keep the two reads in separate rate windows on the public mainnet node.
  await new Promise(resolve=>setTimeout(resolve,1100));
  const receipt=await gridRead<Receipt>('receipt',id);
  if(!receipt?.id || !Array.isArray(receipt.log) || !receipt.receipt?.result)
    throw new GridFailure('TronGrid receipt unavailable');
  const senderTopic=addressHex(address).padStart(64,'0');
  if(receipt.log.some(log=>log.address?.toLowerCase()===addressHex(contract) &&
      log.topics?.[0]?.toLowerCase()===event && log.topics[1]?.toLowerCase()===senderTopic)) return null;
  const transfers=receiptTransfers(receipt,id,address);
  const tx=transfers[0];
  if(transfers.length!==1 || tx.units!==5000000n || tx.at!==entry.block_timestamp ||
      tx.from!==addressHex(entry.from)) return null;
  return tx;
}

export async function signedReceiptHistory(address:string,openedAt:string,id:string) {
  const incoming=await mainnetTransfers(address,openedAt).catch(error=>{
    if(error instanceof TatumFailure && error.historyQuota) return null;
    throw error;
  });
  if(!incoming) return {source:'trongrid',tx:await gridReceipt(address,id)};
  if(incoming.overflow || incoming.transfers.length!==1) return {source:'tatum',tx:null};
  const outgoing=await transferHistory(address,Date.parse(openedAt),true);
  return {source:'tatum',tx:outgoing.overflow || outgoing.ids.size ? null : incoming.transfers[0]};
}
