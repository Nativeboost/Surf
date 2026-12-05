import { ChartBubble, ArrowDown, Briefcase, List } from '@strapi/icons';
import type { StrapiApp } from '@strapi/strapi/admin';

export default {
  register(app: StrapiApp) {
    app.addMenuLink({
      to: 'surf-finance', icon: Briefcase, position: 2,
      intlLabel: { id: 'surf.finance.menu', defaultMessage: 'Finance' },
      permissions: [{ action: 'admin::roles.read', subject: null }],
      Component: () => import('./finance/FinancePage'),
    });
    const widgets = [
      ['network', 'Surf · Ethereum Mainnet', 'Network'],
      ['balance', 'Surf · Treasury', 'Balance'],
      ['deposits', 'Surf · Crypto deposits', 'Deposits'],
      ['cards', 'Surf · Cards', 'Cards'],
      ['transactions', 'Surf · Card transactions', 'Transactions'],
    ] as const;
    for (const [id, title, component] of widgets) {
      app.widgets.register({
        id: 'surf-' + id,
        icon: { network: ChartBubble, balance: ChartBubble, deposits: ArrowDown, cards: Briefcase, transactions: List }[id],
        title: { id: 'surf.finance.' + id, defaultMessage: title },
        roles: ['strapi-super-admin'],
        component: async () => (await import('./finance/Widgets'))[component],
      });
    }
  },
};
