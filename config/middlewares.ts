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
  'global::issuer-webhook',
  'strapi::body',
  'global::izipay-staging-dashboard',
  'global::customer-security',
  'global::customer-email-code',
  'global::card-activation-mail',
  'global::nile-guest-checkout',
  'global::account-invoices',
  'global::issuer-demo',
  'strapi::session',
  'strapi::favicon',
  'strapi::public',
];

export default config;
