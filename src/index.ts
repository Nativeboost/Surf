import { scheduleLiveDeposits } from './finance/deposit-scheduler';
import { scheduleWelcomeDelivery } from './customer/welcome';
import { flexRetailPrice, upgradeFlexRetailPrice } from './finance/product-price';
import { upgradeVirtualTopUpFees } from './finance/top-up-settings';
import { registerFinance } from './finance/routes';
import type { Core } from '@strapi/strapi';

const demoProducts = [
  {
    name: 'Virtual Card',
    slug: 'virtual-card',
    priceUsd: flexRetailPrice,
    issuanceType: 'virtual',
    availability: 'available',
    description: 'Surf Card virtual card — issuance fee',
    sortOrder: 10,
  },
  {
    name: 'Apple & Google Pay',
    slug: 'apple-google-pay',
    priceUsd: '59.00',
    issuanceType: 'apple_google_pay',
    availability: 'available',
    description: 'Surf Card with mobile wallet support — issuance fee',
    sortOrder: 20,
  },
  {
    name: 'Physical Crypto Card',
    slug: 'physical-crypto-card',
    priceUsd: '450.00',
    issuanceType: 'physical',
    availability: 'coming_soon',
    description: 'Coming soon — not available for purchase',
    sortOrder: 30,
  },
] as const;

export default {
  register({ strapi }: { strapi: Core.Strapi }) { registerFinance(strapi); },

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    await upgradeVirtualTopUpFees(strapi);
    await upgradeFlexRetailPrice(strapi);
    scheduleWelcomeDelivery(strapi);
    scheduleLiveDeposits(strapi);
    const settings = strapi.store({type:'core',name:'surf-receiving'});
    if (!await settings.get({key:'pilot-price-initialized-v1'})) {
      await strapi.db.query('api::card-product.card-product').updateMany({
        where:{slug:{$in:['virtual-card','apple-google-pay']},pilotPriceUsd:{$null:true}},
        data:{pilotPriceUsd:1},
      });
      await settings.set({key:'pilot-price-initialized-v1',value:true});
    }
    // Explicitly opt in to *catalog only* initialization on staging.
    // This never creates financial transactions, customers, keys, or wallets.
    if (
      process.env.SURF_ENVIRONMENT !== 'staging' ||
      process.env.SURF_SEED_PRODUCTS !== 'true'
    ) {
      return;
    }

    const catalog = strapi.documents('api::card-product.card-product');
    for (const product of demoProducts) {
      const existing = await catalog.findFirst({
        filters: { slug: product.slug },
      });
      if (!existing) {
        await catalog.create({ data: { ...product } });
      }
    }
    strapi.log.info('Surf staging catalog initialized (3 products, idempotent).');
  },
};
