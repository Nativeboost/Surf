import type { Core } from '@strapi/strapi';

const config: Core.Config.Middlewares = [
  'strapi::errors',
  'strapi::security',
  {
    name: 'strapi::cors',
    config: {
      enabled: true,
      origin: ['https://surf.cards', 'https://www.surf.cards'],
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
      headers: ['Content-Type', 'Authorization', 'Origin', 'Accept', 'X-Requested-With'],
    },
  },
  'strapi::poweredBy',
  'strapi::logger',
  'strapi::query',
  'strapi::body',
  'global::customer-email-code',
  'global::card-activation-mail',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
];

export default config;
