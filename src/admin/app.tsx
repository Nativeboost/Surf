import { theme } from './theme';
import { ChartBubble, ArrowDown, Briefcase, List, Stack } from '@strapi/icons';
import type { StrapiApp } from '@strapi/strapi/admin';

export default {
  config: { theme },
  register(app: StrapiApp) {
    app.addSettingsLink('global', {
      id: 'surf-issuer-webhooks', to: 'issuer-webhooks',
      intlLabel: { id: 'surf.webhooks.settings', defaultMessage: 'Вебхуки эмитента' },
      permissions: [{ action: 'admin::roles.read', subject: null }],
      Component: () => import('./issuers/WebhooksPage'),
    });
    app.addMenuLink({
      to: 'surf-finance', icon: Briefcase, position: 2,
      intlLabel: { id: 'surf.finance.menu', defaultMessage: 'Finance' },
      permissions: [{ action: 'admin::roles.read', subject: null }],
      Component: () => import('./finance/FinancePage'),
    });
    app.addMenuLink({
      to:'surf-sales',icon:List,position:3,
      intlLabel:{id:'surf.sales.menu',defaultMessage:'Продажи карт'},
      permissions:[{action:'admin::roles.read',subject:null}],
      Component:()=>import('./sales/SalesPage'),
    });
    app.addMenuLink({
      to:'surf-reconciliation',icon:ChartBubble,position:4,
      intlLabel:{id:'surf.reconciliation.menu',defaultMessage:'Reconciliation'},
      permissions:[{action:'admin::roles.read',subject:null}],
      Component:()=>import('./sales/Reconciliation'),
    });
    app.addMenuLink({
      to: 'surf-issuers', icon: Stack, position: 5,
      intlLabel: { id: 'surf.issuers.menu', defaultMessage: 'Эмитенты' },
      permissions: [{ action: 'admin::roles.read', subject: null }],
      Component: () => import('./issuers/IssuersPage'),
    });
    app.addMenuLink({
      to:'surf-risk', icon:List, position:6,
      intlLabel:{id:'surf.risk.menu',defaultMessage:'Risk & Compliance'},
      permissions:[{action:'admin::roles.read',subject:null}],
      Component:()=>import('./finance/RiskSandbox'),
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
