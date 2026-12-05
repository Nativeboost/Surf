import type { Core } from '@strapi/strapi';

const config: Core.Config.Middlewares = [
  'global::container-readiness',
  'strapi::logger',
  'strapi::errors',
  'global::nile-wallet-page',
  'strapi::security',
  'global::sandbox-invoice',
  'strapi::cors',
  'strapi::poweredBy',
  'strapi::query',
  'strapi::body',
  'global::nile-guest-checkout',
  'global::issuer-demo',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
];

export default config;
