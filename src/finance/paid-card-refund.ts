import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { liveOrders, orderReference, paidCheckout, releasablePayment } from './paid-card-policy';
import { transferClaims, transferKey, transition, TransferAlreadyAllocated, txHash } from './payment-events';
import { confirmedTransfers } from './tron-mainnet';
import { addressHex } from './nile';

// Finance records a transfer that already happened. This service cannot sign or send a refund.
export async function recordPaidCardRefund(
  app: Core.Strapi, reference: string, txId: unknown, recipient: unknown, actor: string,
) {
  const invalid = () => new errors.ValidationError('Сверьте заказ и подтверждённый перевод возврата.');
  if (!orderReference.test(reference) || typeof txId !== 'string' || !txHash.test(txId) ||
      typeof recipient !== 'string' || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(recipient) ||
      !/^admin:[1-9]\d*$/.test(actor)) throw invalid();
  const store = app.db.query(liveOrders);
  const row = await store.findOne({where:{reference,checkoutKind:paidCheckout,issuerState:'issuer_failed'}});
  if (!row || row.sweepState!=='confirmed' || !releasablePayment(row) || !row.issuerFailedAt) throw invalid();
  if (row.refundedAt) {
    if (row.refundTxId !== txId) throw invalid();
    return {reference,status:'refunded'};
  }
  const access = await app.db.query('api::payment-event.payment-event').findOne({
    where:{reference,eventKind:{$in:['take','release']}},orderBy:{id:'desc'},
  });
  if (access?.eventKind !== 'take' || access.details?.actor !== actor) throw invalid();
  const claim = await app.db.query(transferClaims).findOne({where:{
    transferKey:transferKey(row.txId,row.transferIndex),orderSlot:reference+':deposit',
  }});
  if (!claim) throw invalid();
  const payment = (await confirmedTransfers(row.txId,row.address)).find(t => t.index === row.transferIndex);
  if (!payment || payment.from !== addressHex(recipient) || String(payment.units) !== row.receivedUnits) throw invalid();
  const candidates = (await confirmedTransfers(txId,recipient)).filter(t =>
    t.from === addressHex(row.treasuryAddress) && t.at >= Date.parse(row.issuerFailedAt) && t.units === payment.units);
  if (candidates.length !== 1) throw invalid();
  const [refund] = candidates;
  try {
    const saved = await app.db.transaction(async ({trx}) => {
      if (app.db.dialect.client === 'postgres')
        await trx.raw('SELECT pg_advisory_xact_lock(1735082345, hashtext(?))',[reference]);
      const owner = await app.db.query('api::payment-event.payment-event').findOne({
        where:{reference,eventKind:{$in:['take','release']}},orderBy:{id:'desc'},
      });
      if (owner?.eventKind !== 'take' || owner.details?.actor !== actor) throw invalid();
      return transition(app,row.id,'customer_refunded',{
        where:{id:row.id,issuerState:'issuer_failed',refundTxId:{$null:true},refundedAt:{$null:true}},
        data:{refundTxId:txId,refundedAt:new Date(refund.at),openOrderKey:null},
      },{actor},{reference,kind:'refund',id:txId,index:refund.index});
    });
    if (!saved.count) {
      const current = await store.findOne({ where: { id:row.id } });
      if (current?.refundTxId !== txId || !current.refundedAt) throw invalid();
    }
  } catch (error) {
    if (error instanceof TransferAlreadyAllocated) throw invalid();
    throw error;
  }
  return {reference,status:'refunded'};
}
