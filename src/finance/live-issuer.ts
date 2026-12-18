import { adapterFor, cardRoute } from './issuers/registry';
import { sendCardDetailCode } from '../customer/card-detail-mail';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import type { Buyer } from '../customer/invoice';
import { issueCode, redeemCardCode } from '../customer/email-code';

const deposits = 'api::live-deposit.live-deposit';
const orderId = /^live-[0-9a-f]{32}$/;

export async function issuedCards(app: Core.Strapi, buyer: Buyer) {
  const cards = await app.db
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
    });
  return cards.map((c) => ({
    reference: c.reference,
    productName: c.productName,
    last4: c.issuerLast4,
    network: c.issuerNetwork,
    status: c.issuerStatus,
  }));
}

export async function cardRequisites(
  app: Core.Strapi,
  buyer: Buyer,
  action: string,
  input: Record<string, unknown>,
) {
  if (typeof input.reference !== 'string' || !orderId.test(input.reference))
    return null;
  const store = app.db.query(deposits);
  const where = {
    reference: input.reference,
    customerRef: buyer.subject,
    paymentState: 'confirmed',
    issuerState: 'issued',
  };
  const row = await store.findOne({ where });
  if (
    !row ||
    !row.issuerCardId ||
    !/^\d{4}$/.test(row.issuerLast4) ||
    !['visa', 'mastercard'].includes(row.issuerNetwork)
  )
    return null;
  const { provider, id } = cardRoute(row);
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
  const card = await adapterFor(provider, 'live', 'customer').inspect({
    id,
    reference: row.reference,
    bin: row.issuerBin,
    last4: row.issuerLast4,
    network: row.issuerNetwork,
  });
  const result = await store.updateMany({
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
