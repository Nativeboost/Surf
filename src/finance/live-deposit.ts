import { buyerDigest, digest, invoiceSummary, reservedInvoice, saveInvoice } from './business-invoice';
import { queueSignedBusinessCheck, existingBusinessOrder, heldCheckout, heldOrder, manualAdmission, payerReview, pendingReservation, reservedOrders, reservedReviewer, unpaidReservation } from './manual-aml';
import { manualProvider, mandate, reservedIntake, validAdmission } from './manual-aml-evidence';
import { cardMailReady } from '../customer/pilot-mail';
import { relayLiveNotices } from './activation-receipt';
import { amlConfig, amlQueue, screenDeposit, automaticBusinessProvider, automaticBusinessReady } from './amlbot';
import { scorechainPolicy } from './scorechain';
import { events, recordEvent, transition, transferClaims, TransferAlreadyAllocated } from './payment-events';
import { receivingConfig } from './receiving-wallet';
import { invoiceQr } from './customer-invoice';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { createHmac, randomUUID } from 'node:crypto';
import type { Buyer } from '../customer/invoice';
import { deriveTronAddress } from './tron-public-address';
import { checkMainnetReader, checkTatumSender, mainnetTransfers, transferHistory } from './tron-mainnet';
import { addressHex } from './nile';
import { reconcileDeferredTreasury, reconcileTreasury } from './tron-collection';
import { activationUid, acceptedReceipt } from './manual-activation';
import { purchaseCents } from './product-price';
import { businessKeyStatus } from './issuers/paid-key';
import { izipayPaidCard } from './issuers/izipay';
import { businessProduct, businessWalletRequired, liveOnly, orderReference, pilotIssueCents, businessSubsidyLimit, businessRetailBps, pilotProduct, flexProduct, liveOrders as deposits, managedIntake, hasManagedIntake, paidCheckout, paidCheckoutConfig, issuanceConfig, paidWebhookSecret, paidTopUp, topUpLimits } from './paid-card-policy';
import { reconcilePaidCards } from './paid-card-issuance';
import { assertLedgerReady, receiptLedgerReady } from './customer-ledger';
import { listTopUpTariffs } from './top-up-settings';
import { canOfferLiveTopUp, quoteLiveTopUp, reconcileLiveCardTopUps } from './live-card-topup';

const treasury = 'api::treasury-wallet.treasury-wallet';
const catalog = 'api::card-product.card-product';
const minute = 60_000;
const settlementGrace = 15 * minute;
const invoiceLife = 30 * minute;
const abandonedAddressAfter = 24 * 60 * minute;

async function issuePrice(app: Core.Strapi, minCents: number, slug: typeof flexProduct | typeof businessProduct) {
  const business = slug === businessProduct;
  const product = await app.db.query(catalog).findOne({
    where: { slug, issuanceType: business ? 'apple_google_pay' : 'virtual', availability: 'available' },
    select: ['slug', 'name', 'priceUsd'],
  });
  if (!product) return null;
  const totalCents = business ? pilotIssueCents : purchaseCents(product.priceUsd);
  return totalCents >= minCents ? { product, totalCents } : null;
}

export async function paidFlexPrice(app: Core.Strapi, buyer: Buyer) {
  if (pilotProduct(app, buyer, flexProduct) !== flexProduct) return null;
  const config = paidCheckoutConfig();
  if (!config || !await receivingConfig(app)) return null;
  if (app.db.dialect.client === 'postgres' && !await assertLedgerReady(app).then(() => true, () => false)) return null;
  if (liveOnly(buyer) && (!await cardMailReady(buyer.email) ||
      !canOfferLiveTopUp(app, buyer, flexProduct) || await alreadyIssued(app, buyer) ||
      !await izipayPaidCard(flexProduct).canIssueFirstFlex(buyer.email, config.maxFeeCents).catch(() => false))) return null;
  return (await issuePrice(app, config.maxFeeCents, flexProduct))?.product.priceUsd ?? null;
}

async function alreadyIssued(app: Core.Strapi, buyer: Buyer) {
  return await app.db.query(deposits).findOne({where: {
    customerRef: buyer.subject, issuerState: 'issued',
  }, select:['id']}) || await app.db.query('api::flex-pilot-card.flex-pilot-card').findOne({
    where: { ownerSubject: buyer.subject }, select: ['id'],
  });
}

export async function renewableOrder(app:Core.Strapi,buyer:Buyer) {
  const order=await existingBusinessOrder(app,buyer);
  if (!order || order.customerEmail!==buyer.email || !unpaidReservation(order) ||
      !(new Date(order.expiresAt).getTime()+settlementGrace<=Date.now()) ||
      !await heldOrder(app,order) || !await heldCheckout(app,buyer,order.treasuryAddress) ||
      await app.db.query(transferClaims).findOne({where:{orderReference:order.reference}})) return null;
  return order;
}

const automaticBusiness = () => process.env.SURF_BUSINESS_AUTOMATIC === 'true';

// Recheck under the allocation lock. An unresolved order, reservation or
// prior payer decision must never be replaced by a fresh automatic invoice.
async function automaticCheckout(app: Core.Strapi, buyer: Buyer, db = app.db.connection) {
  if (!automaticBusinessReady() || !paidWebhookSecret() || !process.env.TATUM_API_KEY?.trim() ||
      pilotProduct(app,buyer,businessProduct) !== businessProduct ||
      !await receiptLedgerReady(db) || await payerReview(app,buyer.subject) ||
      (buyer.subject==='surf-account-6' && await reservedInvoice(app))) return null;
  const previous = await app.db.query(deposits).findMany({where:{
    $or:[{customerRef:buyer.subject},{customerEmail:buyer.email}], checkoutKind:paidCheckout,
  }});
  if (previous.some(r=>r.amlProvider!==automaticBusinessProvider || r.paymentState!=='expired' ||
      r.amlStatus!=='required' || r.issuerState!=='not_requested' || r.openOrderKey || r.txId ||
      r.receivedAt || r.receivedUnits || r.paymentReviewReason || r.additionalPaymentReview)) return null;
  return issuanceConfig();
}

async function businessCheckout(app: Core.Strapi, buyer: Buyer) {
  if (automaticBusiness()) return automaticCheckout(app,buyer);
  if (buyer.subject==='surf-account-6' && await reservedInvoice(app)) {
    const wallet=await receivingConfig(app);
    if (!wallet || !paidWebhookSecret() || !await reservedReviewer(app,buyer)) return null;
    // An existing decision, including a hold, must never switch to deferred review.
    if (await payerReview(app,buyer.subject))
      return await manualAdmission(app,buyer,wallet.treasury) ? issuanceConfig() : null;
    if (!await heldCheckout(app,buyer,wallet.treasury)) return null;
    if (await existingBusinessOrder(app,buyer) && !await renewableOrder(app,buyer)) return null;
    return issuanceConfig();
  }
  if (app.db.dialect.client === 'postgres' && await app.db.query(deposits).findOne({
    where:{customerRef:buyer.subject,amlProvider:manualProvider},select:['id']})) return null;
  if (process.env.SURF_BUSINESS_AML_MANDATE === undefined) {
    if (app.db.dialect.client === 'postgres' && await payerReview(app,buyer.subject)) return null;
    return paidCheckoutConfig();
  }
  const wallet = await receivingConfig(app);
  if (!wallet || !paidWebhookSecret() || !await manualAdmission(app,buyer,wallet.treasury)) return null;
  return issuanceConfig();
}

async function businessIssueOffer(app: Core.Strapi, buyer: Buyer) {
  const terms=await businessTerms(app,buyer,await businessCheckout(app,buyer));
  const invoice=buyer.subject==='surf-account-6' && await reservedInvoice(app);
  return invoice && terms && terms.issueCents>invoice.issuerFeeLimitCents ? null : terms;
}

// A read-only issuer quote is independent of permission to take payment.
// Only businessIssueOffer can supply a quote to the payment endpoints.
async function businessTerms(app: Core.Strapi, buyer: Buyer, config: ReturnType<typeof issuanceConfig>) {
  if (!config) return null;
  const subsidyLimit = businessSubsidyLimit(app, buyer);
  if (subsidyLimit === null ||
      !await cardMailReady(buyer.email)) return null;
  // Only the pinned Business invitation can stage issuance before opening
  // funding. Keep the approved limits and tariff mandatory even in this case.
  const fundingReady = businessKeyStatus().businessKeyBound
    ? !!topUpLimits() : canOfferLiveTopUp(app, buyer);
  if (!config || !fundingReady || !await receivingConfig(app,automaticBusiness()) ||
      !await assertLedgerReady(app).then(() => true, () => false)) return null;
  if (await alreadyIssued(app, buyer)) return null;
  // No top-up amount is chosen or reserved at purchase. Funding gets its own quote.
  const tariff = (await listTopUpTariffs(app, false)).find(t => t.purpose === 'apple_google_top_up_v1');
  if (!tariff || tariff.retailBps !== businessRetailBps || !await issuePrice(app, 0, businessProduct)) return null;
  return izipayPaidCard(businessProduct)
    .businessOffer(buyer.email, Math.min(pilotIssueCents + subsidyLimit, config.maxFeeCents)).catch(() => null);
}

async function lastIndex(app:Core.Strapi) {
  const row = await app.db.query(deposits).findOne({orderBy:{addressIndex:'desc'},select:['addressIndex']});
  return row?.addressIndex ?? 0;
}

async function dedicatedAddress(app:Core.Strapi, xpub:string, index:number) {
  const {address} = await deriveTronAddress(xpub,index);
  if (await app.db.query(treasury).count({where:{publicAddress:address}}) ||
      await app.db.query('api::nile-receiver.nile-receiver').count({where:{address}}))
    throw new errors.ValidationError('Use a dedicated mainnet receiving account.');
  return address;
}

// Super-admin only. Recheck the owner, reviewer and absence of prior
// obligations under the allocation lock after the remote read-only calls.
export async function reserveBusinessInvoice(app:Core.Strapi,buyer:Buyer,operator:number,
  ready:()=>Promise<boolean>) {
  const unavailable = () => new errors.ValidationError('Business invoice unavailable.');
  if (app.db.dialect.client!=='postgres' || buyer.subject!=='surf-account-6' ||
      !businessKeyStatus().businessKeyBound || !paidWebhookSecret() || !await ready()) throw unavailable();
  const owner = buyerDigest(buyer);
  const previous = await reservedInvoice(app);
  if (previous) {
    if (previous.owner!==owner) throw unavailable();
    return invoiceSummary(previous);
  }
  const wallet = await receivingConfig(app);
  const terms = await businessTerms(app,buyer,issuanceConfig());
  if (!wallet || !terms) throw unavailable();
  await checkMainnetReader();
  const index = await lastIndex(app)+1;
  const address = await dedicatedAddress(app,wallet.xpub,index);
  if ((await deriveTronAddress(wallet.xpub,0)).address===wallet.treasury) throw unavailable();
  const history = await transferHistory(address,0);
  if (history.overflow || history.ids.size || !invoiceQr(address)) throw unavailable();
  return app.db.transaction(async ({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    if (!await ready()) throw unavailable();
    const existing = await reservedInvoice(app);
    if (existing) {
      if (existing.owner!==owner) throw unavailable();
      return invoiceSummary(existing);
    }
    const current = await receivingConfig(app);
    if (!current || current.treasury!==wallet.treasury || current.xpub!==wallet.xpub ||
        await lastIndex(app)+1!==index || !await issuePrice(app,pilotIssueCents,businessProduct) ||
        await app.db.query(deposits).findOne({where:{ $or:[{address},{addressIndex:index},
          {customerRef:buyer.subject},{customerEmail:buyer.email}]},select:['id']})) throw unavailable();
    return saveInvoice(app,{owner,operator,addressIndex:index,destinationHash:digest(address),
      treasuryHash:digest(wallet.treasury),issuerFeeLimitCents:terms.issueCents,issuerTopUpBps:terms.bps});
  });
}

async function verifyUnusedAddress(address:string) {
  const history=await transferHistory(address,0);
  if (history.overflow || history.ids.size) throw new errors.ValidationError('Check previous transfer.');
}

// Never extend an old QR. Reserve the next address without starting its clock.
// Network reads run outside the allocation lock. Keep polling the old address.
export async function renewBusinessInvoice(app:Core.Strapi,buyer:Buyer,reference:string,
  offer?:Awaited<ReturnType<typeof businessIssueOffer>>) {
  const unavailable=()=>new errors.ValidationError('Business renewal unavailable.');
  const prior=await reservedInvoice(app);
  if (!prior || prior.reference!==reference || prior.owner!==buyerDigest(buyer) ||
      !paidWebhookSecret() || buyer.subject!=='surf-account-6') throw unavailable();
  const old=await renewableOrder(app,buyer);
  const wallet=await receivingConfig(app);
  const terms=offer ?? await businessIssueOffer(app,buyer);
  if (!wallet || !old || old.reference!==reference || !terms || terms.issueCents>prior.issuerFeeLimitCents ||
      (await deriveTronAddress(wallet.xpub,prior.addressIndex)).address!==old.address) throw unavailable();
  if (!offer) await checkMainnetReader();
  const index=Math.max(await lastIndex(app),prior.addressIndex)+1;
  const address=await dedicatedAddress(app,wallet.xpub,index);
  if (address===old.address || address===wallet.treasury || !invoiceQr(address)) throw unavailable();
  await Promise.all([verifyUnusedAddress(old.address),verifyUnusedAddress(address)]);
  return app.db.transaction(async({trx})=>{
    await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const current=await reservedInvoice(app);
    if (!current || current.owner!==prior.owner) throw unavailable();
    if (current.reference!==reference) {
      if (offer) return invoiceSummary(current);
      throw unavailable();
    }
    const config=await receivingConfig(app);
    const row=await renewableOrder(app,buyer);
    const store=app.db.query(deposits);
    if (!row || row.id!==old.id || !config || config.xpub!==wallet.xpub || config.treasury!==wallet.treasury ||
        await alreadyIssued(app,buyer) || await lastIndex(app)+1!==index ||
        await store.findOne({where:{$or:[{address},{addressIndex:index}]},select:['id']})) throw unavailable();
    const next=await saveInvoice(app,{owner:prior.owner,operator:prior.operator,treasuryHash:prior.treasuryHash,
      addressIndex:index,destinationHash:digest(address),issuerFeeLimitCents:terms.issueCents,
      issuerTopUpBps:terms.bps},reference);
    const changed=await store.updateMany({where:{id:row.id,reference,paymentState:'expired',
      openOrderKey:{$null:true},amlStatus:'required',issuerState:'not_requested',txId:{$null:true},
      paymentReviewReason:{$null:true}},data:{amlDetails:{manual:{intake:reservedIntake,supersededBy:next.reference}}}});
    if (changed.count!==1) throw unavailable();
    await recordEvent(app,row.id,'invoice_superseded',{supersededBy:next.reference});
    return next;
  });
}

export async function businessPilotPrice(app: Core.Strapi, buyer: Buyer) {
  return await businessIssueOffer(app, buyer) ? pilotIssueCents / 100 : null;
}

export async function createLiveDeposit(
  app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>, kind: typeof paidCheckout | typeof paidTopUp = paidCheckout,
) {
  const topup = kind === paidTopUp;
  const automatic = !topup && input.slug===businessProduct && automaticBusiness();
  const pinned = !automatic && !topup && input.slug===businessProduct && buyer.subject==='surf-account-6' &&
    businessKeyStatus().businessKeyBound && !!await reservedInvoice(app);
  const issuer = topup ? null : automatic ? (automaticBusinessReady() && paidWebhookSecret() ? issuanceConfig() : null) : pinned ? (paidWebhookSecret() ? issuanceConfig() : null)
    : input.slug === businessProduct && process.env.SURF_BUSINESS_AML_MANDATE !== undefined
      ? (paidWebhookSecret() && mandate() ? issuanceConfig() : null) : paidCheckoutConfig();
  const config = await receivingConfig(app,automatic);
  const store = app.db.query(deposits);
  // Top-ups inherit the owned card's product, never a caller-supplied slug.
  const target = topup && typeof input.cardReference === 'string' && orderReference.test(input.cardReference)
    ? await store.findOne({where:{reference:input.cardReference,customerRef:buyer.subject,
        checkoutKind:paidCheckout, issuerState:'issued'},select:['productSlug']}) : null;
  const product = pilotProduct(app, buyer, topup ? target?.productSlug : input.slug);
  if (!product || !config || (topup ? !target || !canOfferLiveTopUp(app, buyer, product) : !issuer || input.slug !== product || input.quantity !== 1) ||
      typeof input.nonce !== 'string' || !/^[a-f0-9]{32}$/.test(input.nonce))
    throw new errors.ValidationError('Paid card checkout unavailable.');
  const nonceParts = topup ? [buyer.subject, kind, input.nonce] : [buyer.subject, input.nonce];
  const reference = 'live-' + createHmac('sha256', app.config.get<string[]>('server.app.keys')[0])
    .update(JSON.stringify(nonceParts)).digest('hex').slice(0,32);
  const resultIfSaved = (saved: { reference: string; productSlug: string; totalCents: number; checkoutKind?: string;
    topupCardReference?: string; topupCreditCents?: number }) => {
    if (saved.checkoutKind !== kind || saved.productSlug !== product ||
        (topup ? saved.totalCents !== input.grossCents || saved.topupCreditCents !== input.creditCents ||
          saved.topupCardReference !== input.cardReference : saved.totalCents !== input.quotedCents))
      throw new errors.ValidationError('Invoice parameters have changed or another order is still open.');
    return {reference:saved.reference};
  };
  const previous = await store.findOne({where:{reference,customerRef:buyer.subject}});
  if (previous) return resultIfSaved(previous);
  const open = await store.findOne({where:{openOrderKey:buyer.subject}});
  if (open) return resultIfSaved(open);
  if (app.db.dialect.client === 'postgres') await assertLedgerReady(app);
  const load = topup ? await quoteLiveTopUp(app,buyer,input) : null;
  const business = product === businessProduct;
  if (!topup && !business && liveOnly(buyer) && !await paidFlexPrice(app, buyer))
    throw new errors.ValidationError('Flex+ issuance unavailable.');
  const offer = !topup && business ? await businessIssueOffer(app, buyer) : null;
  if (!topup && business && !offer) throw new errors.ValidationError('Business issuance unavailable.');
  // Freeze the actual issuer quote, never the entire subsidy allowance.
  const feeLimit = offer?.issueCents ?? issuer?.maxFeeCents ?? 0;
  const customerFloor = business ? pilotIssueCents : feeLimit;
  const issueQuote = issuer ? await issuePrice(app,customerFloor,product) : null;
  if (topup ? !load || load.creditCents !== input.creditCents : !issueQuote || issueQuote.totalCents !== input.quotedCents)
    throw new errors.ValidationError('Review the updated price.');
  await checkMainnetReader();
  if (pinned && offer) {
    const rows=await reservedOrders(app,buyer.subject);
    for (const past of rows) {
      if (unpaidReservation(past,true)) await verifyUnusedAddress(past.address);
    }
    const expired=rows.find(row=>unpaidReservation(row));
    if (expired) await renewBusinessInvoice(app,buyer,expired.reference,offer);
  }
  const first = await deriveTronAddress(config.xpub,0);
  const destination = config.treasury;
  const reservation = await app.db.transaction(async ({trx}) => {
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 9)');
    const saved = await store.findOne({where:{reference,customerRef:buyer.subject}}) ??
      await store.findOne({where:{openOrderKey:buyer.subject}});
    if (saved) return resultIfSaved(saved);
    let productName: string;
    if (load) {
      const target = await store.findOne({ where: { reference: load.cardReference, customerRef: buyer.subject,
        checkoutKind: paidCheckout, productSlug: product, issuerProvider: 'izipay',
        issuerState: 'issued', paymentState: 'confirmed',
        ...(business ? { customerEmail: buyer.email, issuerStatus: 'active' } : {}),
        ...(business && businessWalletRequired(buyer)
          ? { walletPreparedAt: { $notNull: true }, walletAcknowledgedAt: { $notNull: true } } : {}),
      }, select: ['productName'] });
      if (!target) throw new errors.ValidationError('Card unavailable.');
      productName = target.productName;
    } else {
      if (app.db.dialect.client === 'postgres' && await store.findOne({where:{
        checkoutKind:paidCheckout, customerRef:buyer.subject, issuerState:'issued',
      },select:['id']})) throw new errors.ValidationError('The pilot card is already issued.');
      const currentQuote = await issuePrice(app,customerFloor,product);
      if (!currentQuote || currentQuote.totalCents !== issueQuote!.totalCents)
        throw new errors.ValidationError('Review the updated price.');
      productName = currentQuote.product.name;
    }
    const pool = await app.db.query(treasury).findOne({where:{
      active:true,asset:'USDT',network:'TRON',addressSource:'trust_wallet',publicAddress:destination}});
    if (!pool || first.address===destination) throw new errors.ValidationError('Mainnet receiving account is not configured.');
    const reserved = await reservedInvoice(app);
    if (automatic && !await automaticCheckout(app,buyer,trx))
      throw new errors.ValidationError('Automatic Business checkout unavailable.');
    const activate = !automatic && business && !topup && buyer.subject==='surf-account-6' ? reserved : null;
    const index = activate?.addressIndex ?? Math.max(await lastIndex(app),reserved?.addressIndex ?? 0)+1;
    const address = await dedicatedAddress(app,config.xpub,index);
    if (activate && (!businessKeyStatus().businessKeyBound || activate.owner!==buyerDigest(buyer) ||
        activate.destinationHash!==digest(address) || activate.treasuryHash!==digest(destination) ||
        feeLimit>activate.issuerFeeLimitCents || await store.findOne({where:{$or:[
          {address},{reference:activate.reference},{addressIndex:index}]},select:['id']})))
      throw new errors.ValidationError('Business invoice changed.');
    const invoiceReference = activate?.reference ?? reference;
    const now = Date.now();
    // Freeze the obligation on both paid order types, independently of provider responses.
    const policy = scorechainPolicy();
    if (activate && (!pinned || !await reservedReviewer(app,buyer)))
      throw new errors.ValidationError('Business reviewer unavailable.');
    const held = !!activate && await heldCheckout(app,buyer,destination) &&
      !await existingBusinessOrder(app,buyer) && !await alreadyIssued(app,buyer);
    const manual = !automatic && business && !topup && !held && process.env.SURF_BUSINESS_AML_MANDATE !== undefined;
    if (activate && !manual && !held) throw new errors.ValidationError('Business review unavailable.');
    const admission = manual ? await manualAdmission(app,buyer,destination) : null;
    if (business && !topup && !manual && app.db.dialect.client === 'postgres' &&
        await payerReview(app,buyer.subject)) throw new errors.ValidationError('Business under review.');
    if (!automatic && (manual ? !admission : !held && policy.state !== 'required'))
      throw new errors.ValidationError('Paid card checkout unavailable.');
    const created = await store.create({data:{
      ...(automatic ? {amlProvider:automaticBusinessProvider,amlDetails:{threshold:amlConfig()!.threshold}} :
        held ? {amlProvider:manualProvider,amlDetails:{manual:{intake:reservedIntake}}} :
        admission ? {amlProvider:manualProvider,amlDetails:{manual:{admission}}} :
        {amlProvider:'scorechain',scorechainMinimum:policy.minimum}),
      ...(business ? { surfSubsidyCents: Math.max(0, load ? load.issuerCents - load.customerCents : feeLimit - pilotIssueCents) } : {}),
      documentId:randomUUID().replaceAll('-',''), reference:invoiceReference,address,addressIndex:index,
      receivingAccount:first.address,treasuryAddress:destination,customerRef:buyer.subject,customerEmail:buyer.email,
      checkoutKind:kind,openOrderKey:buyer.subject,issuerProvider:'izipay',productSlug:product,productName,
      ...(load ? { topupCardReference: load.cardReference, topupGrossCents: load.issuerCents, topupCreditCents: load.creditCents }
        : { issuerFeeLimitCents: feeLimit }),
      totalCents:load?.customerCents ?? issueQuote!.totalCents,openedAt:new Date(now),expiresAt:new Date(now+invoiceLife),
      nextCheckAt:new Date(now),amlStatus:'required',paymentState:'allocating',issuerState:'not_requested',
    }});
    await recordEvent(app,created.id,'address_reserved');
    return {reference:invoiceReference, prepare:business && !topup ? created : null};
  });
  // Only the creator of a new Business invoice starts a history check. Run
  // outside the allocation lock, using the scheduler's ordinary lease. If
  // Tatum is slow or unavailable the reservation stays private for retry.
  if ('prepare' in reservation && reservation.prepare) {
    await prepareAddress(app,reservation.prepare).catch(() => {
      app.log.warn('Business address check deferred to the deposit worker.');
    });
  }
  return {reference:reservation.reference};
}

interface PendingDeposit {
  amlDetails?: {threshold?:number} | null;
  amlStatus?:string;
  amlProvider?:string | null;
  checkoutKind?:string;
  productSlug?:string;
  customerRef?:string;
  customerEmail?:string;
  treasuryAddress?:string;
  reference: string;
  id:number; address:string; paymentState:string; totalCents:number;
  openedAt:string; expiresAt:string;
}

async function prepareAddress(app: Core.Strapi, row: PendingDeposit) {
  const store = app.db.query(deposits);
  const now = Date.now();
  const lease = new Date(now + minute);
  const where = { id:row.id,paymentState:'allocating' };
  const claim = await store.updateMany({where:{...where,nextCheckAt:{$lte:new Date(now)}},data:{nextCheckAt:lease}});
  if (!claim.count) return;
  const owned = { ...where, nextCheckAt: lease };
  if (now - Date.parse(row.openedAt) >= abandonedAddressAfter) {
    await transition(app,row.id,'address_setup_expired',{where:owned,data:{
      paymentState:'expired',paymentReviewReason:'address_setup_expired',openOrderKey:null,nextCheckAt:null,
    }});
    return;
  }
  // The address stays private until checked. A spent reservation is never reused.
  const history = await transferHistory(row.address,0);
  if (history.overflow || history.ids.size) {
    await transition(app,row.id,'address_unavailable',{where:owned,data:{
      paymentState:'review',paymentReviewReason:'address_unavailable',openOrderKey:null,nextCheckAt:null,
    }});
    return;
  }
  const opened = Date.now();
  if (row.amlProvider === manualProvider) {
    const c = mandate();
    const saved = await store.findOne({where:owned});
    const held = saved && await heldOrder(app,saved) && saved.amlStatus==='required' &&
      await heldCheckout(app,{subject:saved.customerRef,email:saved.customerEmail},saved.treasuryAddress);
    // An in-flight allocation from an earlier deployment may not have a pin
    // yet. Keep its lease and retry privately without starting the timer.
    if (!held && saved && process.env.SURF_BUSINESS_AML_MANDATE===undefined &&
        !await payerReview(app,saved.customerRef) && await pendingReservation(app,saved)) return;
    if (!held && (!c || !saved || !validAdmission(c,{...saved,openedAt:new Date(opened).toISOString(),expiresAt:new Date(opened+invoiceLife).toISOString()}))) {
      await transition(app,row.id,'manual_admission_invalid',{where:owned,data:{
        paymentState:'review',paymentReviewReason:'address_unavailable',nextCheckAt:null,
      }});
      return;
    }
  }
  await transition(app,row.id,'opened',{where:owned,data:{
    paymentState:'awaiting',openedAt:new Date(opened),expiresAt:new Date(opened+invoiceLife),nextCheckAt:new Date(opened),
  }});
}

// Use only the sender decoded from the confirmed token event. A change to
// the invitation must not silently exempt an outstanding Business order.
async function businessSenderCheck(row: PendingDeposit, from: string) {
  if (row.checkoutKind !== paidCheckout || row.productSlug !== businessProduct ||
      row.totalCents !== pilotIssueCents) return;
  if (!row.customerRef || row.customerRef !== process.env.SURF_BUSINESS_PILOT_SUBJECT ||
      !row.customerEmail || row.customerEmail !== process.env.SURF_BUSINESS_PILOT_EMAIL?.trim().toLowerCase() ||
      !row.treasuryAddress || from === addressHex(row.address) || from === addressHex(row.treasuryAddress))
    return 'unavailable';
  return checkTatumSender(from);
}

export async function checkLiveDeposit(app: Core.Strapi, row: PendingDeposit) {
  if (!process.env.TATUM_API_KEY) return;
  if (row.paymentState==='allocating') return prepareAddress(app,row);
  if (!['awaiting','expired'].includes(row.paymentState)) return;
  const store = app.db.query(deposits);
  const now = Date.now();
  const isPaid = hasManagedIntake(row.checkoutKind);
  const expires = Date.parse(row.expiresAt);
  const lease = new Date(now + (row.paymentState==='expired' ? 60*minute : minute));
  const original = {id:row.id,paymentState:row.paymentState};
  const claim = await store.updateMany({where:{...original,nextCheckAt:{$lte:new Date(now)}},data:{nextCheckAt:lease}});
  if (!claim.count) return;
  const where = { ...original, nextCheckAt: lease };
  const { transfers, overflow } = await mainnetTransfers(row.address,row.openedAt);
  const first = transfers[0];
  if (!first && !overflow) {
    if (row.paymentState==='awaiting' && expires + (isPaid ? settlementGrace : 0) <= now)
      await transition(app,row.id,'expired',{where,data:{paymentState:'expired',openOrderKey:null}});
    return;
  }
  const exact = !overflow && transfers.length === 1 && first.units === BigInt(row.totalCents)*10000n &&
    first.at <= expires && (!isPaid || row.paymentState === 'awaiting');
  const reason = overflow ? 'incomplete_history' : transfers.length !== 1 ? 'multiple_transfers' :
    first.at > expires || row.paymentState === 'expired' ? 'late_transfer' :
    first.units < BigInt(row.totalCents)*10000n ? 'underpayment' : 'overpayment';
  // Only the worker holding the invoice lease can make the billable call.
  const senderCheck = exact ? await businessSenderCheck(row,first.from) : undefined;
  const automatic = row.amlProvider === automaticBusinessProvider;
  const hold = senderCheck === 'flagged' || senderCheck === 'unavailable' ||
    (automatic && exact && senderCheck!=='not_listed');
  // A negative list match still requires the invoice's original signed or automated review.
  const queue = hold ? {amlStatus:'review',nextCheckAt:null} :
    exact && row.amlProvider === manualProvider ? {amlStatus:'pending',nextCheckAt:null} :
    exact ? amlQueue({amlStatus:isPaid ? 'required' : row.amlStatus},first.at) : {};
  const event = hold ? 'tatum_sender_hold' : exact ? ('amlStatus' in queue ? 'aml_queued' : 'accepted') : 'review';
  try {
    await transition(app,row.id,event,{where,data:{
      paymentState:exact && !hold?'received':'review',issuerState:'not_requested',
      paymentReviewReason:hold?'tatum_sender_'+senderCheck:exact?null:reason,
      txId:first?.id,transferIndex:first?.index,receivedUnits:first?.units.toString(),
      receivedAt:exact?new Date(first.at):null,sweepState:hold?'review':exact?'waiting':null,
      nextCheckAt:exact?new Date():null,...queue,
      ...(automatic && exact && !hold ? {amlDetails:{threshold:row.amlDetails?.threshold,tatumSender:senderCheck}} : {}),
      ...(isPaid && exact ? {paymentAuditAt:new Date(now+60*minute)} : {}),
    }},{overflow,...(senderCheck ? {tatumSender:senderCheck} : {}),
      transfers:transfers.map(t=>({id:t.id,index:t.index,units:String(t.units),at:t.at}))},
    isPaid && exact ? {reference:row.reference,kind:'deposit',id:first.id,index:first.index} : undefined);
  } catch (error) {
    if (!(error instanceof TransferAlreadyAllocated)) throw error;
    await transition(app,row.id,'receipt_conflict',{where,data:{
      paymentState:'review',paymentReviewReason:'receipt_conflict',nextCheckAt:null,
    }});
  }
}

export function purchaseState(row: {
  checkoutKind?: string; paymentState:string; issuerState:string; amlStatus?:string; amlProvider?:string;
  sweepState?:string; expiresAt:string; refundedAt?:string; issuerReviewReason?:string;
}) {
  if (row.refundedAt) return 'refunded';
  if (!hasManagedIntake(row.checkoutKind)) return row.paymentState === 'confirmed' ? 'payment_received' : row.paymentState;
  if (row.paymentState === 'confirmed' && row.checkoutKind === paidTopUp) {
    if (row.issuerState === 'funded') return 'topup_credited';
    return row.issuerState === 'issuer_review' ? 'topup_review' : 'topup_pending';
  }
  if (row.paymentState === 'confirmed')
    return row.issuerReviewReason === 'missing_payment_evidence' ? 'issuer_review' :
      row.issuerState === 'not_requested' ? 'issuer_pending' : row.issuerState;
  if (row.paymentState === 'received')
    return row.amlStatus === 'clear' && row.amlProvider !== automaticBusinessProvider ? 'treasury_pending' : 'aml_pending';
  if (row.paymentState === 'awaiting' && Date.parse(row.expiresAt) <= Date.now()) return 'checking';
  return row.paymentState;
}

export async function recentLiveDeposits(app: Core.Strapi, buyer: Buyer) {
  const rows = await app.db.query(deposits).findMany({where:{customerRef:buyer.subject},orderBy:{id:'desc'},limit:10,
    select:['reference','productSlug','productName','totalCents','paymentState','issuerState','checkoutKind','amlStatus','amlProvider','expiresAt','refundedAt','issuerReviewReason','openedAt','topupObservedCents']});
  return rows.map(({checkoutKind,amlStatus,amlProvider,expiresAt,refundedAt,issuerReviewReason,topupObservedCents,...row})=>({
    ...(checkoutKind === paidTopUp && row.issuerState === 'funded' ? { creditCents:topupObservedCents } : {}),
    ...row,purpose:checkoutKind === paidTopUp ? 'topup' : 'issue',state:purchaseState({...row,checkoutKind,amlStatus,amlProvider,expiresAt,refundedAt,issuerReviewReason}),
  }));
}

export async function liveInvoice(app: Core.Strapi, buyer: Buyer, reference: string) {
  const where = { reference,customerRef:buyer.subject };
  const row = await app.db.query(deposits).findOne({ where });
  if (!row) return null;
  let state = purchaseState(row);
  if (process.env.SURF_PROVIDER_MODE === 'sandbox' && !liveOnly(buyer) && !hasManagedIntake(row.checkoutKind) && acceptedReceipt(app,row)) {
    const activation = await app.db.query(activationUid).findOne({where:{reference,customerRef:buyer.subject}});
    state = activation ? 'simulated_active' : 'payment_received';
  }
  if (state === 'awaiting' && row.amlProvider === manualProvider) {
    const c = mandate();
    const held = row.customerEmail===buyer.email && await heldOrder(app,row) &&
      await heldCheckout(app,buyer,row.treasuryAddress);
    if ((!held && (!c || !validAdmission(c,row))) || row.customerEmail !== buyer.email || row.amlStatus !== 'required')
      state = 'review';
  }
  if (state === 'awaiting' && row.amlProvider===automaticBusinessProvider &&
      (!automaticBusinessReady() || row.customerEmail!==buyer.email || !await receiptLedgerReady(app.db.connection)))
    state='review';
  const showAddress = state === 'awaiting' && hasManagedIntake(row.checkoutKind);
  return {reference,mode:'tron_mainnet',state,totalCents:row.totalCents,productName:row.productName,productSlug:row.productSlug,
    ...(row.checkoutKind === paidTopUp ? { purpose:'topup', cardReference:row.topupCardReference, creditCents:row.topupCreditCents } : {}),
    quantity:1,network:'TRON',asset:'USDT',expiresAt:row.expiresAt,
    reviewReason:row.paymentReviewReason?.startsWith('tatum_sender_') ? 'payment_review' : row.paymentReviewReason,
    address:showAddress?row.address:null,qr:showAddress?invoiceQr(row.address):undefined};
}

export function registerLiveDeposits(app: Core.Strapi) {
  app.documents.use(async (ctx,next) => {
    if ([events,deposits,activationUid,transferClaims,'api::flex-pilot-card.flex-pilot-card'].some(uid=>ctx.uid===uid) &&
        !['findOne','findFirst','findMany','count'].includes(ctx.action))
      throw new errors.ValidationError('Live deposit records are maintained by the payment service.');
    return next();
  });
}

async function checkAdditionalPayments(app: Core.Strapi) {
  const store = app.db.query(deposits);
  const now = new Date();
  const rows = await store.findMany({where:{
    checkoutKind:{$in:[...managedIntake]},paymentState:{$in:['received','confirmed']},paymentAuditAt:{$lte:now},
  },orderBy:{paymentAuditAt:'asc'},limit:2});
  for (const row of rows) {
    try {
      const next = new Date(now.getTime() + 60*minute);
      const where = { id:row.id,paymentAuditAt:{$lte:now} };
      if (!(await store.updateMany({where,data:{paymentAuditAt:next}})).count) continue;
      const { transfers, overflow } = await mainnetTransfers(row.address,row.openedAt);
      const additional = transfers.filter(t=>t.id!==row.txId || t.index!==row.transferIndex);
      if (overflow || additional.length) {
        await transition(app,row.id,'additional_payment_review',{
          where:{id:row.id,paymentAuditAt:next},data:{additionalPaymentReview:true,paymentAuditAt:null},
        },{overflow,transfers:additional.map(t=>({id:t.id,index:t.index,units:String(t.units),at:t.at}))});
      } else if (now.getTime()-Date.parse(row.openedAt)>7*24*60*minute) {
        await store.updateMany({where:{id:row.id,paymentAuditAt:next},data:{paymentAuditAt:null}});
      }
    } catch {
      app.log.warn('Additional TRON transfer reconciliation deferred.');
    }
  }
}

export async function reconcileLiveDeposits(app: Core.Strapi) {
  if (!process.env.TATUM_API_KEY) return;
  const store = app.db.query(deposits);
  const nextCheckAt = {$lte:new Date()};
  const orderBy = [{nextCheckAt:'asc' as const},{id:'asc' as const}];
  const [unpaid,expired,received] = await Promise.all([
    store.findMany({where:{paymentState:{$in:['allocating','awaiting']},nextCheckAt},orderBy,limit:8}),
    store.findMany({where:{paymentState:'expired',nextCheckAt},orderBy,limit:2}),
    store.findMany({where:{paymentState:'received',nextCheckAt},orderBy,limit:8}),
  ]);
  for (const row of received) {
    if (hasManagedIntake(row.checkoutKind) ? row.amlStatus !== 'clear' : row.amlStatus != null && row.amlStatus !== 'clear') {
      await screenDeposit(app,row).catch(()=>app.log.warn('AML screening deferred.'));
    } else if (automaticBusiness() && row.amlProvider===manualProvider &&
        row.sweepState==='waiting_gas' && row.customerRef==='surf-account-6') {
      // The one reserved receipt keeps its signatures and must pass a new,
      // independent transaction screen before it can use direct settlement.
      if (automaticBusinessReady() && await receiptLedgerReady(app.db.connection))
        await queueSignedBusinessCheck(app,row).catch(()=>app.log.warn('Business receipt recheck deferred.'));
    } else {
      await reconcileTreasury(app,row).catch(()=>app.log.warn('Mainnet collection deferred.'));
    }
  }
  for (const row of [...unpaid,...expired])
    await checkLiveDeposit(app,row).catch(()=>app.log.warn('Mainnet payment verification deferred.'));
  await reconcileLiveCardTopUps(app).catch(()=>app.log.warn('Card top-up reconciliation deferred.'));
  await reconcilePaidCards(app).catch(()=>app.log.warn('Paid card issuance reconciliation deferred.'));
  if (automaticBusiness()) {
    const settled=await store.findMany({where:{paymentState:'confirmed',sweepState:'custody',
      amlProvider:automaticBusinessProvider,issuerState:{$in:['issued','issuer_failed']},nextCheckAt},orderBy,limit:2});
    for (const row of settled)
      await reconcileDeferredTreasury(app,row).catch(()=>app.log.warn('Treasury receipt reconciliation deferred.'));
  }
  await checkAdditionalPayments(app).catch(()=>app.log.warn('Additional TRON transfer queue unavailable.'));
  await relayLiveNotices(app).catch(()=>app.log.warn('Card payment email relay deferred.'));
}
