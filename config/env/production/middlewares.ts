import type { Core } from '@strapi/strapi';
import middlewares from '../../middlewares';

const config: Core.Config.Middlewares = middlewares.map((middleware) =>
  middleware === 'strapi::cors'
    ? {
        name: 'strapi::cors',
        config: {
          enabled: true,
          origin: ['https://surf.cards', 'https://www.surf.cards'],
          credentials: true,
          methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'],
          headers: [
            'Content-Type',
            'Authorization',
            'Origin',
            'Accept',
            'X-Requested-With',
          ],
        },
      }
    : middleware,
);

export default config;
