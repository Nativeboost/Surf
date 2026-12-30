import type { Core } from '@strapi/strapi';
import { buyerDigest, digest, reservedInvoice } from './business-invoice';
import { businessKeyStatus } from './issuers/paid-key';
import { receivingConfig, walletStatus } from './receiving-wallet';
import { request } from './tron-mainnet';
import { deriveTronAddress } from './tron-public-address';

// Operator diagnostic only. Delegated Energy may cover a low TRX balance,
// but the collector can estimate the actual transfer only after receipt.
export async function businessCollectionStatus(app: Core.Strapi):
  Promise<{collection:'unknown'} | {collection:'funded' | 'inactive' | 'low'; collectionLimitSun:number; collectionBalanceSun:number}> {
  try {
    const subject = process.env.SURF_BUSINESS_PILOT_SUBJECT;
    const email = process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase();
    if (subject !== 'surf-account-6' || !email || !businessKeyStatus().businessKeyBound) return {collection:'unknown'};
    // reservedInvoice validates the Business product, TRON network and 5 USDT amount.
    const invoice = await reservedInvoice(app);
    if (!invoice || invoice.owner !== buyerDigest({subject, email})) return {collection:'unknown'};
    const wallet = await receivingConfig(app);
    if (!wallet || digest(wallet.treasury) !== invoice.treasuryHash) return {collection:'unknown'};
    const {address} = await deriveTronAddress(wallet.xpub, invoice.addressIndex);
    if (address === wallet.treasury || digest(address) !== invoice.destinationHash) return {collection:'unknown'};
    const status = await walletStatus(app);
    if (status.configured && (!status.verified || status.treasury !== wallet.treasury)) return {collection:'unknown'};
    const limit = status.configured ? status.feeLimit : Number(process.env.SURF_TRON_FEE_LIMIT_SUN);
    if (!limit || !Number.isSafeInteger(limit) || limit <= 0 || limit > 100_000_000) return {collection:'unknown'};

    const account = await request<{address?: string; balance?: number}>(
      'walletsolidity/getaccount', {address, visible:true});
    if (!account || typeof account !== 'object' || Array.isArray(account) ||
        (await reservedInvoice(app))?.reference !== invoice.reference) return {collection:'unknown'};
    if (Object.keys(account).length === 0) return {collection:'inactive',collectionLimitSun:limit,collectionBalanceSun:0};
    if (account.address !== address || 'Error' in account || 'error' in account) return {collection:'unknown'};
    const balance = account.balance === undefined ? 0 : account.balance;
    if (!Number.isSafeInteger(balance) || balance < 0) return {collection:'unknown'};
    return {collection:balance >= limit ? 'funded' : 'low',collectionLimitSun:limit,collectionBalanceSun:balance};
  } catch {
    return {collection:'unknown'};
  }
}
