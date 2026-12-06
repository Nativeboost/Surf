import { isAssignedNile } from './nile';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import type { Core } from '@strapi/strapi';

const route = 'https://surf.cards/dashboard/cards/pay-test/';
const nileDashboard = 'https://surf.cards/dashboard/cards?step=payment&test=nile';
const scope = 'surf-sandbox-invoice-v1:';
const ticket =
  /^([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/;
function signature(key: string, reference: string) {
  return createHmac('sha256', key)
    .update(scope + reference)
    .digest('base64url');
}
export function checkoutLink(strapi: Core.Strapi, reference: string, nile = false) {
  const [key] = strapi.config.get<string[]>('server.app.keys');
  return (nile ? nileDashboard : route) + '#' + reference + '.' + signature(key, reference);
}

export async function customerInvoice(strapi: Core.Strapi, bearer: string, withQr: boolean, withSimulationReceipt = false) {
  const match = ticket.exec(bearer);
  if (!match) return null;
  const [, reference, sig] = match;
  const keys = strapi.config.get<string[]>('server.app.keys');
  if (!keys.some((key) => timingSafeEqual(Buffer.from(sig), Buffer.from(signature(key, reference)))))
    return null;
  const sale = await strapi.db.query('api::card-sale.card-sale').findOne({
    where: { reference },
    select: [
      'productName',
      'quantity',
      'totalCents',
      'network', 'checkoutMode', 'scanFinished',
      'testDestination',
      'paidAt', 'receiptRef',
      'expiresAt',
    ],
  });
  if (!sale) return null;
  const now = Date.now();
  const nile = sale.checkoutMode === 'tron_nile';
  const state = sale.paidAt
    ? 'paid'
    : sale.expiresAt && Date.parse(sale.expiresAt) <= now
      ? (nile && !sale.scanFinished ? 'checking' : 'expired')
      : 'awaiting';
  const address = state === 'awaiting' ? sale.testDestination : null;
  if (address) {
    const allowed = nile ? await isAssignedNile(strapi, reference, address) : /^TEST-[A-Z]+-[0-9a-f-]{36}$/.test(address);
    if (!allowed) return null;
  }
  const svg =
    withQr && address
      ? renderToStaticMarkup(
          createElement(QRCodeSVG, {
            xmlns: 'http://www.w3.org/2000/svg',
            value: address,
            size: 192,
            level: 'M',
            marginSize: 4,
          })
        )
      : null;
  return {
    invoiceCode: 'SC-' + reference,
    productName: sale.productName,
    quantity: sale.quantity,
    totalCents: sale.totalCents,
    purpose: 'card_purchase',
    asset: 'USDT',
    network: nile ? 'TRON_NILE' : sale.network,
    address,
    state,
    ...(withSimulationReceipt && sale.checkoutMode === 'simulation' && sale.paidAt && sale.receiptRef
      ? { receipt: { reference: sale.receiptRef, receivedAt: sale.paidAt, amountCents: sale.totalCents } }
      : {}),
    expiresAt: sale.expiresAt,
    serverTime: new Date(now).toISOString(),
    ...(svg ? { qr: 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') } : {}),
  };
}
