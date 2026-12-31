import type { Core } from '@strapi/strapi';
import { randomUUID } from 'node:crypto';
import { postPaymentMovement } from './customer-ledger';

export const events='api::payment-event.payment-event';
const deposits='api::live-deposit.live-deposit';
export const transferClaims = 'api::live-transfer-claim.live-transfer-claim';
export const txHash = /^[a-f0-9]{64}$/;

type TransferClaim = { reference: string; kind: 'deposit' | 'treasury' | 'refund'; id: string; index: number };
export class TransferAlreadyAllocated extends Error {}

export function businessNoticeOwner() {
  const customerRef = process.env.SURF_BUSINESS_PILOT_SUBJECT;
  const customerEmail = process.env.SURF_BUSINESS_PILOT_EMAIL?.trim().toLowerCase();
  if (!customerRef || !/^surf-account-[1-9]\d*$/.test(customerRef) || !customerEmail) return null;
  return { customerRef, customerEmail, productSlug: 'apple-google-pay', issuerProvider: 'izipay' };
}

export function transferKey(id: string, index: number) {
  if (!txHash.test(id) || !Number.isSafeInteger(index) || index < 0)
    throw new Error('Invalid TRON receipt identity');
  return `tron-mainnet:${id}:${index}`;
}

async function allocateTransfer(app: Core.Strapi, claim: TransferClaim) {
  const key = transferKey(claim.id, claim.index);
  const orderSlot = claim.reference + ':' + claim.kind;
  const store = app.db.query(transferClaims);
  const previous = await store.findOne({ where: { $or: [{ transferKey: key }, { orderSlot }] } });
  if (previous) {
    if (previous.transferKey === key && previous.orderSlot === orderSlot) return;
    throw new TransferAlreadyAllocated('TRON receipt is already allocated');
  }
  await store.create({ data: { transferKey: key, orderSlot, orderReference: claim.reference } });
}

export async function recordEvent(app:Core.Strapi,id:number,eventKind:string,extra:Record<string,unknown>={}) {
  const row=await app.db.query(deposits).findOne({where:{id}});
  if (!row) throw new Error('Missing deposit for payment event');
  const {reference,paymentState,sweepState,totalCents,receivedUnits,txId,transferIndex,
    sweepTxId,treasuryTxId,treasuryTransferIndex,receivedAt,paidAt,overpayment,
    issuerState,issuerFeeCents,issuerReviewReason,refundTxId,refundedAt,topupReceiptId,topupObservedCents}=row;
  const subsidy = row.surfSubsidyCents == null ? {} : {
    reservedSubsidyCents: row.surfSubsidyCents,
    ...(eventKind === 'issuer_issued' || eventKind === 'topup_credited' ? {
      settledSubsidyCents: Math.max(0, (eventKind === 'issuer_issued' ? issuerFeeCents : row.topupGrossCents) - totalCents),
    } : {}),
  };
  await app.db.query(events).create({data:{documentId:randomUUID().replaceAll('-',''),reference,eventKind,
    details:{paymentState,sweepState,totalCents,receivedUnits,txId,transferIndex,sweepTxId,
      treasuryTxId,treasuryTransferIndex,receivedAt,paidAt,creditUnits:overpayment?.creditUnits,
      reviewer:overpayment?.actor,reviewedAt:overpayment?.at,issuerState,issuerFeeCents,
      issuerReviewReason,refundTxId,refundedAt,topupReceiptId,topupObservedCents,...subsidy,...extra}}});
}

// Keep RPC outside the transaction. A lost conditional update cannot produce an event.
export async function transition(app:Core.Strapi,id:number,kind:string,
  change:{where:Record<string,unknown>;data:Record<string,unknown>},extra:Record<string,unknown>={},
  receipt?: TransferClaim) {
  return app.db.transaction(async({trx})=>{
    if (receipt && app.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082348, hashtext(?))',[transferKey(receipt.id,receipt.index)]);
    const issuanceNotice = (kind === 'collected' && extra.deferred !== true) || kind === 'issuer_issued';
    const legacyNotice = kind === 'aml_clear' || (['accepted', 'approved'].includes(kind) && change.data.amlStatus == null);
    const businessEvent = kind === 'business_received' || kind === 'topup_credited' ||
      (kind === 'collected' && extra.deferred !== true);
    const order = legacyNotice || issuanceNotice || businessEvent ? await app.db.query(deposits).findOne({
      where: { id }, select: ['checkoutKind','productSlug','issuerProvider','customerRef','customerEmail','businessNoticeId'],
    }) : null;
    const owner = businessEvent && businessNoticeOwner();
    const businessReceipt = owner && order && order.customerRef === owner.customerRef &&
      order.customerEmail === owner.customerEmail && order.productSlug === owner.productSlug &&
      order.issuerProvider === owner.issuerProvider &&
      order.checkoutKind === (kind === 'topup_credited' ? 'izipay_topup' : 'paid_izipay');
    const shouldNotify = order?.checkoutKind !== 'izipay_topup' && (issuanceNotice ||
      (legacyNotice && order?.checkoutKind !== 'paid_izipay'));
    // Issuance can finish in this same scheduler tick. Keep the receipt independent of the activation.
    const data = { ...change.data };
    if (businessReceipt) {
      if (!order.businessNoticeId) Object.assign(data, { businessNoticeId: randomUUID(), businessNotifyAt: new Date() });
    } else if (shouldNotify) {
      Object.assign(data, { activationNoticeId: randomUUID(), activationNotifyAt: new Date() });
    }
    const result=await app.db.query(deposits).updateMany({where: change.where, data});
    if (result.count) {
      if (receipt) await allocateTransfer(app,receipt);
      if ((receipt || ['issuer_issued','topup_credited'].includes(kind)) && app.db.dialect.client === 'postgres') {
        const row = await app.db.query(deposits).findOne({ where: { id } });
        if (row?.checkoutKind === 'paid_izipay' || row?.checkoutKind === 'izipay_topup')
          await postPaymentMovement(trx, row, kind, receipt && transferKey(receipt.id, receipt.index));
      }
      await recordEvent(app,id,kind,extra);
    }
    return result;
  });
}
