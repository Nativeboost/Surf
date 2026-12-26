import { hasManagedIntake } from './paid-card-policy';
import { amlQueue } from './amlbot';
import { transition } from './payment-events';
import type { Core } from '@strapi/strapi';
import { createHmac } from 'node:crypto';
import { errors } from '@strapi/utils';
import { mainnetTransfers } from './tron-mainnet';

const uid='api::live-deposit.live-deposit';
type Payment = {
  totalCents:number; receivedUnits?:string; reference?:string; txId?:string; transferIndex?:number;
  customerRef?:string; address?:string; treasuryAddress?:string; overpayment?:any;
};

function stamp(app:Core.Strapi,row:Payment,actor:string,at:string,credit:string) {
  return createHmac('sha256',app.config.get<string[]>('server.app.keys')[0])
    .update(JSON.stringify(['overpayment-v1',row.reference,row.customerRef,row.address,row.treasuryAddress,
      row.txId,row.transferIndex,row.receivedUnits,row.totalCents,actor,at,credit])).digest('hex');
}

export function allocated(app:Core.Strapi,row:Payment) {
  if (!Number.isSafeInteger(row.totalCents) || row.totalCents<=0 || !/^\d+$/.test(row.receivedUnits??'')) return false;
  const excess=BigInt(row.receivedUnits!)-BigInt(row.totalCents)*10000n;
  const a=row.overpayment;
  if (!a) return excess===0n;
  return excess>0n && a.creditUnits===String(excess) && a.status==='owed' &&
    a.signature===stamp(app,row,a.actor,a.at,a.creditUnits);
}

export async function approveOverpayment(app:Core.Strapi,reference:string,input:Record<string,unknown>,actor:string) {
  const store=app.db.query(uid);
  const row=await store.findOne({where:{reference}});
  const reject=()=>new errors.ValidationError('Сверьте сумму, срок и транзакцию заказа.');
  if (!row || hasManagedIntake(row.checkoutKind) || row.paymentState!=='review' || row.amlStatus==='review' || row.sweepState || row.paidAt || row.treasuryTxId ||
      row.sweepTxId || row.signedSweep || row.overpayment || row.issuerState!=='not_requested' ||
      !row.txId || input.txId!==row.txId || input.receivedUnits!==row.receivedUnits ||
      input.totalCents!==row.totalCents || !row.treasuryAddress || !row.customerRef ||
      !Number.isSafeInteger(row.totalCents) || row.totalCents<=0) throw reject();
  const history=await mainnetTransfers(row.address,new Date(row.openedAt).toISOString());
  const t=history.transfers[0];
  if (history.overflow || history.transfers.length!==1 || !t || t.id!==row.txId ||
      t.index!==row.transferIndex || String(t.units)!==row.receivedUnits ||
      !(t.at>=new Date(row.openedAt).getTime() && t.at<=new Date(row.expiresAt).getTime())) throw reject();
  const extra=t.units-BigInt(row.totalCents)*10000n;
  if (extra<=0n) throw reject();
  const creditUnits=String(extra), at=new Date().toISOString();
  const overpayment={creditUnits,status:'owed',actor,at,signature:stamp(app,row,actor,at,creditUnits)};
  const {count}=await transition(app,row.id,'approved',{where:{id:row.id,paymentState:'review',txId:t.id,transferIndex:t.index,
    address:row.address,customerRef:row.customerRef,treasuryAddress:row.treasuryAddress,
    receivedUnits:row.receivedUnits,totalCents:row.totalCents,sweepState:{$null:true},paidAt:{$null:true},
    treasuryTxId:{$null:true},issuerState:'not_requested'},data:{overpayment,
      receivedAt:new Date(t.at),paymentState:'received',sweepState:'waiting',nextCheckAt:new Date(),...amlQueue(row,t.at)}});
  if(count!==1) throw reject();
  return {reference,creditUnits};
}
