import type { Core } from '@strapi/strapi';
import { tariffs as defaults } from './top-up';
import { listTopUpTariffs } from './top-up-settings';
import { runIssuerSandbox } from './issuer-sandbox';

export async function previewIssuer(strapi: Core.Strapi, packet: unknown) {
  const tariffs = await listTopUpTariffs(strapi, false);
  const fee = (purpose: keyof typeof defaults) =>
    tariffs.find((t) => t.purpose === purpose)?.retailBps ?? defaults[purpose].retailBps;
  return runIssuerSandbox(packet, {
    virtual: fee('virtual_top_up_v1'),
    apple: fee('apple_google_top_up_v1'),
  });
}
