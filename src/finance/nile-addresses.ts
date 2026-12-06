import { randomBytes, randomUUID } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { validateReceivingPool } from './custody';
import { walletCore } from './network';

export const sourceId = 'api::nile-address-source.nile-address-source';
const receivers = 'api::nile-receiver.nile-receiver';
const treasury = 'api::treasury-wallet.treasury-wallet';
const scope = 'nile-usdt';
const maxIndex = 0x7fffffff;

function invalidAccount(): never {
  throw new errors.ValidationError(
    'Нужен расширенный публичный ключ TRON-аккаунта (xpub или tpub) на уровне account.'
  );
}

export async function deriveNileAddress(input: string, index: number, change: 0 | 1 = 0) {
  if (!/^(xpub|tpub)[1-9A-HJ-NP-Za-km-z]{107}$/.test(input)) invalidAccount();
  if (!Number.isSafeInteger(index) || index < 0 || index > maxIndex)
    throw new errors.ValidationError('Диапазон адресов этого аккаунта исчерпан.');
  const wallet = await walletCore();
  const decoded = wallet.Base58.decode(input);
  if (decoded?.length !== 78) invalidAccount();
  const bytes = Buffer.from(decoded);
  const version = bytes.readUInt32BE(0),
    child = bytes.readUInt32BE(9);
  if (
    ![0x0488b21e, 0x043587cf].includes(version) ||
    bytes[4] !== 3 ||
    child < 0x80000000 ||
    ![2, 3].includes(bytes[45])
  )
    invalidAccount();
  // xpub/tpub are encodings of the same public node. TRON Wallet Core accepts the xpub prefix.
  bytes.writeUInt32BE(0x0488b21e);
  const canonical = wallet.Base58.encode(bytes);
  const path = "m/44'/195'/" + (child - 0x80000000) + "'/" + change + "/" + index;
  const pub = wallet.HDWallet.getPublicKeyFromExtended(canonical, wallet.CoinType.tron, path);
  if (!pub) invalidAccount();
  try {
    const address = wallet.CoinTypeExt.deriveAddressFromPublicKey(wallet.CoinType.tron, pub);
    if (!wallet.AnyAddress.isValid(address, wallet.CoinType.tron)) invalidAccount();
    return { canonical, address };
  } finally {
    pub.delete();
  }
}

export async function hasAutoSource(strapi: Core.Strapi) {
  return Boolean(await strapi.db.query(sourceId).count({ where: { scope } }));
}

// Called while the invoice transaction holds the Nile allocation lock.
export async function ensureManagedNileSource(strapi: Core.Strapi, token: string) {
  if (await hasAutoSource(strapi)) return;
  const core = await walletCore();
  const entropy = randomBytes(32);
  const wallet = core.HDWallet.createWithEntropy(entropy, '');
  try {
    if (!wallet) throw new errors.ApplicationError('Не удалось создать тестовый кошелёк.');
    const account = wallet.getExtendedPublicKey(core.Purpose.bip44, core.CoinType.tron, core.HDVersion.xpub);
    const firstAddress = wallet.getAddressForCoin(core.CoinType.tron);
    if (!account || !firstAddress) throw new errors.ApplicationError('Не удалось получить тестовый адрес.');
    const sealed = strapi.service('admin::encryption').encrypt(entropy.toString('base64'));
    if (!sealed) throw new errors.ApplicationError('Защищённое хранение кошелька недоступно.');
    await configureAutoSource(strapi, { account, firstAddress }, token);
    await strapi.db.query(sourceId).update({ where: { scope }, data: { sealedEntropy: sealed } });
  } finally {
    entropy.fill(0);
    wallet?.delete();
  }
}

export async function configureAutoSource(
  strapi: Core.Strapi,
  input: { account?: unknown; firstAddress?: unknown },
  token: string
) {
  if (typeof input?.account !== 'string' || typeof input?.firstAddress !== 'string') invalidAccount();
  const { canonical, address } = await deriveNileAddress(input.account.trim(), 0);
  if (address !== input.firstAddress.trim())
    throw new errors.ValidationError(
      'Адрес №0 не совпал. Проверьте аккаунт TRON и его первый адрес для получения.'
    );
  await validateReceivingPool({ network: 'TRON', asset: 'USDT', publicAddress: address });
  return strapi.db.transaction(async ({ trx }) => {
    if (strapi.db.dialect.client === 'postgres')
      await trx.raw('SELECT pg_advisory_xact_lock(1735082344, 1)');
    if (
      address === token ||
      (await strapi.db.query(treasury).count({ where: { publicAddress: address } }))
    )
      throw new errors.ValidationError('Для Nile нужен отдельный тестовый аккаунт.');
    const store = strapi.db.query(sourceId);
    const existing = await store.findOne({ where: { scope }, select: ['firstAddress'] });
    if (existing) {
      if (existing.firstAddress !== address)
        throw new errors.ValidationError('К Nile уже подключён другой тестовый аккаунт.');
      return { automatic: true };
    }
    const sealed = strapi.service('admin::encryption').encrypt(canonical);
    if (!sealed) throw new errors.ApplicationError('Защищённое хранение ключа недоступно.');
    await store.create({
      data: {
        documentId: randomUUID().replaceAll('-', ''),
        scope,
        sealedAccount: sealed,
        firstAddress: address,
        lastIndex: -1,
      },
    });
    return { automatic: true };
  });
}

// The caller holds the Nile allocation lock for the entire invoice transaction.
export async function nextNileReceiver(strapi: Core.Strapi, token: string) {
  const store = strapi.db.query(sourceId),
    pool = strapi.db.query(receivers);
  const source = await store.findOne({ where: { scope }, select: ['id', 'sealedAccount', 'lastIndex'] });
  if (!source) return pool.findOne({ where: { invoice: { $null: true } }, orderBy: { id: 'asc' } });
  const account = strapi.service('admin::encryption').decrypt(source.sealedAccount);
  if (!account) throw new errors.ApplicationError('Не удалось открыть настройки тестового кошелька.');
  for (let i = source.lastIndex + 1; i <= maxIndex; i++) {
    const { address } = await deriveNileAddress(account, i);
    const prior = await pool.findOne({ where: { address } });
    if (prior?.invoice) continue;
    if (
      address === token ||
      (await strapi.db.query(treasury).count({ where: { publicAddress: address } }))
    )
      throw new errors.ValidationError(
        'Адрес тестового аккаунта совпал с защищённым адресом. Проверьте настройки.'
      );
    const receiver = prior
      ? await pool.update({ where: { id: prior.id }, data: { childIndex: i } })
      : await pool.create({
          data: { documentId: randomUUID().replaceAll('-', ''), address, childIndex: i },
        });
    const updated = await store.updateMany({
      where: { id: source.id, lastIndex: source.lastIndex },
      data: { lastIndex: i },
    });
    if (updated.count !== 1) throw new errors.ApplicationError('Повторите выдачу адреса.');
    return receiver;
  }
  throw new errors.ValidationError('Диапазон адресов этого аккаунта исчерпан.');
}

// The change branch is disjoint from every per-invoice receiving address (branch zero).
export async function nileCollectionAddress(strapi:Core.Strapi) {
  const source=await strapi.db.query(sourceId).findOne({where:{scope},select:['sealedAccount','sealedEntropy']});
  if(!source?.sealedEntropy)return null;
  const xpub=strapi.service('admin::encryption').decrypt(source.sealedAccount);
  if(!xpub)throw new Error('Nile account unavailable');
  return (await deriveNileAddress(xpub,0,1)).address;
}
