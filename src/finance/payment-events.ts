import type { Core } from '@strapi/strapi';
import { randomUUID } from 'node:crypto';

export const events='api::payment-event.payment-event';
const deposits='api::live-deposit.live-deposit';

export async function recordEvent(app:Core.Strapi,id:number,eventKind:string,extra:Record<string,unknown>={}) {
  const row=await app.db.query(deposits).findOne({where:{id}});
  if (!row) throw new Error('Missing deposit for payment event');
  const {reference,paymentState,sweepState,totalCents,receivedUnits,txId,transferIndex,
    sweepTxId,treasuryTxId,treasuryTransferIndex,receivedAt,paidAt,overpayment}=row;
  await app.db.query(events).create({data:{documentId:randomUUID().replaceAll('-',''),reference,eventKind,
    details:{paymentState,sweepState,totalCents,receivedUnits,txId,transferIndex,sweepTxId,
      treasuryTxId,treasuryTransferIndex,receivedAt,paidAt,creditUnits:overpayment?.creditUnits,
      reviewer:overpayment?.actor,reviewedAt:overpayment?.at,...extra}}});
}

// An activation before the relay runs replaces the payment-only message.
export function newCardNotice() {
  return { activationNoticeId: randomUUID(), activationNotifyAt: new Date() };
}

// Keep RPC outside the transaction. A lost conditional update cannot produce an event.
export async function transition(app:Core.Strapi,id:number,kind:string,
  change:{where:Record<string,unknown>;data:Record<string,unknown>},extra:Record<string,unknown>={}) {
  return app.db.transaction(async()=>{
    const paid = kind === 'aml_clear' ||
      (['accepted', 'approved'].includes(kind) && change.data.amlStatus == null);
    const activated = kind === 'issuer_issued' && change.data.issuerState === 'issued' && change.data.issuerStatus === 'active';
    const data = paid || activated ? { ...change.data, ...newCardNotice() } : change.data;
    const result=await app.db.query(deposits).updateMany({where: change.where, data});
    if (result.count) await recordEvent(app,id,kind,extra);
    return result;
  });
}
