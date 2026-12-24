import { randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { sendCardDetailCode } from '../customer/card-detail-mail';
import { issueCode, redeemCardCode } from '../customer/email-code';
import type { Buyer } from '../customer/invoice';
import { izipayFlexPilot } from './issuers/izipay';
import { pilotPrice } from './pilot';

const uid = 'api::flex-pilot-card.flex-pilot-card';
const productSlug = 'virtual-card';
const slot = 'first-live-flex-card';
const issuerFeeCents = 300;
const referencePattern = /^surf-flex-pilot-[a-f0-9]{32}$/;

function pilotAccount(buyer: Buyer) {
  const email = process.env.SURF_FLEX_PILOT_EMAIL;
  return Boolean(email && buyer.email === email && izipayFlexPilot().configured());
}

async function offerOpen(app: Core.Strapi, buyer: Buyer) {
  if (process.env.SURF_FLEX_PILOT_OPEN !== 'true') return false;
  const product = await app.db.query('api::card-product.card-product').findOne({
    where: { slug: productSlug, availability: 'available' },
    select: ['pilotCustomerEmail', 'pilotPriceUsd'],
  });
  return Boolean(product && pilotPrice(product, buyer.email) !== null);
}

type PilotRow = {
  id: number;
  reference: string;
  ownerSubject: string;
  state: 'pending' | 'issued' | 'failed' | 'review';
  cardId?: string;
  last4?: string;
  frozen?: boolean;
};

function view(row: PilotRow) {
  return {
    state: row.state,
    card: row.state === 'issued' ? {
      reference: row.reference,
      slug: productSlug,
      productName: 'Flex+',
      network: 'mastercard',
      status: row.frozen ? 'frozen' : 'active',
      last4: row.last4,
    } : null,
  };
}

export async function flexPilotPortfolio(app: Core.Strapi, buyer: Buyer) {
  if (!pilotAccount(buyer)) return null;
  const row: PilotRow | null = await app.db.query(uid).findOne({ where: { slot } });
  if (row) return row.ownerSubject === buyer.subject ? view(row) : null;
  return await offerOpen(app, buyer) ? { state: 'available', card: null } : null;
}

export async function issueFlexPilot(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  if (!pilotAccount(buyer) || input.confirm !== true || input.product !== productSlug ||
      input.quantity !== 1 || input.customerCents !== 0) return null;
  const store = app.db.query(uid);
  const existing: PilotRow | null = await store.findOne({ where: { slot } });
  if (existing) return existing.ownerSubject === buyer.subject ? view(existing) : null;
  if (!await offerOpen(app, buyer)) return null;
  const issuer = izipayFlexPilot();
  if (!await issuer.canIssue(issuerFeeCents))
    throw new errors.ValidationError('The issuer price, limit or balance changed.');

  // Commit one durable reservation before contacting the issuer. A timeout,
  // refresh, restart or second tab can only reconcile this reference.
  const claim = await app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082348, 1)');
    const saved: PilotRow | null = await store.findOne({ where: { slot } });
    if (saved) return { row: saved, submit: false };
    const row: PilotRow = await store.create({ data: {
      slot,
      reference: 'surf-flex-pilot-' + randomUUID().replaceAll('-', ''),
      ownerSubject: buyer.subject,
      state: 'pending',
    } });
    return { row, submit: true };
  });
  if (claim.row.ownerSubject !== buyer.subject) return null;
  if (!claim.submit) return view(claim.row);
  try {
    const reply = await issuer.issue(buyer.email, claim.row.reference);
    await store.updateMany({
      where: { id: claim.row.id, state: 'pending' },
      data: {
        cardId: reply.id,
        issuerFeeCents: reply.feeCents,
        ...(reply.feeCents !== issuerFeeCents ? { state: 'review' } : {}),
      },
    });
  } catch {
    app.log.warn('Flex+ pilot issuance requires reconciliation by its saved reference.');
  }
  const row: PilotRow = await store.findOne({ where: { id: claim.row.id } });
  return view(row);
}

export async function refreshFlexPilot(app: Core.Strapi, buyer: Buyer) {
  if (!pilotAccount(buyer)) return null;
  const store = app.db.query(uid);
  const row: PilotRow | null = await store.findOne({ where: { slot, ownerSubject: buyer.subject } });
  if (!row) return null;
  if (row.state !== 'pending') return view(row);
  const result = await izipayFlexPilot().find(row.reference, buyer.email, row.cardId);
  if (!result) return view(row);
  // A concurrent refresh cannot overwrite the result of a fresher request.
  await store.updateMany({
    where: { id: row.id, state: 'pending' },
    data: {
      state: result.state === 'issued' && result.feeCents !== issuerFeeCents ? 'review' : result.state,
      cardId: result.id,
      ...(result.state === 'issued' ? {
        last4: result.last4, frozen: result.frozen, issuerFeeCents: result.feeCents,
      } : {}),
    },
  });
  const updated: PilotRow = await store.findOne({ where: { id: row.id } });
  return view(updated);
}

export function isFlexPilotReference(reference: unknown): reference is string {
  return typeof reference === 'string' && referencePattern.test(reference);
}

export async function flexPilotDetails(
  app: Core.Strapi, buyer: Buyer, action: string, input: Record<string, unknown>,
) {
  if (!pilotAccount(buyer) || !isFlexPilotReference(input.reference)) return null;
  const row: PilotRow | null = await app.db.query(uid).findOne({
    where: { slot, reference: input.reference, ownerSubject: buyer.subject, state: 'issued' },
  });
  if (!row?.cardId || !row.last4 || row.frozen) return null;
  const purpose = JSON.stringify(['flex-pilot-details', buyer.subject, row.reference, row.cardId]);
  if (action === 'card-code') {
    const challenge = await issueCode(app, buyer.email, buyer.subject, (to, code, expiresAt) =>
      sendCardDetailCode(to, code, expiresAt, row.last4!), purpose);
    if (!challenge) throw new errors.ValidationError('Try again later.');
    return { challenge: challenge.challenge, expiresAt: challenge.expiresAt };
  }
  if (typeof input.challenge !== 'string' || !/^[a-f0-9]{48}$/.test(input.challenge) ||
      typeof input.code !== 'string' || !/^\d{6}$/.test(input.code) ||
      await redeemCardCode(app, buyer.email, input.challenge, input.code, purpose) !== 'verified')
    throw new errors.ValidationError('Invalid or expired code.');

  const card = await izipayFlexPilot().inspect({
    id: row.cardId, reference: row.reference, last4: row.last4, network: 'mastercard',
  });
  return card.status === 'active' ? card.reveal() : null;
}
