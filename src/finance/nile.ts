import { hasAutoSource, nextNileReceiver, nileCollectionAddress, sourceId } from './nile-addresses';
import { setTimeout as wait } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { validateReceivingPool } from './custody';

export const nileToken = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf';
const receivers = 'api::nile-receiver.nile-receiver';
const sales = 'api::card-sale.card-sale';
const treasury = 'api::treasury-wallet.treasury-wallet';
const transfer = 'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const pending = {
  checkoutMode: 'tron_nile',
  scanFinished: false,
  paidAt: { $null: true },
};

export function addressHex(address: string) {
  // All inputs passed checksum validation on entry. Drop the TRON prefix and Base58Check suffix.
  let n = 0n;
  for (const ch of address) {
    const digit = alphabet.indexOf(ch);
    if (digit < 0) throw new Error('Invalid TRON address');
    n = n * 58n + BigInt(digit);
  }
  const encoded = n.toString(16);
  if (!/^41[0-9a-f]{48}$/.test(encoded)) throw new Error('Invalid TRON address length');
  return encoded.slice(2, 42);
}
const tokenHex = addressHex(nileToken);
// Immutable decimals in the verified constructor of this exact Nile faucet token.
// https://nile.tronscan.org/contract/TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf/code
const tokenDecimals = 6;
class PaidRpcMethod extends Error {}
let nativeReceiptsOnly = false;
export const nileConfigured = () =>
  Boolean(process.env.TATUM_TESTNET_API_KEY || process.env.TATUM_API_KEY);

// Space RPC starts across concurrent invoices to stay within the testnet key's 3 RPS.
let nextCallAt = 0;
export async function request(path: string, body: unknown) {
  const key = process.env.TATUM_TESTNET_API_KEY || process.env.TATUM_API_KEY;
  const base = key ? 'https://tron-nile.gateway.tatum.io/' : 'https://nile.trongrid.io/';
  const at = Math.max(nextCallAt, Date.now());
  nextCallAt = at + 375;
  await wait(Math.max(0, at - Date.now()));
  const r = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { 'x-api-key': key } : {}) },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!r.ok) throw new Error(path + ' HTTP ' + r.status);
  const data = (await r.json()) as {
    id?: string | number;
    result?: unknown;
    jsonrpc?: string;
    error?: { code?: number; message?: string };
    Error?: unknown;
    block_header?: { raw_data?: { number?: number; timestamp?: number } };
    blockID?: string;
    code?: string;
    balance?: number;
    constant_result?: string[];
    txID?: string;
    ret?: {contractRet?:string}[];
    transactions?: unknown[];
    blockNumber: number;
    blockTimeStamp: number;
    receipt?: { result?: string };
    log?: unknown[];
  };
  if (data?.error?.code === -16401 || /paid plans only/i.test(data?.error?.message || ''))
    throw new PaidRpcMethod();
  if (!data || typeof data !== 'object' || data.error || data.Error)
    throw new Error('Invalid Nile RPC response');
  return data;
}
export async function rpc(method: string, params: unknown[]) {
  const data = await request('jsonrpc', {
    jsonrpc: '2.0',
    id: 1,
    method,
    params,
  });
  if (data.id !== 1 || data.jsonrpc !== '2.0' || data.result == null)
    throw new Error('Missing Nile RPC result');
  return data.result;
}
async function solidHead() {
  const data = await request('walletsolidity/getnowblock', {});
  const { number, timestamp } = data.block_header?.raw_data || {};
  if (
    typeof number !== 'number' ||
    !Number.isSafeInteger(number) ||
    number < 1 ||
    typeof timestamp !== 'number' ||
    !Number.isSafeInteger(timestamp) ||
    timestamp < 1
  )
    throw new Error('Invalid solid block');
  return { number: Number(number), timestamp: Number(timestamp) };
}
export async function nilePool(strapi: Core.Strapi) {
  const available = await strapi.db.query(receivers).count({ where: { invoice: { $null: true } } });
  return { available, collectionAddress: await nileCollectionAddress(strapi), automatic: await hasAutoSource(strapi), keyConfigured: nileConfigured(), contract: nileToken };
}
export async function registerReceiver(strapi: Core.Strapi, input: unknown) {
  const address = typeof input === 'string' ? input.trim() : '';
  await validateReceivingPool({
    network: 'TRON',
    asset: 'USDT',
    publicAddress: address,
  });
  return strapi.db.transaction(async ({ trx }) => {
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 1)');
    if (
      address === nileToken ||
      (await strapi.db.query(treasury).count({ where: { publicAddress: address } }))
    )
      throw new errors.ValidationError('Укажите отдельный адрес для тестовых поступлений в Nile.');
    if (!(await strapi.db.query(receivers).count({ where: { address } })))
      await strapi.db
        .query(receivers)
        .create({ data: { documentId: randomUUID().replaceAll('-', ''), address } });
    return nilePool(strapi);
  });
}
async function readSolidReceipts(height: number) {
  const rows = await request('walletsolidity/gettransactioninfobyblocknum', { num: height });
  if (!Array.isArray(rows)) throw new Error('Invalid solid receipts');
  if (!rows.length) {
    // A node may also return [] for a missing block. Advance only over a proven empty block.
    const block = await request('walletsolidity/getblockbynum', { num: height });
    if (block.block_header?.raw_data?.number !== height || (block.transactions?.length ?? 0) !== 0)
      throw new Error('Incomplete solid receipts');
  }
  return rows;
}
async function transferLogs(from: number, to: number, recipient: string) {
  const logs = await rpc('eth_getLogs', [
    {
      address: '0x' + tokenHex,
      fromBlock: '0x' + from.toString(16),
      toBlock: '0x' + to.toString(16),
      topics: ['0x' + transfer, null, '0x' + recipient],
    },
  ]);
  if (!Array.isArray(logs)) throw new Error('Invalid transfer log response');
  return logs;
}
export async function nileReadiness(receiver: string = nileToken) {
  let stage = 'сеть и финальный блок';
  try {
    const [chain, head] = await Promise.all([rpc('eth_chainId', []), solidHead()]);
    if (typeof chain !== 'string' || BigInt(chain) !== 3448148188n)
      throw new Error('Unexpected network');
    if (Date.now() - head.timestamp > 600000 || head.timestamp > Date.now() + 60000)
      throw new Error('Stale solid block');
    stage = 'события TRC-20';
    if (!nativeReceiptsOnly) {
      try {
        await transferLogs(head.number, head.number, addressHex(receiver).padStart(64, '0'));
      } catch (e) {
        if (!(e instanceof PaidRpcMethod)) throw e;
        nativeReceiptsOnly = true;
      }
    }
    if (nativeReceiptsOnly) {
      stage = 'квитанции финального блока';
      await readSolidReceipts(head.number);
    }
    return {
      block: head.number,
      blockTime: new Date(head.timestamp).toISOString(),
      decimals: tokenDecimals,
    };
  } catch {
    throw new errors.ValidationError(
      'Tatum не подтвердил проверку «' + stage + '» в TRON Nile. Повторите проверку RPC.'
    );
  }
}
// Called inside the same transaction as invoice creation. A receiver is permanently tied to its first invoice.
export async function reserveNile(strapi: Core.Strapi, reference: string, totalCents: number, deferScan = false) {
  const receiver = await nextNileReceiver(strapi,nileToken);
  if (!receiver)
    throw new errors.ValidationError('Добавьте свободный адрес TRON Nile в разделе продаж.');
  if (await strapi.db.query(treasury).count({ where: { publicAddress: receiver.address } }))
    throw new errors.ValidationError('Тестовый адрес используется в казначействе.');
  const network = deferScan ? null : await nileReadiness(receiver.address);
  const baseline = {
    tokenUnits: (BigInt(totalCents) * 10n ** BigInt(tokenDecimals - 2)).toString(),
    nextBlock: network ? network.block + 1 : null,
  };
  const result = await strapi.db.query(receivers).updateMany({
    where: { id: receiver.id, invoice: { $null: true } },
    data: { invoice: reference },
  });
  if (result.count !== 1)
    throw new errors.ValidationError('Адрес уже зарезервирован. Повторите запрос.');
  return { ...baseline, testDestination: receiver.address };
}
export async function isAssignedNile(strapi: Core.Strapi, reference: string, address: string) {
  const [assigned, inTreasury] = await Promise.all([
    strapi.db.query(receivers).count({ where: { invoice: reference, address } }),
    strapi.db.query(treasury).count({ where: { publicAddress: address } }),
  ]);
  return assigned === 1 && !inTreasury;
}

const strip = (value: unknown) =>
  typeof value === 'string' ? value.toLowerCase().replace(/^0x/, '') : '';
export function matches(log: any, recipient: string, units: string) {
  return (
    strip(log?.address) === tokenHex &&
    Array.isArray(log.topics) &&
    log.topics.length === 3 &&
    strip(log.topics[0]) === transfer &&
    /^0{24}[a-f0-9]{40}$/.test(strip(log.topics[1])) &&
    strip(log.topics[2]) === recipient &&
    /^[a-f0-9]{64}$/.test(strip(log.data)) &&
    BigInt('0x' + strip(log.data)).toString() === units
  );
}
type SolidHead = Awaited<ReturnType<typeof solidHead>>;
type ReceiptCache = Map<number, Promise<any[]>>;
async function scanNative(strapi: Core.Strapi, sale: any, head: SolidHead, cache: ReceiptCache) {
  const recipient = addressHex(sale.testDestination).padStart(64, '0');
  const begin = sale.nextBlock,
    end = Math.min(head.number, begin + 94);
  const created = new Date(sale.createdAt).getTime(),
    expires = Date.parse(sale.expiresAt);
  for (let height = begin; height <= end; height++) {
    if (!cache.has(height)) cache.set(height, readSolidReceipts(height));
    const rows = await cache.get(height)!;
    let payment;
    for (const receipt of rows) {
      if (receipt.blockNumber !== height || !Number.isSafeInteger(receipt.blockTimeStamp))
        throw new Error('Incomplete receipt');
      if (
        receipt.receipt?.result !== 'SUCCESS' ||
        receipt.result === 'FAILED' ||
        !Array.isArray(receipt.log) ||
        receipt.blockTimeStamp < created ||
        receipt.blockTimeStamp > expires
      )
        continue;
      const index = receipt.log.findIndex((log: unknown) => matches(log, recipient, sale.tokenUnits));
      if (index < 0) continue;
      if (!/^[0-9a-f]{64}$/.test(receipt.id)) throw new Error('Invalid solid transaction ID');
      payment = {
        paidAt: new Date(receipt.blockTimeStamp).toISOString(),
        receiptRef: 'NILE-' + receipt.id + '-' + index,
        ...(/^surf-account-[1-9]\d*$/.test(sale.accountSubject ?? '') ? { activationNotifyAt: new Date() } : {}),
        sweepState:'queued', sweepNextAt:new Date().toISOString(),
      };
      break;
    }
    const completed = Boolean(payment) || (height === head.number && head.timestamp >= expires);
    const result = await strapi.db
      .query(sales)
      .updateMany({
        where: { id: sale.id, nextBlock: height, ...pending },
        data: { ...payment, nextBlock: height + 1, scanFinished: completed },
      });
    if (completed || result.count !== 1) return;
  }
}
// Recover the first eligible block from the persisted creation time even if the
// monitor starts late. Never advance a cursor on an unverified RPC response.
async function firstInvoiceBlock(created: number, head: SolidHead) {
  if (!Number.isFinite(created)) throw new Error('Invalid invoice creation time');
  if (head.timestamp < created) return head.number + 1;
  async function timestamp(height: number) {
    const data = await request('walletsolidity/getblockbynum', {num:height});
    const raw = data.block_header?.raw_data;
    if (raw?.number !== height || !Number.isSafeInteger(raw.timestamp)) throw new Error('Missing Nile block');
    return raw.timestamp!;
  }
  let high = head.number, step = 32, low = Math.max(1, high - step);
  while (low > 1 && await timestamp(low) >= created) {
    high = low; step *= 2; low = Math.max(1, high - step);
  }
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (await timestamp(mid) < created) low = mid + 1; else high = mid;
  }
  return low;
}
async function scanOne(strapi: Core.Strapi, sale: any, head: SolidHead, cache: ReceiptCache) {
  if (sale.nextBlock == null) {
    const baseline = await firstInvoiceBlock(new Date(sale.createdAt).getTime(), head);
    const saved = await strapi.db.query(sales).updateMany({
      where: { id: sale.id, nextBlock: { $null: true }, ...pending }, data: { nextBlock: baseline },
    });
    if (saved.count !== 1) return;
    sale = { ...sale, nextBlock: baseline };
  }
  const from = sale.nextBlock;
  if (!Number.isSafeInteger(from) || from < 1 || !sale.tokenUnits)
    throw new Error('Invalid invoice cursor');
  const to = Math.min(head.number, from + 499);
  if (to < from) return;
  const recipient = addressHex(sale.testDestination).padStart(64, '0');
  let logs: any[] = [];
  if (!nativeReceiptsOnly) {
    try {
      logs = await transferLogs(from, to, recipient);
    } catch (e) {
      if (!(e instanceof PaidRpcMethod)) throw e;
      nativeReceiptsOnly = true;
    }
  }
  if (nativeReceiptsOnly) return scanNative(strapi, sale, head, cache);
  const expires = Date.parse(sale.expiresAt);
  const created = new Date(sale.createdAt).getTime();
  const update: Record<string, unknown> = {
    nextBlock: to + 1,
    scanFinished: to === head.number && head.timestamp >= expires,
  };
  for (const log of logs) {
    if (log?.removed === true || !matches(log, recipient, sale.tokenUnits)) continue;
    const hash = strip(log.transactionHash);
    if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error('Invalid transfer hash');
    const receipt = await request('walletsolidity/gettransactioninfobyid', {
      value: hash,
    });
    if (
      receipt.id !== hash ||
      !Number.isSafeInteger(receipt.blockNumber) ||
      receipt.blockNumber < from ||
      receipt.blockNumber > to ||
      !Number.isSafeInteger(receipt.blockTimeStamp) ||
      !receipt.receipt?.result
    )
      throw new Error('Solid receipt unavailable');
    if (
      receipt.receipt.result !== 'SUCCESS' ||
      receipt.result === 'FAILED' ||
      receipt.blockTimeStamp < created ||
      receipt.blockTimeStamp > expires
    )
      continue;
    if (!Array.isArray(receipt.log)) throw new Error('Invalid solid receipt log');
    const index = receipt.log.findIndex((entry: unknown) => matches(entry, recipient, sale.tokenUnits));
    if (index < 0) throw new Error('Solid receipt does not match indexed transfer');
    Object.assign(update, {
      paidAt: new Date(receipt.blockTimeStamp).toISOString(),
      receiptRef: 'NILE-' + hash + '-' + index,
      ...(/^surf-account-[1-9]\d*$/.test(sale.accountSubject ?? '') ? { activationNotifyAt: new Date() } : {}),
      sweepState:'queued', sweepNextAt:new Date().toISOString(),
      scanFinished: true,
    });
    break;
  }
  await strapi.db.query(sales).updateMany({
    where: { id: sale.id, nextBlock: from, ...pending },
    data: update,
  });
}
export async function scanNile(strapi: Core.Strapi) {
  const store = strapi.db.query(sales);
  const rows = await store.findMany({
    where: pending,
    orderBy: [{ lastScanAt: 'asc' }, { id: 'asc' }],
    limit: 8,
    // PostgreSQL sorts nulls last for ascending dates. Initialize the date when opening each invoice.
  });
  if (!rows.length) return { pending: false };
  const [head, chain] = await Promise.all([solidHead(), rpc('eth_chainId', [])]);
  if (typeof chain !== 'string' || BigInt(chain) !== 3448148188n) throw new Error('Unexpected Nile network');
  if (!nileConfigured()) nativeReceiptsOnly = true;
  const cache: ReceiptCache = new Map();
  for (const sale of rows) {
    try {
      await scanOne(strapi, sale, head, cache);
    } catch {
      strapi.log.warn('Nile monitor: retrying invoice scan at its saved block.');
    }
    await store.updateMany({
      where: { id: sale.id },
      data: { lastScanAt: new Date().toISOString() },
    });
  }
  return { pending: Boolean(await store.count({ where: pending })) };
}

export function guardNile(strapi: Core.Strapi) {
  strapi.documents.use(async (ctx, next) => {
    if (
      (ctx.uid === receivers || ctx.uid === sourceId) &&
      ['create', 'update', 'delete', 'publish', 'unpublish', 'discardDraft'].includes(ctx.action)
    )
      throw new errors.ValidationError('Управляйте тестовыми адресами в разделе «Продажи карт».');
    if (ctx.uid === treasury && (ctx.action === 'create' || ctx.action === 'update')) {
      const data = ctx.params.data as { publicAddress?: string };
      if (data?.publicAddress && /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(data.publicAddress)) {
        return strapi.db.transaction(async ({ trx }) => {
          if (strapi.db.dialect.client === 'postgres')
            await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 1)');
          if (await strapi.db.query(receivers).count({ where: { address: data.publicAddress } }) ||
              await strapi.db.query(sourceId).count({where:{firstAddress:data.publicAddress}}))
            throw new errors.ValidationError('Этот адрес зарезервирован для тестов TRON Nile.');
          return next();
        });
      }
    }
    if (ctx.uid === sales && (ctx.action === 'update' || ctx.action === 'delete')) {
      const existing = await strapi.db.query(sales).findOne({
        where: { documentId: ctx.params.documentId },
        select: ['checkoutMode'],
      });
      if (
        existing?.checkoutMode === 'tron_nile' ||
        (ctx.action === 'update' &&
          (ctx.params.data as { checkoutMode?: string })?.checkoutMode === 'tron_nile')
      )
        throw new errors.ValidationError(
          'Статус счёта Nile обновляет монитор подтверждённых переводов.'
        );
    }
    if (ctx.uid === sales && ctx.action === 'create') {
      const data = ctx.params.data as {
        checkoutMode?: string;
        testDestination: string;
        reference: string;
        paidAt?: string;
        receiptRef?: string;
      };
      if (Object.keys(data).some(key=>key.startsWith('sweep') || key==='gasTxId'))
        throw new errors.ValidationError('Сбор средств обновляется автоматически.');
      if (
        data.checkoutMode === 'tron_nile' &&
        (data.paidAt ||
          data.receiptRef ||
          !(await isAssignedNile(strapi, data.reference, data.testDestination)))
      )
        throw new errors.ValidationError('Создайте тестовый счёт в разделе «Продажи карт».');
    }
    return next();
  });
}
