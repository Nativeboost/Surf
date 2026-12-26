import { sendFundingReceipt } from './funding-mail';
import type { Core } from '@strapi/strapi';
import { createHash } from 'node:crypto';
import { errors } from '@strapi/utils';
import { quoteTopUp, tariffs } from '../finance/top-up';
import { listTopUpTariffs } from '../finance/top-up-settings';
import type { Buyer } from './invoice';

const sales = 'api::card-sale.card-sale';
const topups = 'api::card-top-up.card-top-up';
const invalid = () => new errors.ValidationError('Invalid card funding request');
const receiptFields = ['reference', 'saleReference', 'cardNumber', 'grossCents', 'creditedCents',
  'retailBps', 'createdAt'];

const historyFields = ['reference','saleReference','cardNumber','creditedCents','createdAt'];

export async function fundingHistory(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  const { before, saleReference, cardNumber } = input;
  if (before !== undefined && (typeof before !== 'number' || !Number.isSafeInteger(before) || before < 1)) throw invalid();
  const byCard = saleReference !== undefined || cardNumber !== undefined;
  if (byCard && (typeof saleReference !== 'string' || !/^[0-9a-f-]{36}$/.test(saleReference) ||
      typeof cardNumber !== 'number' || !Number.isSafeInteger(cardNumber) || cardNumber < 1)) throw invalid();
  const rows = await app.db.query(topups).findMany({
    where: { accountSubject: buyer.subject, ...(before ? {id: {$lt: before}} : {}),
      ...(byCard ? { saleReference, cardNumber } : {}) },
    orderBy: { id: 'desc' }, select: ['id', ...historyFields], limit: 21,
  });
  const items = rows.slice(0,20);
  return { items: items.map(({id,...receipt}) => receipt), nextBefore: rows.length > 20 ? items[19].id : null };
}

export async function portfolio(app: Core.Strapi, buyer: Buyer, summary = false, isolated = false) {
  const owner = { accountSubject: buyer.subject };
  const [orders, funding, rates, catalog] = await Promise.all([
    isolated ? [] : app.db.query(sales).findMany({ where: { ...owner, paidAt: { $notNull: true } }, orderBy: { id: 'desc' },
      select: ['reference','productName','quantity','totalCents','paidAt','frozenCardNumbers','cardNicknames'], populate: { product: { select: ['slug'] } } }),
    isolated ? [] : summary
      ? app.db.connection.from(app.db.connection(app.db.metadata.get(topups).tableName)
          .where('account_subject', buyer.subject)
          .select('id', 'reference', {saleReference: 'sale_reference', cardNumber: 'card_number'})
          .select(app.db.connection.raw('SUM(credited_cents) OVER (PARTITION BY sale_reference, card_number) AS ??', ['creditedCents']))
          .rowNumber('position', function () { this.partitionBy(['sale_reference','card_number']).orderBy('id','desc'); })
          .as('balances')).where('position',1).orderBy('id','desc')
      : app.db.query(topups).findMany({ where: owner, orderBy: { id: 'desc' }, select: receiptFields }),
    listTopUpTariffs(app, false),
    app.db.query('api::card-product.card-product').findMany({where:{slug:{$in:['virtual-card','apple-google-pay']},availability:'available'},select:['slug','name','priceUsd']}),
  ]);
  const balances = new Map<string,number>();
  for (const row of funding) {
    const key = row.saleReference + '/' + row.cardNumber;
    balances.set(key, (balances.get(key) ?? 0) + Number(row.creditedCents));
  }
  const retailBpsFor = (slug?: string) =>
    rates.find(r => tariffs[r.purpose as keyof typeof tariffs].slug === slug)?.retailBps ?? null;
  const cards = orders.flatMap(order => {
    const retailBps = retailBpsFor(order.product?.slug);
    return Array.from({length: order.quantity}, (_, i) => ({
      saleReference: order.reference, cardNumber: i + 1, productName: order.productName,
      nickname: order.cardNicknames?.[i + 1] || '',
      status: (order.frozenCardNumbers ?? []).includes(i + 1) ? 'frozen' : 'active',
      slug: order.product?.slug, activeSince: order.paidAt,
      balanceCents: balances.get(order.reference + '/' + (i + 1)) ?? 0,
      retailBps,
    }));
  });
  const snapshot = { cards, catalog: catalog.map(product => ({ ...product, retailBps: retailBpsFor(product.slug) })),
    lastFundingReference: funding[0]?.reference ?? null,
    balanceCents: cards.reduce((sum,c) => sum+c.balanceCents,0) };
  if (summary) return snapshot;
  const fundingHistory = funding.map(({reference,saleReference,cardNumber,creditedCents,createdAt}) =>
    ({reference,saleReference,cardNumber,creditedCents,createdAt}));
  return { ...snapshot, fundingHistory,
    issuanceRevenueCents: orders.reduce((sum,o) => sum+o.totalCents,0) };
}

export async function renameCard(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  const { saleReference, cardNumber, nickname } = input;
  if (typeof saleReference !== 'string' || !/^[0-9a-f-]{36}$/.test(saleReference) ||
      typeof cardNumber !== 'number' || !Number.isSafeInteger(cardNumber) || cardNumber < 1 ||
      typeof nickname !== 'string' || nickname.length > 40 || /[\u0000-\u001f\u007f]/.test(nickname))
    throw new errors.ValidationError('Invalid card name');
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082346, hashtext(?))', [saleReference]);
    const store = app.db.query(sales);
    const sale = await store.findOne({ where: { reference: saleReference, accountSubject: buyer.subject, paidAt: { $notNull: true } } });
    if (!sale || cardNumber > sale.quantity) return null;
    const names = { ...sale.cardNicknames };
    if (nickname.trim()) names[cardNumber] = nickname.trim();
    else delete names[cardNumber];
    await store.update({ where: { id: sale.id }, data: { cardNicknames: names } });
    return { nickname: nickname.trim() };
  });
}

export async function setSandboxCardStatus(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  const { saleReference, cardNumber, status } = input;
  if (typeof saleReference !== 'string' || !/^[0-9a-f-]{36}$/.test(saleReference) ||
      typeof cardNumber !== 'number' || !Number.isSafeInteger(cardNumber) || cardNumber < 1 ||
      (status !== 'frozen' && status !== 'active')) throw invalid();
  return app.db.transaction(async ({ trx }) => {
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082346, hashtext(?))', [saleReference]);
    const store = app.db.query(sales);
    const sale = await store.findOne({ where: { reference: saleReference, accountSubject: buyer.subject, paidAt: { $notNull: true } } });
    if (!sale || cardNumber > sale.quantity) return null;
    const frozen = new Set<number>(sale.frozenCardNumbers ?? []);
    if (status === 'frozen') frozen.add(cardNumber);
    else frozen.delete(cardNumber);
    await store.update({ where: { id: sale.id }, data: { frozenCardNumbers: Array.from(frozen) } });
    return { status };
  });
}

const fundingReference = (buyer: Buyer, nonce: string) =>
  'TU-' + createHash('sha256').update(buyer.subject+'|'+nonce).digest('hex');

export async function fundingStatus(app: Core.Strapi, buyer: Buyer, nonce: unknown) {
  if (typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce)) throw invalid();
  const receipt = await app.db.query(topups).findOne({
    where: { accountSubject: buyer.subject, reference: fundingReference(buyer,nonce) }, select: ['reference'],
  });
  return { receipt: receipt ?? null };
}

export async function simulateFunding(app: Core.Strapi, buyer: Buyer, input: Record<string, unknown>) {
  const { saleReference, cardNumber, grossCents, nonce, retailBps } = input;
  if (typeof saleReference !== 'string' || !/^[0-9a-f-]{36}$/.test(saleReference) ||
      typeof nonce !== 'string' || !/^[a-f0-9]{32}$/.test(nonce) ||
      typeof cardNumber !== 'number' || !Number.isInteger(cardNumber) || cardNumber < 1 ||
      typeof grossCents !== 'number' || !Number.isInteger(grossCents) || grossCents < 1 || grossCents > 2147483647) throw invalid();
  const reference = fundingReference(buyer,nonce);
  const result = await app.db.transaction(async ({trx}) => {
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082345, hashtext(?))',[reference]);
    if (app.db.dialect.client === 'postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082346, hashtext(?))', [saleReference]);
    const sale = await app.db.query(sales).findOne({where:{reference:saleReference,accountSubject:buyer.subject,paidAt:{$notNull:true}},
      populate:{product:{select:['slug']}}});
    if (!sale || cardNumber > sale.quantity) return null;
    const ledger = app.db.query(topups);
    const prior = await ledger.findOne({where:{reference},select:receiptFields});
    if (prior) {
      if (prior.grossCents !== grossCents || prior.saleReference !== saleReference || prior.cardNumber !== cardNumber || prior.retailBps !== retailBps) throw invalid();
      return { receipt: prior, plan: null };
    }
    if ((sale.frozenCardNumbers ?? []).includes(cardNumber)) throw invalid();
    const rates = await listTopUpTariffs(app,false);
    const rate = rates.find(r => tariffs[r.purpose as keyof typeof tariffs].slug === sale.product?.slug);
    if (!rate || rate.retailBps !== retailBps) throw invalid();
    const split = quoteTopUp(BigInt(grossCents),rate.retailBps,rate.costBps);
    if (split.card <= 0n) throw invalid();
    const data = {reference,saleReference,cardNumber,grossCents,accountSubject:buyer.subject,productName:sale.productName,
      retailBps:rate.retailBps,providerBps:rate.costBps,creditedCents:Number(split.card),surfRevenueCents:Number(split.margin),
      issuerCents:Number(split.issuer),providerFeeCents:Number(split.cost)};
    const receipt = await ledger.create({data,select:receiptFields});
    return { receipt, plan: rate.purpose === 'virtual_top_up_v1' ? 'Flex+' as const : 'Business' as const };

  });
  // Only a committed first submission sends mail. Replays reuse the receipt.
  if (result?.plan) await sendFundingReceipt(app, buyer.email, result.receipt, result.plan);
  return result?.receipt ?? null;
}
