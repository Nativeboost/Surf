import { manualProvider, verifyBusinessReceipt } from './manual-aml-evidence';
import { signedReceiptReady } from './manual-aml';
import { amlCleared, type ScreenedPayment } from './amlbot';
import { recordEvent, transition, transferClaims, transferKey, TransferAlreadyAllocated } from './payment-events';
import { hasManagedIntake } from './paid-card-policy';
import { allocated } from './overpayment';
import { collectionSigner, receivingConfig } from './receiving-wallet';
import { deriveTronAddress } from './tron-public-address';
import { ledgerEnabled, receiptLedgerReady } from './customer-ledger';
import type { Core } from '@strapi/strapi';
import { createHash } from 'node:crypto';
import { TW } from '@trustwallet/wallet-core';
import { walletCore } from './network';
import { addressHex } from './nile';
import { mainnets } from './custody';
import { mainnetTransfers, transferHistory, request } from './tron-mainnet';

const uid = 'api::live-deposit.live-deposit';
const hash = /^[a-f0-9]{64}$/;
type Envelope = {txID:string;raw_data_hex:string;raw_data:{expiration:number};signature:string[]};
interface Collection extends ScreenedPayment {
  id:number;address:string;treasuryAddress:string;receivingAccount:string;addressIndex:number;
  totalCents:number;receivedUnits:string;receivedAt:string;paymentState:string;
  sweepState?:string;signedSweep?:Envelope;sweepTxId?:string;
  checkoutKind?:string;reference:string;
}
interface Header {
  number:number;timestamp:number;version:number;parentHash:string;txTrieRoot:string;witness_address:string;
}

async function signTransfer(order:Collection,signer:{feeLimit:number;backup:Buffer;password:Buffer}) {
  const {blockID,block_header} = await request<{blockID:string;block_header:{raw_data:Header}}>('walletsolidity/getnowblock',{});
  const head = block_header?.raw_data;
  if (!head || !hash.test(blockID) || parseInt(blockID.slice(0,16),16)!==head.number ||
    Math.abs(Date.now()-head.timestamp)>240000 || !hash.test(head.parentHash) || !hash.test(head.txTrieRoot) ||
    !/^41[0-9a-f]{40}$/.test(head.witness_address)) throw Error('Invalid solid block');
  const core = await walletCore();
  const backup = core.StoredKey.importJSON(signer.backup);
  const pass = signer.password;
  let wallet, child, bytes, encoded;
  try {
    wallet=backup?.wallet(pass);
    if (!wallet || wallet.getAddressForCoin(core.CoinType.tron)!==order.receivingAccount) throw Error('Receiving account mismatch');
    child=wallet.getDerivedKey(core.CoinType.tron,0,0,order.addressIndex);
    if (!child || core.CoinTypeExt.deriveAddress(core.CoinType.tron,child)!==order.address) throw Error('Receiving address mismatch');
    bytes=child.data();
    const transaction={timestamp:head.timestamp,expiration:head.timestamp+240000,feeLimit:signer.feeLimit,
      blockHeader:{number:head.number,timestamp:head.timestamp,version:head.version,parentHash:Buffer.from(head.parentHash,'hex'),
        txTrieRoot:Buffer.from(head.txTrieRoot,'hex'),witnessAddress:Buffer.from(head.witness_address,'hex')},
      triggerSmartContract:{contractAddress:mainnets.TRON.tokens.USDT,ownerAddress:order.address,
        data:Buffer.from('a9059cbb'+addressHex(order.treasuryAddress).padStart(64,'0')+BigInt(order.receivedUnits).toString(16).padStart(64,'0'),'hex')}};
    const proto=TW.Tron.Proto;
    encoded=proto.SigningInput.encode(proto.SigningInput.fromObject({privateKey:bytes,transaction})).finish();
    const output=proto.SigningOutput.decode(core.AnySigner.sign(encoded,core.CoinType.tron));
    if(output.error || Buffer.from(output.refBlockHash).toString('hex')!==blockID.slice(16,32) ||
      Buffer.from(output.refBlockBytes).toString('hex')!==blockID.slice(12,16)) throw Error('Signing failed');
    const tx=JSON.parse(output.json) as Envelope;
    if (!hash.test(tx.txID) || createHash('sha256').update(Buffer.from(tx.raw_data_hex,'hex')).digest('hex')!==tx.txID ||
      tx.signature?.length!==1 || tx.raw_data.expiration!==transaction.expiration) throw Error('Invalid signed transfer');
    return tx;
  } finally { encoded?.fill(0);bytes?.fill(0);child?.delete();wallet?.delete();backup?.delete();pass.fill(0); }
}

export async function reconcileTreasury(app:Core.Strapi,row:Collection) {
  if (!amlCleared(row) || row.paymentState!=='received' || !row.treasuryAddress || row.address===row.treasuryAddress ||
      !row.receivedAt || !allocated(app,row)) return;
  const paid = hasManagedIntake(row.checkoutKind);
  if (paid && (row.amlStatus !== 'clear' || !row.txId || row.transferIndex == null ||
      row.receivedUnits !== String(BigInt(row.totalCents)*10000n) ||
      !await app.db.query(transferClaims).findOne({where:{
        transferKey:transferKey(row.txId,row.transferIndex),orderSlot:row.reference+':deposit',
      }}))) return;
  const store=app.db.query(uid);
  const direct = row.amlProvider === manualProvider && verifyBusinessReceipt() &&
    ['waiting','waiting_gas'].includes(row.sweepState ?? '');
  if (direct && (!ledgerEnabled(app) || !await receiptLedgerReady(app.db.connection) ||
      !await signedReceiptReady(app,row))) return;
  const where={id:row.id,paymentState:'received',
    ...(paid ? {amlStatus:'clear',amlProvider:row.amlProvider ?? {$null:true}} : {})};
  const lease=new Date(Date.now()+60000);
  const claim=await store.updateMany({where:{...where,nextCheckAt:{$lte:new Date()}},data:{nextCheckAt:lease}});
  if(!claim.count) return;
  // The receiving wallet already belongs to Surf. This branch is read-only
  // on TRON and can never fall through to the sweep signer.
  if (direct) {
    const wallet=await receivingConfig(app,true);
    if (!wallet || wallet.treasury!==row.treasuryAddress ||
        (await deriveTronAddress(wallet.xpub,row.addressIndex)).address!==row.address) return;
    const guard={...where,nextCheckAt:lease,sweepState:row.sweepState,issuerState:'not_requested',
      reference:row.reference,txId:row.txId,transferIndex:row.transferIndex,address:row.address,
      customerRef:row.customerRef,receivedUnits:row.receivedUnits,treasuryTxId:{$null:true},
      refundTxId:{$null:true},sweepTxId:{$null:true},signedSweep:{$null:true},
      paymentReviewReason:{$null:true},$or:[{additionalPaymentReview:false},{additionalPaymentReview:{$null:true}}]};
    const since=new Date(row.openedAt!);
    // Read sequentially to avoid a burst and skip the outgoing lookup when the first read fails.
    const incoming=await mainnetTransfers(row.address,since.toISOString());
    const outgoing=await transferHistory(row.address,since.getTime(),true);
    const tx=incoming.transfers[0];
    if (incoming.overflow || incoming.transfers.length!==1 || tx.id!==row.txId || tx.index!==row.transferIndex ||
        tx.units!==BigInt(row.receivedUnits) || tx.at!==new Date(row.receivedAt).getTime() ||
        '41'+tx.from!==row.amlDetails?.manual?.sender || outgoing.overflow || outgoing.ids.size) {
      await transition(app,row.id,'collection_review',{where:guard,data:{
        paymentState:'review',sweepState:'review',paymentReviewReason:'receipt_conflict',nextCheckAt:null,
      }});
      return;
    }
    await transition(app,row.id,'business_received',{where:guard,data:{
      paymentState:'confirmed',sweepState:'custody',paidAt:new Date(tx.at),issuerCheckAt:new Date(),
      nextCheckAt:new Date(Date.now()+24*60*60_000),
    }},{verification:'signed_business_receipt_v1',transferKey:transferKey(tx.id,tx.index)});
    return;
  }
  const {transfers,overflow}=await mainnetTransfers(row.address,row.receivedAt,row.treasuryAddress);
  if (overflow || transfers.length>1 || (transfers.length && transfers[0].units!==BigInt(row.receivedUnits))) {
    await transition(app,row.id,'collection_review',{where,data:{paymentState:'review',sweepState:'review',nextCheckAt:null}},{overflow,transfers:transfers.map(t=>({id:t.id,index:t.index,units:String(t.units),at:t.at}))});
    return;
  }
  if (transfers.length===1) {
    const tx=transfers[0];
    try {
      await transition(app,row.id,'collected',{where,data:{paymentState:'confirmed',sweepState:'confirmed',treasuryTxId:tx.id,
        treasuryTransferIndex:tx.index,paidAt:new Date(tx.at),signedSweep:null,nextCheckAt:null,
        ...(paid ? {issuerCheckAt:new Date()} : {}),
      }},{},paid ? {reference:row.reference,kind:'treasury',id:tx.id,index:tx.index} : undefined);
    } catch (error) {
      if (!(error instanceof TransferAlreadyAllocated)) throw error;
      await transition(app,row.id,'collection_review',{where,data:{
        paymentState:'review',sweepState:'review',paymentReviewReason:'receipt_conflict',nextCheckAt:null,
      }});
    }
    return;
  }
  // A protected offline collector can forward the USDT itself. The same verification recognizes its transfer.
  if(row.sweepState==='review') return;
  let tx=row.signedSweep;
  if (!tx) {
    const signer=await collectionSigner(app,row.treasuryAddress);
    if (!signer) return;
    try {
      const account=await request<{address?:string;balance?:number}>('walletsolidity/getaccount',{address:row.address,visible:true});
      let funded=Boolean(account.address && (account.balance ?? 0)>=signer.feeLimit);
      if(account.address && !funded) {
        const resources=await request<{EnergyLimit?:number;EnergyUsed?:number;NetLimit?:number;NetUsed?:number;freeNetLimit?:number;freeNetUsed?:number}>(
          'wallet/getaccountresource',{address:row.address,visible:true});
        const available=(resources.EnergyLimit??0)-(resources.EnergyUsed??0);
        const bandwidth=(resources.NetLimit??0)-(resources.NetUsed??0)+(resources.freeNetLimit??0)-(resources.freeNetUsed??0);
        if(available>0 && bandwidth>=400) {
          const estimate=await request<{result?:{result?:boolean};energy_used?:number}>('wallet/triggerconstantcontract',{
            owner_address:row.address,contract_address:mainnets.TRON.tokens.USDT,function_selector:'transfer(address,uint256)',
            parameter:addressHex(row.treasuryAddress).padStart(64,'0')+BigInt(row.receivedUnits).toString(16).padStart(64,'0'),visible:true});
          funded=estimate.result?.result===true && Number.isSafeInteger(estimate.energy_used) && estimate.energy_used!>0 && available>=estimate.energy_used!;
        }
      }
      if(!funded){if(row.sweepState!=='waiting_gas') await transition(app,row.id,'waiting_gas',{where:{...where,sweepState:'waiting'},data:{sweepState:'waiting_gas'}});return;}
      tx=await signTransfer(row,signer);
    } finally { signer.password.fill(0); }
    const saved=await transition(app,row.id,'signed',{where:{...where,sweepTxId:{$null:true}},data:{sweepState:'broadcast',sweepTxId:tx.txID,signedSweep:tx}});
    if(!saved.count) return;
  }
  if(tx.raw_data.expiration<=Date.now()) {
    await transition(app,row.id,'signature_expired',{where,data:{sweepState:'review'}});return;
  }
  await recordEvent(app,row.id,'attempt',{attemptTx:tx.txID});
  try {
    await request('wallet/broadcasttransaction',tx);
  } catch (error) {
    await recordEvent(app,row.id,'rpc_error',{attemptTx:tx.txID});
    throw error;
  }
}

// Match a later, independently executed treasury transfer. This read-only
// reconciliation never reopens an order or requests a card or transaction.
export async function reconcileDeferredTreasury(app: Core.Strapi,row:Collection & {issuerState?:string}) {
  if (row.sweepState!=='custody' || row.amlProvider!==manualProvider ||
      row.paymentState!=='confirmed' || !['issued','issuer_failed'].includes(row.issuerState ?? '') ||
      !ledgerEnabled(app) || !amlCleared(row)) return;
  const where={id:row.id,paymentState:'confirmed',sweepState:'custody',issuerState:row.issuerState,
    amlProvider:manualProvider,txId:row.txId,treasuryTxId:{$null:true},refundTxId:{$null:true}};
  const nextCheckAt=new Date(Date.now()+24*60*60_000);
  const claim=await app.db.query(uid).updateMany({where:{...where,nextCheckAt:{$lte:new Date()}},data:{nextCheckAt}});
  if (!claim.count) return;
  const {transfers,overflow}=await mainnetTransfers(row.address,new Date(row.receivedAt).toISOString(),row.treasuryAddress);
  if (!overflow && transfers.length===0) return;
  const tx=transfers[0];
  if (!overflow && transfers.length===1 && tx.units===BigInt(row.receivedUnits) && tx.id!==row.txId) {
    try {
      await transition(app,row.id,'collected',{where:{...where,nextCheckAt},data:{
        sweepState:'confirmed',treasuryTxId:tx.id,treasuryTransferIndex:tx.index,nextCheckAt:null,
      }},{deferred:true},{reference:row.reference,kind:'treasury',id:tx.id,index:tx.index});
      return;
    } catch (error) {
      if (!(error instanceof TransferAlreadyAllocated)) throw error;
    }
  }
  await transition(app,row.id,'collection_review',{where:{...where,nextCheckAt},data:{nextCheckAt:null}},
    {deferred:true,overflow,transfers:transfers.map(t=>({id:t.id,index:t.index,units:String(t.units),at:t.at}))});
}
