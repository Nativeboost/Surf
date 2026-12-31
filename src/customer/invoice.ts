import { customerReview, requestBusinessReview } from '../finance/manual-aml';
import { testCardDetails, testCards } from '../finance/manual-activation';
import { acknowledgeWallet, cardBalance, cardRequisites, issuedCards } from '../finance/live-issuer';
import { businessPilotPrice, createLiveDeposit, liveInvoice, paidFlexPrice, recentLiveDeposits } from '../finance/live-deposit';
import type { Core } from '@strapi/strapi';
import { createHmac } from 'node:crypto';
import { errors } from '@strapi/utils';
import { customerInvoice, checkoutLink } from '../finance/customer-invoice';
import { fundingStatus, fundingHistory, portfolio, renameCard, setSandboxCardStatus, simulateFunding } from './cards';
import { openTestSale, settleTestSale } from '../finance/sales';
import { quoteLiveTopUp } from '../finance/live-card-topup';
import { canShowBusinessPrice, dualInvitation, flexProduct, liveOnly, paidTopUp, pilotIssueCents } from '../finance/paid-card-policy';
import { customerOrderFunds } from '../finance/customer-ledger';

export interface Buyer {
  subject: string;
  email: string;
}
const uid = 'api::card-sale.card-sale';
const products = ['virtual-card', 'apple-google-pay'];

export async function accountInvoices(
  app: Core.Strapi,
  buyer: Buyer,
  action: string,
  input: Record<string, unknown>,
) {
  const isolated = liveOnly(buyer);
  // Production and missing configuration both fail closed. A sandbox order
  // must never be the fallback for an unavailable live product.
  const sandbox = !isolated && process.env.SURF_PROVIDER_MODE === 'sandbox';
  if (!sandbox) {
    // Historical sandbox sales, activation grants and top-ups remain auditable.
    if (action === 'portfolio' && input.view === 'history') return { items: [], nextBefore: null };
    if (action === 'portfolio' && input.view === 'fund-status') return { receipt: null };
    if (action === 'list') return { sales: [], catalog: [], customerId: buyer.subject, cardholderEmail: buyer.email };
    if (action === 'view' && !/^live-[0-9a-f]{32}$/.test(String(input.reference))) return null;
    if (['simulate','create','nile','test-card-details','card-name','card-status','fund'].includes(action)) return null;
  }
  const automaticBusiness = process.env.SURF_BUSINESS_AUTOMATIC === 'true';
  if (action === 'business-review') return automaticBusiness ? null : requestBusinessReview(app,buyer,input);
  if (action === 'live-fund-quote') {
    const { customerCents, creditCents, feeCents, cardReference } = await quoteLiveTopUp(app,buyer,input);
    return { customerCents, creditCents, feeCents, cardReference };
  }
  if (action === 'live-fund') return createLiveDeposit(app,buyer,input,paidTopUp);
  if (action === 'wallet-acknowledge') return acknowledgeWallet(app, buyer, input.reference);
  if (action === 'card-balance') return cardBalance(app,buyer,input.reference,input.refresh === true);
  if (action === 'test-card-details') return testCardDetails(app,buyer,input.reference);
  if (action === 'card-code' || action === 'card-details') return cardRequisites(app,buyer,action,input);
  if (action === 'portfolio' && input.view === 'claim-dashboard-tour') {
    const store = app.store({type:'core', name:'surf-dashboard'});
    const key = 'guided-tour-v1-' + buyer.subject;
    return app.db.transaction(async ({trx}) => {
      if (app.db.dialect.client === 'postgres')
        await trx.raw('SELECT pg_advisory_xact_lock(1735082347, hashtext(?))', [key]);
      if (await store.get({key})) return { show: false };
      await store.set({key, value:true});
      return { show:true };
    });
  }
  if (action === 'portfolio' && input.view === 'fund-status') return fundingStatus(app, buyer, input.nonce);
  if (action === 'portfolio' && input.view === 'history') return fundingHistory(app, buyer, input);
  if (action === 'portfolio') {
    const data = await portfolio(app, buyer, input.view === 'summary', !sandbox);
    const [historical,simulated,livePurchases,paidPriceUsd,orderFunds,businessPrice] = await Promise.all([
      issuedCards(app,buyer), sandbox ? testCards(app,buyer) : [], recentLiveDeposits(app,buyer), paidFlexPrice(app,buyer), customerOrderFunds(app,buyer.subject),
      isolated ? businessPilotPrice(app,buyer) : null,
    ]);
    const invitation = !automaticBusiness && canShowBusinessPrice(buyer) && historical.length === 0 && !businessPrice
      ? { priceUsd: pilotIssueCents / 100, accountRef: buyer.subject } : null;
    const review = invitation && data.catalog.some(p => p.slug === 'apple-google-pay')
      ? await customerReview(app,buyer) : null;
    const flexList = dualInvitation(buyer) && !historical.length && paidPriceUsd == null
      ? Number(data.catalog.find(p => p.slug === flexProduct)?.priceUsd) : null;
    return {...data,orderFunds,liveCards:[...simulated,...historical],livePurchases,paidFlexPriceUsd:paidPriceUsd,sandboxFlexCheckout:sandbox,
      ...(isolated ? {liveOnly:true,paidBusinessPriceUsd:businessPrice, businessInvitation:invitation,
        ...(review ? {businessReview:review} : {}),
        pendingFlexPriceUsd: flexList && Number.isFinite(flexList) && flexList > 0 ? flexList : null} : {})};
  }
  if (action === 'live-tron') return createLiveDeposit(app,buyer,input);
  if (action === 'view' && typeof input.reference === 'string' && /^live-[0-9a-f]{32}$/.test(input.reference))
    return liveInvoice(app,buyer,input.reference);
  if (action === 'card-name') return renameCard(app, buyer, input);
  if (action === 'card-status') return setSandboxCardStatus(app, buyer, input);
  if (action === 'fund') return simulateFunding(app, buyer, input);
  const store = app.db.query(uid);
  if (action === 'list') {
    const [sales, catalog] = await Promise.all([
      store.findMany({
        where: { accountSubject: buyer.subject },
        orderBy: { id: 'desc' },
        limit: 50,
        select: [
          'reference',
          'productName',
          'quantity',
          'totalCents',
          'paidAt',
          'expiresAt',
          'checkoutMode',
        ],
      }),
      app.db
        .query('api::card-product.card-product')
        .findMany({
          where: { slug: { $in: products }, availability: 'available' },
          select: ['slug', 'name', 'priceUsd'],
          orderBy: { sortOrder: 'asc' },
        }),
    ]);
    return { sales, catalog, customerId: buyer.subject, cardholderEmail: buyer.email };
  }
  let reference = input.reference;
  if (action === 'create' || action === 'nile') {
    if (
      typeof input.nonce !== 'string' ||
      !/^[a-f0-9]{32}$/.test(input.nonce) ||
      !products.includes(String(input.slug))
    )
      throw new errors.ValidationError('Invalid order');
    const bytes = createHmac(
      'sha256',
      app.config.get<string[]>('server.app.keys')[0],
    )
      .update(
        JSON.stringify(['account-invoice-v1', buyer.subject, input.nonce]),
      )
      .digest();
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const h = bytes.toString('hex');
    reference = [
      h.slice(0, 8),
      h.slice(8, 12),
      h.slice(12, 16),
      h.slice(16, 20),
      h.slice(20, 32),
    ].join('-');
    await openTestSale(
      app,
      {
        reference,
        slug: input.slug,
        quantity: input.quantity,
        network: 'TRON',
        customerRef: buyer.subject,
        cardholderEmail: buyer.email,
      },
      action === 'nile' ? 'tron_nile' : 'simulation',
      true,
      true,
      buyer.subject,
    );
  }
  if (typeof reference !== 'string' || !/^[a-f0-9-]{36}$/.test(reference))
    throw new errors.ValidationError('Invalid reference');
  const sale = await store.findOne({
    where: { reference, accountSubject: buyer.subject },
  });
  if (!sale) return null;
  if (action === 'simulate') {
    if (sale.checkoutMode !== 'simulation')
      throw new errors.ValidationError(
        'This invoice requires a confirmed Nile transfer.',
      );
    await settleTestSale(app, reference, {
      network: sale.network,
      asset: 'USDT',
      totalCents: sale.totalCents,
      testDestination: sale.testDestination,
    });
  }
  const ticket = checkoutLink(app, reference).split('#')[1];
  const invoice = await customerInvoice(app, ticket, true, true);
  return invoice && { ...invoice, reference, mode: sale.checkoutMode };
}
