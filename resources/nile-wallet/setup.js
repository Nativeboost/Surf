'use strict';
// The pinned Emscripten loader asks fetch for wallet-core.wasm. Supply the bytes
// shipped in this document. The frame's CSP blocks all network connections.
async function embeddedWasm(resource) {
  const url = new URL(resource, location.href);
  if (!url.pathname.endsWith('/wallet-core.wasm')) throw new Error('Unknown resource');
  const bytes = Uint8Array.from(atob(document.getElementById('wasm').textContent), c => c.charCodeAt(0));
  return new Response(bytes, { headers: { 'Content-Type': 'application/wasm' } });
}
const loadCore = ((fetch) => {
  /* EMBED_WALLET_CORE */
  return Module;
})(embeddedWasm);

(async () => {
  const el = id => document.getElementById(id);
  const status = message => { el('status').textContent = message; };
  const error = message => { el('error').textContent = message; };
  if (parent === window || !isSecureContext) {
    status('Откройте настройку в защищённой админке Surf Card.');
    return;
  }
  const core = await loadCore();
  el('wasm').remove();
  const coin = core.CoinType.tron;
  const name = 'Surf Card TRON Nile';
  let downloadUrl;
  let createdId;
  function takePassword(id) {
    const input = el(id);
    const bytes = new TextEncoder().encode(input.value);
    input.value = '';
    return bytes;
  }
  el('generate').disabled = false;
  el('connect').disabled = false;
  status('');
  if (location.hash === '#restore') {
    el('new').hidden = true;
    el('recovery').open = true;
  }
  el('create').addEventListener('submit', event => {
    event.preventDefault();
    error('');
    const password = takePassword('new-password');
    const entropy = crypto.getRandomValues(new Uint8Array(32));
    let wallet, key;
    try {
      wallet = core.HDWallet.createWithEntropy(entropy, '');
      key = core.StoredKey.importHDWalletWithEncryption(wallet.mnemonic(), name, password, coin, core.StoredKeyEncryption.aes256Ctr);
      const backup = key.exportJSON();
      createdId = key.identifier();
      if (!backup || !createdId) throw new Error();
      downloadUrl = URL.createObjectURL(new Blob([backup], {type:'application/json'}));
      el('download').href = downloadUrl;
      el('create').hidden = true;
      el('generate').disabled = true;
      el('download-row').hidden = false;
      el('recovery').open = true;
      status('Кошелёк создан. Скачайте файл, затем откройте сохранённую копию в форме выше.');
    } catch {
      error('Не удалось создать зашифрованную копию. Повторите попытку.');
    } finally {
      password.fill(0); entropy.fill(0); key?.delete(); wallet?.delete();
    }
  });
  el('restore').addEventListener('submit', async event => {
    event.preventDefault();
    error('');
    const file = el('backup').files[0];
    if (!file || file.size > 32768) { error('Выберите файл кошелька Surf Card TRON Nile.'); return; }
    const password = takePassword('password');
    el('connect').disabled = true;
    let key, wallet;
    try {
      key = core.StoredKey.importJSON(new Uint8Array(await file.arrayBuffer()));
      if (!key || !key.isMnemonic() || key.name() !== name || (createdId && key.identifier() !== createdId)) throw new Error();
      wallet = key.wallet(password);
      if (!wallet) throw new Error();
      const account = wallet.getExtendedPublicKey(core.Purpose.bip44, coin, core.HDVersion.xpub);
      const firstAddress = wallet.getAddressForCoin(coin);
      const reference = key.identifier()?.toLowerCase();
      if (!account || !firstAddress || !reference) throw new Error();
      parent.postMessage({type:'surf-nile-public-account', account, firstAddress, reference}, new URL(location.href).origin);
      status('Копия открыта. Strapi проверяет первый счёт.');
    } catch {
      error('Копия не открылась. Проверьте выбранный файл и пароль.');
    } finally {
      password.fill(0); wallet?.delete(); key?.delete();
      el('connect').disabled = false;
    }
  });
  addEventListener('pagehide', () => { if (downloadUrl) URL.revokeObjectURL(downloadUrl); }, {once:true});
})().catch(() => {
  document.getElementById('status').textContent = 'Не удалось загрузить Trust Wallet Core. Обновите страницу.';
});
