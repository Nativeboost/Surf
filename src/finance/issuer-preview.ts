import type { Core } from '@strapi/strapi';
import { listTopUpTariffs } from './top-up-settings';
import { runIssuerSandbox } from './issuer-sandbox';

export async function previewIssuer(strapi: Core.Strapi, packet: unknown) {
  const tariffs = await listTopUpTariffs(strapi, false);
  const fee = (purpose: string) =>
    tariffs.find((t) => t.purpose === purpose)?.retailBps ?? 300;
  return runIssuerSandbox(packet, {
    virtual: fee('virtual_top_up_v1'),
    apple: fee('apple_google_top_up_v1'),
  });
}
