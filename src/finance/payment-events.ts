import type { Core } from '@strapi/strapi';
import { randomUUID } from 'node:crypto';

export const events='api::payment-event.payment-event';
const deposits='api::live-deposit.live-deposit';

export async function recordEvent(app:Core.Strapi,id:number,eventKind:string,extra:Record<string,unknown>={}) {
  const row=await app.db.query(deposits).findOne({where:{id}});
  if (!row) throw new Error('Missing deposit for payment event');
  // Write the notification in the same transaction as the verified event. If the
  // card activates before the next tick, its new notice supersedes the pending payment.
  const paid = eventKind === 'aml_clear' ||
    (['accepted', 'approved'].includes(eventKind) && row.amlStatus == null);
  const activated = eventKind === 'test_activation' ||
    (eventKind === 'issuer_issued' && row.issuerState === 'issued' && row.issuerStatus === 'active');
  if (paid || activated) {
    await app.db.query(deposits).updateMany({ where: { id },
      data: { activationNoticeId: randomUUID(), activationNotifyAt: new Date() } });
  }
  const {reference,paymentState,sweepState,totalCents,receivedUnits,txId,transferIndex,
    sweepTxId,treasuryTxId,treasuryTransferIndex,receivedAt,paidAt,overpayment}=row;
  await app.db.query(events).create({data:{documentId:randomUUID().replaceAll('-',''),reference,eventKind,
    details:{paymentState,sweepState,totalCents,receivedUnits,txId,transferIndex,sweepTxId,
      treasuryTxId,treasuryTransferIndex,receivedAt,paidAt,creditUnits:overpayment?.creditUnits,
      reviewer:overpayment?.actor,reviewedAt:overpayment?.at,...extra}}});
}

// Keep RPC outside the transaction. A lost conditional update cannot produce an event.
export async function transition(app:Core.Strapi,id:number,kind:string,
  change:{where:Record<string,unknown>;data:Record<string,unknown>},extra:Record<string,unknown>={}) {
  return app.db.transaction(async()=>{
    const result=await app.db.query(deposits).updateMany(change);
    if (result.count) await recordEvent(app,id,kind,extra);
    return result;
  });
}
