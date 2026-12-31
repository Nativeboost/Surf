import { adapterFor, cardRoute } from './issuers/registry';
import { sendCardDetailCode } from '../customer/card-detail-mail';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import { issueCode, redeemCardCode } from '../customer/email-code';
import { paidKeyAllows } from './issuers/paid-key';
import { inspectExistingFlexCard, izipayPaidCard, prepareIzipayWallet, readIzipayCardBalance } from './issuers/izipay';
import { transition } from './payment-events';
import { businessProduct, businessWalletRequired, liveTopUpConfig, pilotProduct, paidCheckout } from './paid-card-policy';
import {manualTopupEnabled,manualTopupCard} from './manual-topup';
import { canOfferLiveTopUp } from './live-card-topup';
import { ledgerEnabled, syncIssuerCardBalance } from './customer-ledger';

const deposits = 'api::live-deposit.live-deposit';
const orderId = /^live-[0-9a-f]{32}$/;
const previousFlexCard = /^surf-flex-pilot-[a-f0-9]{32}$/;
const previousFlexUid = 'api::flex-pilot-card.flex-pilot-card';

export async function issuedCards(app: Core.Strapi, buyer: Buyer) {
  const funding = liveTopUpConfig(app);
  const walletRequiredForTopUp = businessWalletRequired(buyer);
  const [cards, previous] = await Promise.all([app.db
    .query(deposits)
    .findMany({
      where: {
        customerRef: buyer.subject,
        paymentState: 'confirmed',
        issuerState: 'issued',
      },
      select: [
        'reference',
        'productName',
        'productSlug',
        'issuerLast4',
        'issuerNetwork',
        'issuerStatus',
        'issuerProvider',
        'checkoutKind', 'walletPreparedAt', 'walletAcknowledgedAt', 'customerEmail',
      ],
      orderBy: { id: 'desc' },
    }), app.db.query(previousFlexUid).findMany({
      where: { ownerSubject: buyer.subject, state: 'issued' },
      select: ['reference', 'last4', 'frozen'],
    })]);
  return [...await Promise.all(cards.map(async (c) => {
    const product = pilotProduct(app, buyer, c.productSlug);
    return {
      slug: c.productSlug,
      reference: c.reference,
      productName: c.productName,
      last4: c.issuerLast4,
      network: c.issuerNetwork,
      status: c.issuerStatus,
      canReadBalance: ledgerEnabled(app) && c.issuerProvider === 'izipay',
      ...(product === businessProduct && c.productSlug === businessProduct && c.issuerStatus === 'active' &&
        c.checkoutKind === paidCheckout && c.issuerProvider === 'izipay' && c.customerEmail === buyer.email ? {
          canPrepareWallet: true, walletRequiredForTopUp, walletPrepared: Boolean(c.walletPreparedAt),
          walletAcknowledged: Boolean(c.walletAcknowledgedAt),
        } : {}),
      ...(funding && c.productSlug === product ? { maxTopUpCents: funding.maxCents } : {}),
      canTopUp: (product !== businessProduct || (c.customerEmail === buyer.email &&
          (!walletRequiredForTopUp || Boolean(c.walletPreparedAt && c.walletAcknowledgedAt)))) &&
        c.productSlug === product && c.checkoutKind === paidCheckout && c.issuerProvider === 'izipay' && c.issuerStatus === 'active' && canOfferLiveTopUp(app,buyer,c.productSlug) &&
        (product!==businessProduct || !manualTopupEnabled(buyer) || !!await manualTopupCard(app,buyer,c.reference)),
    };
  })), ...previous.map((c) => ({
    reference: c.reference, productName: 'Flex+', last4: c.last4,
    network: 'mastercard', status: c.frozen ? 'frozen' : 'active',
    canReadBalance: ledgerEnabled(app),
  }))];
}

async function ownedCard(app: Core.Strapi, buyer: Buyer, reference: unknown) {
  if (typeof reference !== 'string') return null;
  const previous = previousFlexCard.test(reference);
  if (!previous && !orderId.test(reference)) return null;
  const store = app.db.query(previous ? previousFlexUid : deposits);
  const where = previous ? {
    reference: reference, ownerSubject: buyer.subject, state: 'issued',
  } : {
    reference: reference,
    customerRef: buyer.subject,
    paymentState: 'confirmed',
    issuerState: 'issued',
  };
  const stored = await store.findOne({ where });
  if (!previous && stored?.checkoutKind === paidCheckout &&
      !paidKeyAllows(stored.productSlug, stored.customerRef, stored.customerEmail)) return null;
  const row = previous && stored
    ? { ...stored, issuerCardId: stored.cardId, issuerLast4: stored.last4, issuerNetwork: 'mastercard' }
    : stored;
  if (
    !row ||
    !row.issuerCardId ||
    !/^\d{4}$/.test(row.issuerLast4) ||
    !['visa', 'mastercard'].includes(row.issuerNetwork)
  )
    return null;
  const { provider, id } = previous ? { provider: 'izipay' as const, id: row.issuerCardId } : cardRoute(row);
  return { row, store, where, provider, previous, binding: {
    id, reference: row.reference, bin: row.issuerBin, last4: row.issuerLast4, network: row.issuerNetwork,
  } };
}


export async function cardBalance(app: Core.Strapi, buyer: Buyer, reference: unknown, force = false) {
  if (!ledgerEnabled(app)) return null;
  const card = await ownedCard(app, buyer, reference);
  if (!card || card.provider !== 'izipay') return null;
  const { binding, previous, row } = card;
  const purpose = previous ? 'previous-pilot' : row.checkoutKind === paidCheckout ? 'paid-flex' : 'legacy';
  return syncIssuerCardBalance(app, buyer.subject, binding.reference, binding.id,
    () => readIzipayCardBalance(binding, purpose),force);
}

// IZIPAY can match only one wallet request at a time per merchant. Reserve before
// network I/O and retain the hold on timeout. Never record the code or card data.
async function reserveWalletWindow(app: Core.Strapi) {
  if (app.db.dialect.client !== 'postgres') return false;
  return app.db.transaction(async ({trx}) => {
    await trx.raw('SELECT pg_advisory_xact_lock(1735082348, 46)');
    const lock = app.store({ type: 'core', name: 'surf-izipay-wallet' });
    const key = 'next-request-at';
    const until = await lock.get({key});
    const now = Date.now();
    if (until != null && (!Number.isSafeInteger(until) || Number(until) > now)) return false;
    await lock.set({key, value: now + 610_000});
    return true;
  });
}

// This records the owner's statement, not an Apple or issuer verification.
export async function acknowledgeWallet(app: Core.Strapi, buyer: Buyer, reference: unknown) {
  if (pilotProduct(app, buyer) !== businessProduct || typeof reference !== 'string' || !orderId.test(reference)) return null;
  const where = {
    reference, customerRef: buyer.subject, customerEmail: buyer.email, checkoutKind: paidCheckout,
    productSlug: businessProduct, paymentState: 'confirmed', issuerProvider: 'izipay',
    issuerState: 'issued', issuerStatus: 'active', issuerNetwork: 'mastercard',
    walletPreparedAt: { $notNull: true },
  };
  const store = app.db.query(deposits);
  const row = await store.findOne({ where, select: ['id', 'walletAcknowledgedAt'] });
  if (!row) return null;
  if (!row.walletAcknowledgedAt) {
    const saved = await transition(app, row.id, 'wallet_owner_acknowledged', {
      where: { ...where, id: row.id, walletAcknowledgedAt: { $null: true } },
      data: { walletAcknowledgedAt: new Date() },
    });
    if (!saved.count && !await store.findOne({where: {...where, walletAcknowledgedAt: {$notNull:true}}})) return null;
  }
  return { acknowledged: true };
}

export async function cardRequisites(
  app: Core.Strapi, buyer: Buyer, action: string, input: Record<string, unknown>,
) {
  const owned = await ownedCard(app, buyer, input.reference);
  if (!owned) return null;
  const { row, store, where, provider, previous, binding } = owned;
  const wallet = input.prepareWallet === true;
  if (wallet && (previous || provider !== 'izipay' || row.checkoutKind !== paidCheckout ||
      row.productSlug !== businessProduct || row.issuerNetwork !== 'mastercard' ||
      row.issuerStatus !== 'active' || row.customerEmail !== buyer.email ||
      pilotProduct(app, buyer) !== businessProduct)) return null;
  const purpose = JSON.stringify([
    wallet ? 'business-wallet-setup' : 'card-details',
    buyer.subject,
    row.reference,
    row.issuerCardId,
  ]);
  if (action === 'card-code') {
    const challenge = await issueCode(
      app,
      buyer.email,
      buyer.subject,
      (to, code, expiresAt) =>
        sendCardDetailCode(to, code, expiresAt, row.issuerLast4, wallet),
      purpose,
    );
    if (!challenge) throw new errors.ValidationError('Try again later.');
    return { challenge: challenge.challenge, expiresAt: challenge.expiresAt };
  }
  if (
    typeof input.challenge !== 'string' ||
    !/^[a-f0-9]{48}$/.test(input.challenge) ||
    typeof input.code !== 'string' ||
    !/^\d{6}$/.test(input.code) ||
    (await redeemCardCode(
      app,
      buyer.email,
      input.challenge,
      input.code,
      purpose,
    )) !== 'verified'
  )
    throw new errors.ValidationError('Invalid or expired code.');
  const inspect = previous ? inspectExistingFlexCard :
    row.checkoutKind === paidCheckout ? izipayPaidCard().inspect : adapterFor(provider, 'live', 'customer').inspect;
  const card = wallet
    ? await izipayPaidCard(businessProduct).inspect(binding, buyer.email)
    : await inspect(binding);
  const result = await store.updateMany(previous ? {
    where: { ...where, cardId: row.issuerCardId, last4: row.issuerLast4 },
    data: { frozen: card.status === 'frozen' },
  } : {
    where: {
      ...where,
      issuerCardId: row.issuerCardId,
      issuerLast4: row.issuerLast4,
      issuerProvider: row.issuerProvider ?? { $null: true },
    },
    data: { issuerStatus: card.status },
  });
  if (result.count !== 1 || card.status !== 'active') return null;
  const details = await card.reveal();
  if (!wallet) return details;
  if (!details.pan.startsWith('5240') || !await reserveWalletWindow(app))
    throw new errors.ValidationError('Wallet setup unavailable.');
  const started = Date.now();
  await prepareIzipayWallet(binding.id);
  if (!row.walletPreparedAt) {
    const saved = await transition(app, row.id, 'wallet_prepared', {
      where: { ...where, id: row.id, issuerCardId: row.issuerCardId, issuerStatus: 'active', walletPreparedAt: { $null: true } },
      data: { walletPreparedAt: new Date() },
    });
    if (!saved.count) throw new errors.ValidationError('Wallet setup unavailable.');
  }
  return { ...details, walletUntil: started + 600_000 };
}
