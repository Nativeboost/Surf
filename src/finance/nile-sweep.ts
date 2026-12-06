import { createHash } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { TW } from '@trustwallet/wallet-core';
import {
  addressHex,
  isAssignedNile,
  matches,
  nileToken,
  request,
  rpc,
} from './nile';
import { nileCollectionAddress, sourceId } from './nile-addresses';
import { walletCore } from './network';

const sales = 'api::card-sale.card-sale';
const pendingStates = ['queued', 'waiting_gas', 'funding', 'broadcast'];
const eligible = {
  checkoutMode: 'tron_nile',
  paidAt: { $notNull: true },
  sweepState: { $in: pendingStates },
};
const feeLimit = 50_000_000; // SUN; cap per confirmed test invoice, exclusively on Nile.
const gasBudget = feeLimit + 1_000_000;
const retry = (minutes: number) =>
  new Date(Date.now() + minutes * 60000).toISOString();
const hex64 = /^[0-9a-f]{64}$/;
type Block = {
  number: number;
  timestamp: number;
  parentHash: string;
  txTrieRoot: string;
  witness_address: string;
  version: number;
};
type Envelope = {
  txID: string;
  raw_data: { expiration: number };
  raw_data_hex: string;
  signature: string[];
};

async function nileHead() {
  if (BigInt(String(await rpc('eth_chainId', []))) !== 3448148188n)
    throw Error('Unexpected chain');
  const reply = await request('walletsolidity/getnowblock', {});
  const block = reply.block_header?.raw_data as Block | undefined;
  if (
    !block ||
    !hex64.test(reply.blockID || '') ||
    !hex64.test(block.parentHash) ||
    !hex64.test(block.txTrieRoot) ||
    !/^41[0-9a-f]{40}$/.test(block.witness_address) ||
    !Number.isSafeInteger(block.version) ||
    !Number.isSafeInteger(block.number) ||
    BigInt('0x' + reply.blockID!.slice(0, 16)) !== BigInt(block.number) ||
    !Number.isSafeInteger(block.timestamp) ||
    Math.abs(Date.now() - block.timestamp) > 240_000
  )
    throw Error('Stale or invalid solid Nile block');
  return { id: reply.blockID!, block };
}
async function trxBalance(address: string) {
  const data = await request('walletsolidity/getaccount', {
    address,
    visible: true,
  });
  const balance = data.balance ?? 0;
  if (!Number.isSafeInteger(balance) || balance < 0)
    throw Error('Invalid test TRX balance');
  return balance;
}
async function tokenBalance(address: string) {
  const data = await request('walletsolidity/triggerconstantcontract', {
    owner_address: nileToken,
    contract_address: nileToken,
    function_selector: 'balanceOf(address)',
    parameter: addressHex(address).padStart(64, '0'),
    visible: true,
  });
  const value = data.constant_result?.[0];
  if (!value || !hex64.test(value)) throw Error('Invalid test USDT balance');
  return BigInt('0x' + value);
}

// All contract fields are built locally. Neither the buyer nor an RPC response provides an unsigned transaction.
export async function signNileTransfer(
  app: Core.Strapi,
  head: Awaited<ReturnType<typeof nileHead>>,
  receiver: { address: string; childIndex: number },
  destination: string,
  amount: bigint,
  gas: boolean,
): Promise<Envelope> {
  const source = await app.db.query(sourceId).findOne({
    where: { scope: 'nile-usdt' },
    select: ['sealedEntropy', 'firstAddress'],
  });
  const secret =
    source?.sealedEntropy &&
    app.service('admin::encryption').decrypt(source.sealedEntropy);
  if (!secret) throw Error('External test signer');
  const entropy = Buffer.from(secret, 'base64');
  const core = await walletCore();
  const coin = core.CoinType.tron;
  const wallet = core.HDWallet.createWithEntropy(entropy, '');
  entropy.fill(0);
  if (!wallet) throw Error('Invalid Nile account');
  try {
    if (
      wallet.getAddressForCoin(coin) !== source.firstAddress ||
      !Number.isInteger(receiver.childIndex) ||
      receiver.childIndex < 0 ||
      receiver.childIndex > 2147483647 ||
      destination === receiver.address ||
      !(amount > 0n) ||
      amount > 2147483647n * 10000n ||
      (gas && amount > BigInt(gasBudget))
    )
      throw Error('Invalid Nile assignment');
    const child = wallet.getDerivedKey(coin, 0, 0, receiver.childIndex),
      treasury = wallet.getDerivedKey(coin, 0, 1, 0);
    let key: Uint8Array | undefined, encoded: Uint8Array | undefined;
    try {
      if (
        !child ||
        !treasury ||
        core.CoinTypeExt.deriveAddress(coin, child) !== receiver.address ||
        core.CoinTypeExt.deriveAddress(coin, treasury) !== destination
      )
        throw Error('Nile derivation mismatch');
      key = (gas ? treasury : child).data();
      const block = head.block;
      const transaction = {
        timestamp: block.timestamp,
        expiration: block.timestamp + 300000,
        blockHeader: {
          number: block.number,
          timestamp: block.timestamp,
          version: block.version,
          parentHash: Buffer.from(block.parentHash, 'hex'),
          txTrieRoot: Buffer.from(block.txTrieRoot, 'hex'),
          witnessAddress: Buffer.from(block.witness_address, 'hex'),
        },
        ...(gas
          ? {
              transfer: {
                ownerAddress: destination,
                toAddress: receiver.address,
                amount: Number(amount),
              },
            }
          : {
              feeLimit,
              triggerSmartContract: {
                contractAddress: nileToken,
                ownerAddress: receiver.address,
                // Solidity ABI addresses contain 20 bytes, without the TRON network prefix.
                data: Buffer.from(
                  'a9059cbb' +
                    addressHex(destination).padStart(64, '0') +
                    amount.toString(16).padStart(64, '0'),
                  'hex',
                ),
              },
            }),
      };
      const p = TW.Tron.Proto;
      encoded = p.SigningInput.encode(
        p.SigningInput.fromObject({ privateKey: key, transaction }),
      ).finish();
      const output = p.SigningOutput.decode(core.AnySigner.sign(encoded, coin));
      if (
        output.error ||
        Buffer.from(output.refBlockHash).toString('hex') !==
          head.id.slice(16, 32) ||
        Buffer.from(output.refBlockBytes).toString('hex') !==
          head.id.slice(12, 16)
      )
        throw Error('Nile reference block mismatch');
      const envelope = JSON.parse(output.json) as Envelope;
      if (
        !hex64.test(envelope.txID) ||
        createHash('sha256')
          .update(Buffer.from(envelope.raw_data_hex, 'hex'))
          .digest('hex') !== envelope.txID ||
        envelope.raw_data.expiration !== transaction.expiration ||
        envelope.signature?.length !== 1
      )
        throw Error('Invalid signed Nile transfer');
      return envelope;
    } finally {
      key?.fill(0);
      encoded?.fill(0);
      child?.delete();
      treasury?.delete();
    }
  } finally {
    wallet.delete();
  }
}

async function advance(
  app: Core.Strapi,
  id: number,
  head: Awaited<ReturnType<typeof nileHead>>,
) {
  const store = app.db.query(sales);
  // Commit the signed envelope and hash before submitting any transaction. A retry reuses the exact bytes.
  const envelope = await app.db.transaction(
    async ({ trx }): Promise<Envelope | null> => {
      if (app.db.dialect.client === 'postgres')
        await trx.raw('select pg_advisory_xact_lock(1735082351, ?)', [id]);
      const sale = await store.findOne({
        where: {
          id,
          ...eligible,
          sweepNextAt: { $lte: new Date().toISOString() },
        },
      });
      if (!sale) return null;
      const update = (data: Record<string, unknown>) =>
        store.updateMany({ where: { id, sweepState: sale.sweepState }, data });
      const review = async (reason: string) => {
        await update({
          sweepState: 'review',
          sweepReason: reason,
          sweepEnvelope: null,
        });
        return null;
      };
      const receiver = await app.db
        .query('api::nile-receiver.nile-receiver')
        .findOne({
          where: { invoice: sale.reference, address: sale.testDestination },
        });
      if (
        !receiver ||
        !/^NILE-[a-f0-9]{64}-\d+$/.test(sale.receiptRef ?? '') ||
        !(await isAssignedNile(app, sale.reference, sale.testDestination)) ||
        !Number.isSafeInteger(sale.totalCents) ||
        sale.totalCents < 1 ||
        String(BigInt(sale.totalCents) * 10000n) !== sale.tokenUnits
      )
        return review('invoice_mismatch');
      const destination = await nileCollectionAddress(app);
      if (receiver.childIndex == null || !destination) {
        await update({
          sweepState: 'external',
          sweepReason: 'external_signer',
        });
        return null;
      }
      if (
        destination === receiver.address ||
        (sale.sweepAddress && destination !== sale.sweepAddress)
      )
        return review('destination_changed');
      const units = BigInt(sale.tokenUnits);
      if (sale.sweepState === 'broadcast' || sale.sweepState === 'funding') {
        const gas = sale.sweepState === 'funding',
          hash = gas ? sale.gasTxId : sale.sweepTxId;
        const env = sale.sweepEnvelope as Envelope;
        if (!env || env.txID !== hash || !hex64.test(hash))
          return review('missing_envelope');
        const receipt = await request('walletsolidity/gettransactioninfobyid', {
          value: hash,
        });
        if (receipt.id === hash && Number.isSafeInteger(receipt.blockNumber)) {
          const solid = await request('walletsolidity/gettransactionbyid', {
            value: hash,
          });
          if (solid.txID !== hash || !solid.ret?.[0]?.contractRet)
            throw Error('Incomplete solid transaction');
          if (
            solid.ret[0].contractRet !== 'SUCCESS' ||
            receipt.result === 'FAILED'
          )
            return review('transaction_failed');
          if (!gas) {
            const from = addressHex(receiver.address).padStart(64, '0');
            const to = addressHex(destination).padStart(64, '0');
            if (
              receipt.receipt?.result !== 'SUCCESS' ||
              !receipt.log?.some(
                (entry: any) =>
                  matches(entry, to, sale.tokenUnits) &&
                  String(entry.topics?.[1]).toLowerCase().replace(/^0x/, '') ===
                    from,
              )
            )
              return review('unexpected_transfer_event');
          }
          await update({
            sweepState: gas ? 'queued' : 'confirmed',
            sweepEnvelope: null,
            sweepReason: null,
            sweepNextAt: retry(0),
          });
          return null;
        }
        if (head.block.timestamp > env.raw_data.expiration + 60000)
          return review('expired_check_tx');
        await update({ sweepNextAt: retry(1) });
        return Date.now() < env.raw_data.expiration ? env : null;
      }
      const balance = await trxBalance(receiver.address);
      let gas = false,
        amount = units;
      if (balance < gasBudget) {
        if (sale.gasTxId) return review('insufficient_gas_after_funding');
        amount = BigInt(gasBudget - balance);
        if ((await trxBalance(destination)) < Number(amount) + 2_000_000) {
          await update({
            sweepState: 'waiting_gas',
            sweepReason: 'fund_nile_treasury',
            sweepAddress: destination,
            sweepNextAt: retry(10),
          });
          return null;
        }
        gas = true;
      }
      if ((await tokenBalance(receiver.address)) < units)
        return review('insufficient_test_usdt');
      const signed = await signNileTransfer(
        app,
        head,
        receiver,
        destination,
        amount,
        gas,
      );
      await update({
        sweepState: gas ? 'funding' : 'broadcast',
        sweepAddress: destination,
        sweepEnvelope: signed,
        sweepNextAt: retry(1),
        sweepReason: null,
        ...(gas ? { gasTxId: signed.txID } : { sweepTxId: signed.txID }),
      });
      return signed;
    },
  );
  if (envelope) {
    const reply = await request('wallet/broadcasttransaction', envelope);
    // A transport error or duplicate submission is not proof of settlement.
    // Keep polling the persisted hash even if this node declines the broadcast.
    if (reply.result !== true && reply.code !== 'DUP_TRANSACTION_ERROR') {
      const code =
        typeof reply.code === 'string' && /^[A-Z_]{1,50}$/.test(reply.code)
          ? reply.code
          : 'UNAVAILABLE';
      await store.updateMany({
        where: {
          id,
          sweepState: { $in: ['broadcast', 'funding'] },
          $or: [{ gasTxId: envelope.txID }, { sweepTxId: envelope.txID }],
        },
        data: { sweepReason: 'nile_rpc_' + code },
      });
    }
  }
}

export async function processNileSweeps(app: Core.Strapi) {
  const store = app.db.query(sales);
  const rows = await store.findMany({
    where: { ...eligible, sweepNextAt: { $lte: new Date().toISOString() } },
    select: ['id'],
    orderBy: { sweepNextAt: 'asc' },
    limit: 3,
  });
  if (rows.length) {
    const head = await nileHead();
    for (const { id } of rows) {
      try {
        await advance(app, id, head);
      } catch {
        await store.updateMany({
          where: {
            id,
            ...eligible,
            sweepNextAt: { $lte: new Date().toISOString() },
          },
          data: { sweepNextAt: retry(2) },
        });
        app.log.warn(
          'Nile treasury transfer deferred; persisted receipt and transaction retained.',
        );
      }
    }
  }
  return Boolean(await store.count({ where: eligible }));
}
