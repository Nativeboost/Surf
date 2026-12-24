import { amlConfig, requiresAml } from '../finance/amlbot';
import { pilotPrice } from '../finance/pilot';
import { receivingConfig } from '../finance/receiving-wallet';
import { activateTestCard, testCardDetails, testCards } from '../finance/manual-activation';
import { cardRequisites, issuedCards } from '../finance/live-issuer';
import { flexPilotDetails, flexPilotPortfolio, isFlexPilotReference, issueFlexPilot, refreshFlexPilot } from '../finance/flex-live-pilot';
import { createLiveDeposit, liveInvoice, recentLiveDeposits } from '../finance/live-deposit';
import type { Core } from '@strapi/strapi';
import { createHmac } from 'node:crypto';
import { errors } from '@strapi/utils';
import { customerInvoice, checkoutLink } from '../finance/customer-invoice';
import { fundingStatus, fundingHistory, portfolio, renameCard, setSandboxCardStatus, simulateFunding } from './cards';
import { openTestSale, settleTestSale } from '../finance/sales';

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
  if (action === 'activate') {
    const result = await activateTestCard(app,{kind:'purchase',reference:String(input.reference),owner:buyer.subject},buyer.subject);
    return result && liveInvoice(app,buyer,result.reference);
  }
  if (action === 'test-card-details') return testCardDetails(app,buyer,input.reference);
  if (action === 'flex-pilot-issue') return issueFlexPilot(app,buyer,input);
  if (action === 'flex-pilot-status') return refreshFlexPilot(app,buyer);
  if (action === 'card-code' || action === 'card-details')
    return isFlexPilotReference(input.reference) ? flexPilotDetails(app,buyer,action,input) : cardRequisites(app,buyer,action,input);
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
    const data = await portfolio(app, buyer, input.view === 'summary');
    const [historical,simulated,flexPilot] = await Promise.all([
      issuedCards(app,buyer), testCards(app,buyer), flexPilotPortfolio(app,buyer),
    ]);
    const liveCards = [...simulated,...historical,...(flexPilot?.card ? [flexPilot.card] : [])];
    const account = { ...data, ...(flexPilot ? { flexPilot: { state: flexPilot.state } } : {}) };
    const livePurchases = await recentLiveDeposits(app,buyer);
    if ((requiresAml() && !amlConfig()) || !await receivingConfig(app)) return liveCards.length || livePurchases.length ? {...account,liveCards,livePurchases} : account;
    const pilotProducts = await app.db.query('api::card-product.card-product').findMany({
      where:{slug:{$in:products},availability:'available'},select:['slug','pilotPriceUsd','pilotCustomerEmail']});
    const livePrices: Record<string, string | number> = {};
    for (const product of pilotProducts) {
      if (flexPilot?.state === 'available' && product.slug === 'virtual-card') continue;
      const price = pilotPrice(product, buyer.email);
      if (price !== null) livePrices[product.slug] = price;
    }
    if (!Object.keys(livePrices).length) return {...account,liveCards,livePurchases};
    return {...account, liveCards, liveTronPilot:true,
      livePrices,
      livePurchases};
  }
  if (action === 'live-tron') {
    if (input.slug === 'virtual-card' && (await flexPilotPortfolio(app,buyer))?.state === 'available')
      throw new errors.ValidationError('Use the Flex+ pilot offer.');
    return createLiveDeposit(app,buyer,input);
  }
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
