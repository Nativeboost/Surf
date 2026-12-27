import type { Core } from '@strapi/strapi';
import { amlConfig, localScheduler, requiresAml } from './amlbot';
import { reconcileLiveDeposits } from './live-deposit';
import { mandate } from './manual-aml-evidence';
import { scorechainPolicy } from './scorechain';

let running = false;
let lastCompletedAt: string | null = null;
let failed = false;

// Only for always-on Strapi. Keep the external job as the default on sleeping hosts.
export function scheduleLiveDeposits(app: Core.Strapi) {
  if (!localScheduler()) return;
  if (!app.config.get('server.cron.enabled', false)) {
    throw new Error('Strapi cron must be enabled for the local payment scheduler.');
  }
  app.cron.add({
    surfLiveDeposits: {
      options: { rule: '*/2 * * * *' },
      async task() {
        if (running || !process.env.TATUM_API_KEY?.trim() ||
            (scorechainPolicy().state !== 'required' && !amlConfig() && !mandate())) return;
        running = true;
        try {
          await reconcileLiveDeposits(app);
          lastCompletedAt = new Date().toISOString();
          failed = false;
        } catch {
          failed = true;
          app.log.error('Payment scheduler failed. Will retry on the next tick.');
        } finally {
          running = false;
        }
      },
    },
  });
}

// Configuration only. A successful tick is not proof of provider authorization.
export function screeningStatus() {
  const config = amlConfig();
  return {
    scorechain: scorechainPolicy(),
    local: localScheduler(),
    tatumConfigured: Boolean(process.env.TATUM_API_KEY?.trim()),
    required: scorechainPolicy().state === 'required' || !!mandate() || requiresAml(),
    threshold: config?.threshold ?? null,
    lastCompletedAt, failed,
  };
}
