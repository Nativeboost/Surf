import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { mainnets, validateReceivingPool } from './custody';

type Network = keyof typeof mainnets;
const uid = 'api::treasury-wallet.treasury-wallet';

function equalAddress(a: string | null, b: string) {
  return b.startsWith('0x') ? a?.toLowerCase() === b.toLowerCase() : a === b;
}

export async function importUsdtReceivers(strapi: Core.Strapi, addresses: unknown) {
  if (!addresses || typeof addresses !== 'object' || Array.isArray(addresses))
    throw new errors.ValidationError('Ожидается список публичных адресов по сетям.');
  const entries = Object.entries(addresses);
  if (!entries.length || entries.length > Object.keys(mainnets).length)
    throw new errors.ValidationError('Укажите хотя бы одну поддерживаемую сеть.');
  for (const [network, address] of entries) {
    if (!Object.hasOwn(mainnets, network) || typeof address !== 'string')
      throw new errors.ValidationError('Некорректная сеть или адрес.');
    try {
      await validateReceivingPool({ network, asset: 'USDT', publicAddress: address });
    } catch (error) {
      if (!(error instanceof errors.ValidationError)) throw error;
      throw new errors.ValidationError('Проверьте адрес USDT для сети ' + network + '.');
    }
  }

  return strapi.db.transaction(async ({ trx }) => {
    // Serialize concurrent imports across processes on PostgreSQL. SQLite uses one writer.
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082341, 1)');
    const result = { created: 0, existing: 0 };
    for (const [network, publicAddress] of entries) {
      const poolRef = 'SURF-TRUST-USDT-' + network;
      const candidates = await strapi.db.query(uid).findMany({
        where: { $or: [{ poolRef }, { network, asset: 'USDT' }] },
        select: ['poolRef', 'asset', 'network', 'publicAddress', 'addressSource', 'active'],
      });
      const matches = candidates.filter(
        (p) => p.poolRef === poolRef || equalAddress(p.publicAddress, publicAddress)
      );
      if (matches.length) {
        const p = matches[0];
        if (
          matches.length !== 1 ||
          p.network !== network ||
          p.asset !== 'USDT' ||
          !equalAddress(p.publicAddress, publicAddress) ||
          p.addressSource !== 'trust_wallet' ||
          !p.active
        )
          throw new errors.ValidationError('Проверьте существующий пул USDT для сети ' + network + '.');
        result.existing++;
        continue;
      }
      await strapi.documents(uid).create({
        data: {
          poolRef,
          network: network as Network,
          asset: 'USDT',
          publicAddress,
          addressSource: 'trust_wallet',
          active: true,
          rotationEnabled: false,
        },
      });
      result.created++;
    }
    return result;
  });
}
