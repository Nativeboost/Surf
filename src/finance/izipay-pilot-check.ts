import { pilotMailRequest } from '../customer/pilot-mail';
import type { Core } from '@strapi/strapi';
import { emailIdentity } from '../customer/email-code';
import { businessKeyStatus } from './issuers/paid-key';
import { readPilotAccount } from './issuers/izipay';
import { ledgerEnabled } from './customer-ledger';
import { checkMainnetReader, transferHistory } from './tron-mainnet';
import { receivingConfig } from './receiving-wallet';
import { scorechainCoverage, scorechainPolicy } from './scorechain';
import { businessPilotPrice } from './live-deposit';
import { canOfferLiveTopUp } from './live-card-topup';
import { paidWebhookSecret, pilotProduct, topUpLimits, businessInvitation, businessProduct, dualInvitation, flexProduct, paidCheckoutConfig, pilotIssueCents } from './paid-card-policy';
import { flexRetailPrice } from './product-price';

// Exercise both production readers against the existing Surf treasury. Never
// allocate an invoice address, unlock a signer or return blockchain data.
async function checkReceiving(app: Core.Strapi) {
  const wallet = await receivingConfig(app).catch(() => null);
  if (!wallet) return { receiving:false, tronReaderReady:false, tronHistoryReady:false };
  const [head, history] = await Promise.allSettled([
    checkMainnetReader(),
    transferHistory(wallet.treasury, Date.now() - 15 * 60_000),
  ]);
  return { receiving:true, tronReaderReady:head.status === 'fulfilled',
    tronHistoryReady:history.status === 'fulfilled' };
}

// Only an operator can stage a short-lived check in the CMS Worker. Inputs are
// authenticated by a dedicated HMAC over the short-lived setting. This is not a payment gate.
export async function pilotCheck(app: Core.Strapi, setting: string, now = Date.now()) {
  const parts = /^(\d{10}):(\d{4}):(\d{1,8}):(\d{1,4}):(\d{1,8})$/.exec(setting);
  const email = emailIdentity(process.env.SURF_BUSINESS_PILOT_EMAIL);
  const previous = emailIdentity(process.env.SURF_FLEX_PILOT_EMAIL);
  const subject = process.env.SURF_BUSINESS_PILOT_SUBJECT ?? '';
  if (!parts || !email || !previous || previous === email ||
      !/^surf-account-[1-9]\d*$/.test(subject) || app.db.dialect.client !== 'postgres') return null;
  const expires = Number(parts[1]) * 1000;
  if (now >= expires || expires - now > 900000) return null;
  const [, , last4, issue, rate, network] = parts;
  const local = app.db.query('api::flex-pilot-card.flex-pilot-card');
  // A missing ledger grant can make a schema query throw. Preserve the other
  // read-only evidence without treating an unknown count as an empty account.
  const buyer = { email, subject };
  const binding = businessKeyStatus();
  // IZIPAY rejects a repeated signature. When the quote uses the same pair,
  // avoid identical concurrent balance and card-list reads in this diagnostic.
  const pinned = binding.businessKeyBound;
  const checkQuote = pinned && (!!paidCheckoutConfig() || !!process.env.SURF_BUSINESS_AML_MANDATE);
  const sharedQuote = checkQuote ? await businessPilotPrice(app, buyer).catch(() => null) : null;
  if (checkQuote) await new Promise(resolve => setTimeout(resolve, 1050));
  const [prior, existing, orders, schema, receiving, issuer, catalog, coverage, quote, mailRoute] = await Promise.all([
    local.findMany({ where: { last4, state:'issued' }, limit:2, select:['cardId','reference','frozen','ownerSubject'] }).catch(() => null),
    local.count({ where: { ownerSubject:subject } }).catch(() => null),
    app.db.query('api::live-deposit.live-deposit').count({
      where: { $or:[{customerRef:subject},{customerEmail:email}] },
    }).catch(() => null),
    app.db.connection.raw(`SELECT
      to_regclass('surf_customer_ledger.movements') IS NOT NULL AND
      to_regclass('surf_customer_ledger.order_funds') IS NOT NULL AND
      EXISTS (SELECT FROM information_schema.columns WHERE table_schema='surf_customer_ledger'
      AND table_name='card_balances' AND column_name='refresh_after') AS present`).catch(() => null),
    checkReceiving(app),
    readPilotAccount(previous, email),
    app.db.query('api::card-product.card-product').findMany({
      where: {slug:{$in:[flexProduct, businessProduct]}, availability:'available'},
      select:['slug','issuanceType','priceUsd'],
    }).catch(() => null),
    // Read the supported chain list only. The quote may read IZIPAY terms and cards,
    // but neither probe creates an invoice, submits a risk analysis or debits an account.
    scorechainCoverage(),
    pinned ? sharedQuote : businessPilotPrice(app, buyer).catch(() => null),
    pilotMailRequest(email, {kind:'check'}),
  ]);
  const old = prior?.length === 1 ? prior[0] : null;
  const card = issuer.prior?.length === 1 ? issuer.prior[0] : null;
  const terms = issuer.terms;
  return {
    balanceRead:issuer.balanceRead, cardListRead:issuer.prior !== null,
    priorLinked:Boolean(card?.active && old && !old.frozen && old.ownerSubject !== subject &&
      card.last4 === last4 && card.ref && card.ref === old.reference && card.id === old.cardId),
    noIssuerDuplicate:issuer.invited?.length === 0,
    noLocalOrders:existing === 0 && orders === 0,
    invitation:businessInvitation({email,subject}),
    dualInvitation:dualInvitation({email,subject}),
    flexListed:catalog?.some(p => p.slug === flexProduct && p.issuanceType === 'virtual' &&
      Number(p.priceUsd) === Number(flexRetailPrice)) === true,
    businessListed:catalog?.some(p => p.slug === businessProduct && p.issuanceType === 'apple_google_pay') === true,
    invitedActive:issuer.invited?.some(row => row.active) === true,
    invitedOther:issuer.invited?.some(row => !row.active) === true,
    termsMatch:Boolean(terms && terms.issue === Number(issue) && terms.bps === Number(rate) &&
      terms.networkCents === Number(network)),
    issueFunds:terms?.funds === true, issueQuota:terms?.quota === true,
    ledgerSchema:schema?.rows[0]?.present === true, ...receiving,
    ledgerEnabled:ledgerEnabled(app),
    businessPilotOn:process.env.SURF_BUSINESS_PILOT_ENABLED === 'true',
    scorechainConfigured:scorechainPolicy().state === 'required',
    scorechainTronFull:coverage === 'full',
    // A warm CMS may have a different mail binding from the Worker. Check
    // both sides with the private, non-sending handshake used at checkout.
    mailRoute, mailVerified:mailRoute && await pilotMailRequest(email, {kind:'ready'}),
    businessEnabled:pilotProduct(app, buyer, businessProduct) === businessProduct,
    topUpLimitsReady:!!topUpLimits(),
    ...binding,
    issuerHookLoaded:!!paidWebhookSecret(),
    issueCapsReady:process.env.SURF_BUSINESS_SUBSIDY_MAX_CENTS === '300' &&
      process.env.SURF_IZIPAY_MAX_ISSUE_CENTS === '800' &&
      process.env.SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS === '800',
    issueConfigured:!!paidCheckoutConfig() || sharedQuote === pilotIssueCents / 100,
    businessFundingConfigured:canOfferLiveTopUp(app, buyer, businessProduct),
    businessQuoteAvailable:quote === pilotIssueCents / 100,
  };
}
