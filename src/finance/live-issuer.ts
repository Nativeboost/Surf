import { adapterFor, cardRoute } from './issuers/registry';
import { sendCardDetailCode } from '../customer/card-detail-mail';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import { issueCode, redeemCardCode } from '../customer/email-code';
import { inspectExistingFlexCard, izipayPaidFlex } from './issuers/izipay';
import { paidCheckout } from './paid-card-policy';

const deposits = 'api::live-deposit.live-deposit';
const orderId = /^live-[0-9a-f]{32}$/;
const previousFlexCard = /^surf-flex-pilot-[a-f0-9]{32}$/;
const previousFlexUid = 'api::flex-pilot-card.flex-pilot-card';

export async function issuedCards(app: Core.Strapi, buyer: Buyer) {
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
        'issuerLast4',
        'issuerNetwork',
        'issuerStatus',
      ],
      orderBy: { id: 'desc' },
    }), app.db.query(previousFlexUid).findMany({
      where: { ownerSubject: buyer.subject, state: 'issued' },
      select: ['reference', 'last4', 'frozen'],
    })]);
  return [...cards.map((c) => ({
    reference: c.reference,
    productName: c.productName,
    last4: c.issuerLast4,
    network: c.issuerNetwork,
    status: c.issuerStatus,
  })), ...previous.map((c) => ({
    reference: c.reference, productName: 'Flex+', last4: c.last4,
    network: 'mastercard', status: c.frozen ? 'frozen' : 'active',
  }))];
}

export async function cardRequisites(
  app: Core.Strapi,
  buyer: Buyer,
  action: string,
  input: Record<string, unknown>,
) {
  if (typeof input.reference !== 'string') return null;
  const previous = previousFlexCard.test(input.reference);
  if (!previous && !orderId.test(input.reference)) return null;
  const store = app.db.query(previous ? previousFlexUid : deposits);
  const where = previous ? {
    reference: input.reference, ownerSubject: buyer.subject, state: 'issued',
  } : {
    reference: input.reference,
    customerRef: buyer.subject,
    paymentState: 'confirmed',
    issuerState: 'issued',
  };
  const stored = await store.findOne({ where });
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
  const purpose = JSON.stringify([
    'card-details',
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
        sendCardDetailCode(to, code, expiresAt, row.issuerLast4),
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
    row.checkoutKind === paidCheckout ? izipayPaidFlex().inspect : adapterFor(provider, 'live', 'customer').inspect;
  const card = await inspect({
    id,
    reference: row.reference,
    bin: row.issuerBin,
    last4: row.issuerLast4,
    network: row.issuerNetwork,
  });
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
  return card.reveal();
}
