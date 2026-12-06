import type { Core } from '@strapi/strapi';
import { scheduleWelcomeDelivery } from './customer/welcome';

export default {
  bootstrap({ strapi }: { strapi: Core.Strapi }) {
    scheduleWelcomeDelivery(strapi);
  },
};
