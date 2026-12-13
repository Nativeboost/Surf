// Offline operator CLI. The server only receives the resulting account xpub.
const { initWasm } = require('@trustwallet/wallet-core');
const { readFileSync, writeFileSync } = require('node:fs');
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { isAbsolute } = require('node:path');

async function password(creating) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw Error('Run in a private interactive terminal.');
  const silent = new Writable({write(_chunk, _encoding, done) { done(); }});
  const rl = createInterface({input:process.stdin,output:silent,terminal:true,historySize:0});
  const ask = async prompt => {
    process.stderr.write(prompt);
    try { return await rl.question(''); } finally { process.stderr.write('\n'); }
  };
  try {
    const value = await ask('Keystore password (hidden): ');
    if (!value || (creating && value.length < 16)) throw Error('Use a password of at least 16 characters for a new account.');
    if (creating && value !== await ask('Repeat password: ')) throw Error('Passwords differ.');
    return Buffer.from(value);
  } finally { rl.close(); }
}

async function openReceivingAccount(mode,path,pass) {
  const core = await initWasm();
  let created, key, wallet;
  try {
    if (mode === 'create') {
      created = core.StoredKey.createLevelAndEncryption('Surf TRON receiving account',pass,
        core.StoredKeyEncryptionLevel.standard,core.StoredKeyEncryption.aes256Ctr);
      const backup = created.exportJSON();
      if (!backup) throw Error('Could not export encrypted backup.');
      writeFileSync(path,backup,{flag:'wx',mode:0o600,flush:true});
    }
    key = core.StoredKey.importJSON(readFileSync(path));
    if (!key?.isMnemonic()) throw Error('Invalid HD keystore.');
    wallet = key.wallet(pass);
    if (!wallet) throw Error('Could not unlock keystore.');
    const xpub = wallet.getExtendedPublicKey(core.Purpose.bip44,core.CoinType.tron,core.HDVersion.xpub);
    const address = wallet.getAddressForCoin(core.CoinType.tron);
    if (!address || !xpub?.startsWith('xpub')) throw Error('Could not derive TRON receiving account.');
    return {accountPath:"m/44'/195'/0'",xpub,firstAddress:address};
  } finally {
    wallet?.delete(); key?.delete(); created?.delete(); pass.fill(0);
  }
}

if (require.main === module) (async () => {
  const [mode,path] = process.argv.slice(2);
  if (!['create','verify'].includes(mode) || !path || !isAbsolute(path) || process.argv.length !== 4)
    throw Error('Usage: node scripts/tron-receiving-account.cjs create|verify /absolute/offline/backup.json');
  const result = await openReceivingAccount(mode,path,await password(mode==='create'));
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
})().catch(error => { process.stderr.write((error.message || 'Keystore operation failed.')+'\n'); process.exitCode=1; });

module.exports = {openReceivingAccount};
