import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Core } from '@strapi/strapi';
import { errors } from '@strapi/utils';
import { walletCore } from './network';
import { validateReceivingPool } from './custody';

interface ManagedWallet {
  backup:string; passwordCheck:string; signerBackup?:string; signerPassword?:string; xpub:string; firstAddress:string;
  addresses:Record<string,string>; treasury:string; verified:boolean; feeLimit:number;
}
const settings=(app:Core.Strapi)=>app.store({type:'core',name:'surf-mainnet-receiving'});
const key='wallet-v1';
function backupPasswordCheck(app:Core.Strapi, address:string, password:Buffer) {
  return createHmac('sha256',app.config.get<string[]>('server.app.keys')[0])
    .update('surf-wallet-verify-v1:'+address+'\0').update(password).digest();
}
async function managedWallet(app:Core.Strapi) {
  return await settings(app).get({key}) as ManagedWallet|null;
}

export async function receivingConfig(app:Core.Strapi, receiptOnly = false) {
  const row=await managedWallet(app);
  const config=row ? row.verified && {xpub:row.xpub,treasury:row.treasury} :
    {xpub:process.env.SURF_TRON_ACCOUNT_XPUB,treasury:process.env.SURF_TRON_TREASURY_ADDRESS};
  if(!config || !config.xpub?.startsWith('xpub') || !config.treasury || !process.env.TATUM_API_KEY) return null;
  const registered=await app.db.query('api::treasury-wallet.treasury-wallet').count({where:{
    network:'TRON',asset:'USDT',publicAddress:config.treasury,active:true,addressSource:'trust_wallet'}});
  if (!registered) return null;
  // A verified, backed-up Surf wallet can receive without an online sweep key.
  // An external xpub alone is insufficient proof of custody.
  if (row && receiptOnly && row.backup) return {xpub:config.xpub,treasury:config.treasury};
  if (row) {
    if (!row.signerBackup || !row.signerPassword || !row.feeLimit) return null;
  } else {
    const limit = Number(process.env.SURF_TRON_FEE_LIMIT_SUN);
    if (!process.env.SURF_TRON_RECEIVING_KEYSTORE || !process.env.SURF_TRON_KEYSTORE_PASSWORD ||
        !Number.isSafeInteger(limit) || limit <= 0 || limit > 100_000_000) return null;
  }
  return {xpub:config.xpub,treasury:config.treasury};
}

export async function collectionSigner(app:Core.Strapi,treasury:string) {
  const row=await managedWallet(app);
  if(row) {
    if (!row.verified || treasury!==row.treasury || !row.feeLimit || !row.signerBackup || !row.signerPassword) return null;
    const password=app.service('admin::encryption').decrypt(row.signerPassword);
    if(!password) throw Error('Receiving signer unavailable');
    return {backup:Buffer.from(row.signerBackup,'base64'),password:Buffer.from(password),feeLimit:row.feeLimit};
  }
  const feeLimit=Number(process.env.SURF_TRON_FEE_LIMIT_SUN);
  if(treasury!==process.env.SURF_TRON_TREASURY_ADDRESS || !process.env.SURF_TRON_RECEIVING_KEYSTORE ||
    !process.env.SURF_TRON_KEYSTORE_PASSWORD || !Number.isSafeInteger(feeLimit) || feeLimit<=0 || feeLimit>100_000_000) return null;
  return {backup:Buffer.from(process.env.SURF_TRON_RECEIVING_KEYSTORE,'base64'),password:Buffer.from(process.env.SURF_TRON_KEYSTORE_PASSWORD),feeLimit};
}

export async function walletStatus(app:Core.Strapi) {
  const row=await managedWallet(app);
  return {configured:Boolean(row),verified:row?.verified ?? false,addresses:row?.addresses,treasury:row?.treasury,
    feeLimit:row?.feeLimit,readerConfigured:Boolean(process.env.TATUM_API_KEY)};
}

export async function setupReceivingWallet(app:Core.Strapi,action:string,input:Record<string,unknown>) {
  return app.db.transaction(async ({trx})=>{
    if(app.db.dialect.client==='postgres') await trx.raw('SELECT pg_advisory_xact_lock(1735082345,0)');
    const existing=await managedWallet(app);
    if(action==='backup' && existing) return {backup:existing.backup};
    if(typeof input.password!=='string' || input.password.length<16 || input.password.length>256)
      throw new errors.ValidationError('Введите пароль резервной копии длиной от 16 до 256 символов.');
    const pass=Buffer.from(input.password);
    const core=await walletCore();
    let stored, wallet, signingKey;
    try {
      if(action==='verify' && existing && typeof input.backup==='string') {
        const backup=Buffer.from(input.backup,'base64');
        if(createHash('sha256').update(backup).digest('hex')!==createHash('sha256').update(Buffer.from(existing.backup,'base64')).digest('hex'))
          throw new errors.ValidationError('Файл не совпадает с резервной копией этого кошелька.');
        // Reject incorrect passwords before invoking the non-recoverable WASM decryption path.
        if(!timingSafeEqual(backupPasswordCheck(app,existing.firstAddress,pass),Buffer.from(existing.passwordCheck,'hex')))
          throw new errors.ValidationError('Не удалось открыть резервную копию.');
        stored=core.StoredKey.importJSON(backup);wallet=stored?.wallet(pass);
        if(wallet?.getAddressForCoin(core.CoinType.tron)!==existing.firstAddress) throw new errors.ValidationError('Не удалось проверить адрес.');
        await settings(app).set({key,value:{...existing,verified:true}});
        return {verified:true};
      }
      if(action!=='create' || existing || typeof input.treasury!=='string' || typeof input.feeLimit!=='number' ||
        !Number.isSafeInteger(input.feeLimit) || input.feeLimit<0 || input.feeLimit>100_000_000)
        throw new errors.ValidationError('Проверьте настройки. Существующий кошелёк можно скачать повторно.');
      if(process.env.SURF_TRON_ACCOUNT_XPUB) throw new errors.ValidationError('Уже настроен внешний адресный аккаунт.');
      await validateReceivingPool({network:'TRON',asset:'USDT',publicAddress:input.treasury});
      const treasury=await app.db.query('api::treasury-wallet.treasury-wallet').findOne({where:{
        publicAddress:input.treasury,asset:'USDT',network:'TRON',active:true,addressSource:'trust_wallet'}});
      if(!treasury) throw new errors.ValidationError('Сначала сохраните адрес казначейства в Finance → Receiving addresses.');
      stored=core.StoredKey.createLevelAndEncryption('Surf invoice receiver',pass,core.StoredKeyEncryptionLevel.standard,core.StoredKeyEncryption.aes256Ctr);
      wallet=stored.wallet(pass);
      const xpub=wallet?.getExtendedPublicKey(core.Purpose.bip44,core.CoinType.tron,core.HDVersion.xpub);
      const firstAddress=wallet?.getAddressForCoin(core.CoinType.tron),eth=wallet?.getAddressForCoin(core.CoinType.ethereum);
      const sol=wallet?.getAddressForCoin(core.CoinType.solana);
      const encoded=stored.exportJSON();
      if(!wallet || !xpub || !firstAddress || !sol || !eth || !encoded) throw Error('Wallet creation failed');
      const backup=Buffer.from(encoded).toString('base64');
      let signerBackup:string|undefined, signerPassword:string|undefined;
      if(input.feeLimit>0) {
        const servicePass=Buffer.from(randomBytes(32).toString('base64'));
        try {
          signingKey=core.StoredKey.importHDWalletWithEncryption(wallet.mnemonic(),'Surf treasury collection',
            servicePass,core.CoinType.tron,core.StoredKeyEncryption.aes256Ctr);
          const bytes=signingKey?.exportJSON();
          signerPassword=app.service('admin::encryption').encrypt(servicePass.toString());
          if(!bytes || !signerPassword) throw Error('Protected signing key storage unavailable');
          signerBackup=Buffer.from(bytes).toString('base64');
        } finally {servicePass.fill(0);}
      }
      const passwordCheck=backupPasswordCheck(app,firstAddress,pass).toString('hex');
      await settings(app).set({key,value:{xpub,firstAddress,addresses:{TRON:firstAddress,ETHEREUM:eth,BNB:eth,ARBITRUM:eth,BASE:eth,SOLANA:sol},
        treasury:input.treasury,verified:false,backup,passwordCheck,signerBackup,signerPassword,feeLimit:input.feeLimit}});
      return {backup};
    } finally {signingKey?.delete();wallet?.delete();stored?.delete();pass.fill(0);}
  });
}
