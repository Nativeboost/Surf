import type { Core } from '@strapi/strapi';

// The hosted HTTP listener is behind the platform HTTPS reverse proxy.
export default ({ env }: Core.Config.Shared.ConfigParams) => ({
  proxy: { koa: env.bool('TRUST_PROXY', true) },
  cron: { enabled: true },
});
