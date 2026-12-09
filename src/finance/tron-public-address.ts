import { errors } from '@strapi/utils';
import { walletCore } from './network';
const maxIndex = 0x7fffffff;

export function invalidAccount(): never {
  throw new errors.ValidationError(
    'Нужен расширенный публичный ключ TRON-аккаунта (xpub или tpub) на уровне account.'
  );
}

export async function deriveTronAddress(input: string, index: number, change: 0 | 1 = 0) {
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
