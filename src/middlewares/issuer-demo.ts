import type { Core } from '@strapi/strapi';
import { previewIssuer } from '../finance/issuer-preview';
import { IssuerDemoError } from '../finance/issuer-sandbox';

const customerOps = new Set([
  'cards',
  'card',
  'details',
  'issue',
  'fund',
  'transactions',
  'freeze',
  'unfreeze',
  'close',
  'threeDS',
]);
const middleware: Core.MiddlewareFactory =
  (_config, { strapi }) =>
  async (ctx, next) => {
    if (ctx.path !== '/surf-dashboard-issuer-demo') return next();
    ctx.set('Cache-Control', 'private, no-store');
    if (ctx.method !== 'POST') {
      ctx.status = 405;
      return;
    }
    const { history, action } = ctx.request.body ?? {};
    if (
      !Array.isArray(history) ||
      history.length > 48 ||
      ![...history, action].every((c) => customerOps.has(c?.op))
    ) {
      ctx.status = 400;
      ctx.body = { error: 'Unknown demo action' };
      return;
    }
    try {
      const result = await previewIssuer(strapi, { history, action });
      let response = result.response;
      if (action.op === 'threeDS')
        response = {
          data: (response as { data: { card_id: string }[] }).data.filter(
            (row) => row.card_id === action.cardId
          ),
        };
      if (['close', 'fund', 'issue', 'freeze', 'unfreeze'].includes(action.op))
        response = { completed: true };
      const quote = result.quote
        ? {
            gross: result.quote.gross,
            fee: result.quote.fee,
            card: result.quote.card,
          }
        : undefined;
      ctx.body = {
        source: 'demo',
        cards: result.cards,
        rates: result.rates,
        response,
        quote,
      };
    } catch (error) {
      if (!(error instanceof IssuerDemoError)) throw error;
      ctx.status = 400;
      ctx.body = { error: error.message };
    }
  };
export default middleware;
