import {businessTopupReview, submitBusinessTopupReview} from './manual-topup';
import { createBusinessMandate, issueBusinessInvoice, reviewSetup, requestSigningRecovery, rotateSigningKey } from './business-review-setup';
import { pilotReviewer, businessReview, submitBusinessReview } from './manual-aml';
import { riskSandbox } from './risk-sandbox';
import { scorechainCoverage, scorechainPolicy } from './scorechain';
import { protectIssuerEvents, webhookRoutes } from './issuers/webhooks';
import { protectPlans } from './issuers/management';
import { journalStatus, protectJournal } from './issuers/journal';
import { SandboxError, submitSandbox, reconcileSandbox } from './issuers/sandbox';
import { fundingPreview } from './funding-simulation';
import { screeningStatus } from './deposit-scheduler';
import { approveOverpayment } from './overpayment';
import { linkTopUpReceipt } from './live-card-topup';
import { recordPaidCardRefund } from './paid-card-refund';
import { setupReceivingWallet, walletStatus } from './receiving-wallet';
import { flagPayment, liveSales } from './manual-activation';
import { registerLiveDeposits } from './live-deposit';
import { customerInvoice } from './customer-invoice';
import { configureAutoSource } from './nile-addresses';
import { guardNile, nileReadiness, nileToken, registerReceiver } from './nile';
import { registerTopUpTariffs } from './top-up-settings';
import type { Core } from '@strapi/strapi';
import type { Context } from 'koa';
import { custodyStatus, guardTreasuryPairs } from './custody';
import { attachCardholderEmail, getTestSale, matchTestReceipt, openTestSale, salesOverview, settleTestSale } from './sales';
import { importUsdtReceivers } from './import-receivers';
import { readProvider } from './provider';
import { issuerRoutes } from './issuers/http';

import { csv, parseQuery, report } from './report';
import { networkStatus, validDestination } from './network';

import { IssuerDemoError } from './issuer-sandbox';
import { previewIssuer } from './issuer-preview';

function requireFinanceAdmin(ctx: Context) {
  ctx.set('Cache-Control', 'private, no-store');
  if (!ctx.state.user?.roles?.some((role: { code: string }) => role.code === 'strapi-super-admin')) {
    ctx.throw(403);
  }
}

export function registerFinance(strapi: Core.Strapi) {
  registerLiveDeposits(strapi);
  guardTreasuryPairs(strapi);
  protectJournal(strapi);
  protectPlans(strapi);
  protectIssuerEvents(strapi);
  guardNile(strapi);
  registerTopUpTariffs(strapi);
  const resources = ['balance', 'cards', 'transactions', 'bins', 'deposits', 'network', 'report', 'custody'] as const;
  strapi.server.routes({
    type: 'admin',
    routes: [
      {
        method:'POST',path:'/surf-finance/business-invoice',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await issueBusinessInvoice(strapi,ctx.state.user,ctx.request.body);
        },
      },
      {
        method:'POST',path:'/surf-finance/business-mandate',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          ctx.set('Cache-Control','private, no-store');
          if (!pilotReviewer(ctx.state.user)) ctx.throw(403);
          ctx.body = await createBusinessMandate(strapi,ctx.state.user,ctx.request.body);
        },
      },
      {
        method:'POST',path:'/surf-finance/business-signing-recovery',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          if (!pilotReviewer(ctx.state.user)) ctx.throw(403);
          ctx.body = await requestSigningRecovery(strapi,ctx.state.user,ctx.request.body);
        },
      },
      {
        method:'POST',path:'/surf-finance/business-signing-rotation',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.set('Cache-Control','private, no-store');
          if (!pilotReviewer(ctx.state.user)) ctx.throw(403);
          ctx.body = await rotateSigningKey(strapi,ctx.state.user,ctx.request.body);
        },
      },
      {
        method:'GET',path:'/surf-finance/business-review-setup',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.set('X-Content-Type-Options','nosniff');
          ctx.body = await reviewSetup(strapi,ctx.state.user);
        },
      },
      {
        method:'GET',path:'/surf-finance/business-review',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await businessReview(strapi,ctx.state.user);
        },
      },
      {
        method:'POST',path:'/surf-finance/business-review',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await submitBusinessReview(strapi,ctx.state.user,ctx.request.body);
        },
      },
      {
        method:'GET',path:'/surf-finance/business-topup-review',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.set('Cache-Control','no-store');
          ctx.body=await businessTopupReview(strapi,ctx.state.user);
        },
      },
      {
        method:'POST',path:'/surf-finance/business-topup-review',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body=await submitBusinessTopupReview(strapi,ctx.state.user,ctx.request.body);
        },
      },
      {
        method:'POST', path:'/surf-finance/scorechain-coverage', info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body = {policy:scorechainPolicy(), coverage:await scorechainCoverage()};
        },
      },
      {
        method:'POST', path:'/surf-finance/risk-sandbox', info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.set('X-Surf-Risk-Fixture','ofac-tron-v1');
          ctx.body = {source:'replay', ...riskSandbox({http:200,result:'match',amlClearance:false})};
        },
      },
      {
        method:'GET',path:'/surf-finance/receiving-wallet',info:{type:'admin'},config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context){requireFinanceAdmin(ctx);ctx.body=await walletStatus(strapi);}
      },
      {
        method:'POST',path:'/surf-finance/receiving-wallet/:action',info:{type:'admin'},config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context){requireFinanceAdmin(ctx);ctx.body=await setupReceivingWallet(strapi,ctx.params.action,ctx.request.body??{});}
      },
      {
        method:'GET', path:'/surf-finance/live-sales', info:{type:'admin'}, config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          const page = String(ctx.query.page ?? 1);
          if (!/^[1-9]\d{0,5}$/.test(page)) return ctx.throw(400);
          const sales = await liveSales(strapi,Number(page),String(ctx.query.queue??'all'),String(ctx.query.search??'').trim(),'admin:'+ctx.state.user.id);
          ctx.body = {...sales, screening:screeningStatus()};
        },
      },
      {
        method:'POST',path:'/surf-finance/live-sales/:reference/assignment',info:{type:'admin'},config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body=await flagPayment(strapi,ctx.params.reference,(ctx.request.body as {action?:string})?.action,'admin:'+ctx.state.user.id);
        },
      },
      {
        method:'POST', path:'/surf-finance/live-sales/:reference/overpayment',info:{type:'admin'},config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          ctx.body=await approveOverpayment(strapi,ctx.params.reference,ctx.request.body??{},'admin:'+ctx.state.user.id);
        },
      },
      {
        method:'POST',path:'/surf-finance/live-sales/:reference/topup-proof',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          const { receiptId } = (ctx.request.body ?? {}) as { receiptId?: unknown };
          ctx.body = await linkTopUpReceipt(strapi,ctx.params.reference,receiptId,'admin:'+ctx.state.user.id);
        },
      },
      {
        method:'POST',path:'/surf-finance/live-sales/:reference/refund-proof',info:{type:'admin'},
        config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          const {txId,recipient} = (ctx.request.body ?? {}) as {txId?:unknown;recipient?:unknown};
          ctx.body = await recordPaidCardRefund(strapi,ctx.params.reference,txId,recipient,'admin:'+ctx.state.user.id);
        },
      },
      {
        method: 'GET', path: '/surf-finance/issuer/journal',
        info: {type:'admin'}, config: {policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          const after = Number(ctx.query.after ?? 0);
          if (!Number.isSafeInteger(after) || after < 0) return ctx.throw(400);
          try {
            ctx.body = await journalStatus(strapi, after);
          } catch (error) {
            if (error instanceof SandboxError) return ctx.throw(error.status, error.message);
            return ctx.throw(503, 'Sandbox journal unavailable');
          }
        },
      },
      {
        method: 'POST', path: '/surf-finance/issuer/journal/:id/reconcile',
        info: {type:'admin'}, config: {policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          try {
            const receipt = await reconcileSandbox(strapi, Number(ctx.params.id), 'admin:'+ctx.state.user.id);
            ctx.body = {source:'sandbox', state:receipt.state};
          } catch (error) {
            if (error instanceof SandboxError) return ctx.throw(error.status, error.message);
            return ctx.throw(502, 'Unable to reconcile transfer');
          }
        },
      },
      {
        method: 'POST', path: '/surf-finance/issuer/sandbox',
        info: {type:'admin'}, config: {policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          try {
            ctx.body = {source:'sandbox', data:await submitSandbox(strapi,ctx.request.body??{},'admin:'+ctx.state.user.id)};
          } catch (error) {
            if(error instanceof SandboxError) return ctx.throw(error.status,error.message);
            return ctx.throw(502,'Issuer sandbox unavailable');
          }
        },
      },
      {
        method:'POST', path:'/surf-finance/issuer/funding-preview',
        info:{type:'admin'},config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          try { ctx.body=fundingPreview(ctx.request.body??{}); }
          catch(error) { if(error instanceof IssuerDemoError) return ctx.throw(400,error.message); throw error; }
        },
      },
      {
        method:'POST', path:'/surf-finance/issuer/preview',
        info:{type:'admin'},config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx:Context) {
          requireFinanceAdmin(ctx);
          try { ctx.body=await previewIssuer(strapi,ctx.request.body); }
          catch(error) { if(error instanceof IssuerDemoError) return ctx.throw(400,error.message); throw error; }
        },
      },
      {
        method: 'GET',
        path: '/surf-finance/sales',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          const page = String(ctx.query.page ?? '1');
          if (!/^[1-9]\d{0,5}$/.test(page)) return ctx.throw(400);
          ctx.body = await salesOverview(strapi, Number(page));
        },
      },
      {
        method: 'POST',
        path: '/surf-finance/sales/test',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await openTestSale(strapi, ctx.request.body ?? {}, 'simulation', false, true);
        },
      },
      {
        method: 'POST', path: '/surf-finance/sales/nile-rpc-check',
        info: { type: 'admin' }, config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await nileReadiness();
        },
      },
      {
        method:'POST', path:'/surf-finance/sales/nile-account',
        info:{type:'admin'}, config:{policies:['admin::isAuthenticatedAdmin']},
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await configureAutoSource(strapi,ctx.request.body ?? {},nileToken);
        },
      },
      {
        method: 'POST', path: '/surf-finance/sales/nile-first-invoice',
        info: { type: 'admin' }, config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          const { account, firstAddress, reference } = ctx.request.body ?? {};
          if (typeof reference !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(reference))
            return ctx.throw(400, 'Неверный идентификатор резервной копии.');
          ctx.body = await strapi.db.transaction(async ({ trx }) => {
            // Match openTestSale's lock order when pairing races a checkout retry.
            if (strapi.db.dialect.client === 'postgres')
              await trx.raw('SELECT pg_advisory_xact_lock(1735082342, hashtext(?))', [reference]);
            await configureAutoSource(strapi, { account, firstAddress }, nileToken);
            const sale = await openTestSale(strapi, {
              reference, customerRef: 'nile-wallet-setup', slug: 'apple-google-pay', network: 'TRON', quantity: 1,
            }, 'tron_nile');
            const view = await customerInvoice(strapi, new URL(sale.checkoutUrl).hash.slice(1), true);
            if (!view) return ctx.throw(409, 'Не удалось сверить счёт покупателя.');
            return { sale, view };
          });
        },
      },
      {
        method: 'POST', path: '/surf-finance/sales/nile-receivers',
        info: { type: 'admin' }, config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await registerReceiver(strapi, ctx.request.body?.address);
        },
      },
      {
        method: 'POST', path: '/surf-finance/sales/nile',
        info: { type: 'admin' }, config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await openTestSale(strapi, ctx.request.body ?? {}, 'tron_nile', true, true);
        },
      },
      {
        method: 'POST', path: '/surf-finance/sales/test/:reference/cardholder',
        info: { type: 'admin' }, config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await attachCardholderEmail(strapi, ctx.params.reference, ctx.request.body?.cardholderEmail);
        },
      },
      {
        method: 'GET',
        path: '/surf-finance/sales/test/:reference',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await getTestSale(strapi, ctx.params.reference);
        },
      },
      {
        method: 'POST',
        path: '/surf-finance/sales/test-receipts',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await matchTestReceipt(strapi, ctx.request.body ?? {});
        },
      },
      {
        method: 'POST',
        path: '/surf-finance/sales/test/:reference/confirm',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await settleTestSale(strapi, ctx.params.reference, ctx.request.body ?? {});
        },
      },
      ...issuerRoutes(strapi, requireFinanceAdmin),
      ...webhookRoutes(strapi, requireFinanceAdmin),
      ...resources.map((resource) => ({
        method: 'GET' as const,
        info: { type: 'admin' as const },
        path: '/surf-finance/' + resource,
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          if (resource === 'custody') {
            ctx.body = await custodyStatus(strapi);
            return;
          }
          if (resource === 'report') {
            let query;
            try {
              query = parseQuery(ctx.query);
            } catch {
              return ctx.throw(400, 'Invalid report parameters');
            }
            const result = await report(strapi, query);
            if (query.csv) {
              ctx.attachment('surf-finance-' + query.section + '.csv');
              ctx.type = 'text/csv; charset=utf-8';
              ctx.body = csv([result.columns, ...result.rows]);
            } else ctx.body = result;
            return;
          }
          if (resource === 'deposits') {
            const data = await strapi.documents('api::crypto-payment.crypto-payment').findMany({
              fields: [
                'amount',
                'asset',
                'network',
                'entryStatus',
                'toAddress',
                'detectedAt',
                'createdAt',
              ],
              sort: ['createdAt:desc'],
              limit: 5,
            });
            ctx.body = {
              source: 'strapi',
              data: await Promise.all(
                data.map(async ({ toAddress, entryStatus, ...row }) => ({
                  ...row,
                  status: entryStatus,
                  validAddress: await validDestination(row.network, toAddress),
                }))
              ),
            };
            return;
          }
          try {
            ctx.body = resource === 'network' ? await networkStatus() : await readProvider(
              resource, ctx.query.preview === '1', typeof ctx.query.cardId==='string'?ctx.query.cardId:undefined
            );
          } catch {
            ctx.throw(502, 'Provider data unavailable');
          }
        },
      })),
      {
        method: 'POST',
        path: '/surf-finance/custody/import',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          ctx.body = await importUsdtReceivers(strapi, ctx.request.body?.addresses);
        },
      },
      {
        method: 'PUT',
        path: '/surf-finance/pools/:documentId/rotation',
        info: { type: 'admin' },
        config: { policies: ['admin::isAuthenticatedAdmin'] },
        async handler(ctx: Context) {
          requireFinanceAdmin(ctx);
          const { documentId } = ctx.params;
          const enabled = ctx.request.body?.enabled;
          if (!/^[a-z0-9]{24}$/.test(documentId) || typeof enabled !== 'boolean') return ctx.throw(400);
          const updated = await strapi.db.query('api::treasury-wallet.treasury-wallet').update({
            where: { documentId },
            data: { rotationEnabled: enabled },
          });
          if (!updated) return ctx.throw(404);
          ctx.body = { enabled };
        },
      },
    ],
  });
}
