'use strict';
(() => {
  const el = id => document.getElementById(id);
  const token = location.hash.slice(1);
  const networks = { TRON_NILE:'TRC-20 · TRON Nile testnet', TRON:'TRC20 · Tron', ETHEREUM:'ERC20 · Ethereum', BNB:'BEP20 · BNB Smart Chain', ARBITRUM:'USDT0 · Arbitrum One', SOLANA:'SPL · Solana' };
  let invoice, timer, clockOffset = 0;
  function notice(message) {
    el('notice').textContent = message;
    el('notice').hidden = !message;
  }
  function remaining() {
    if (!invoice?.expiresAt) return Infinity;
    return Date.parse(invoice.expiresAt) - (Date.now() + clockOffset);
  }
  function tick() {
    if (invoice?.state !== 'awaiting') return;
    const left = remaining();
    const seconds = Math.ceil(Math.max(left,0)/1000);
    el('time').textContent = Number.isFinite(left)
      ? [Math.floor(seconds/3600), Math.floor(seconds/60)%60, seconds%60].map(v => String(v).padStart(2,'0')).join(':')
      : 'No expiry';
    if (left <= 0) { el('instructions').hidden = true; el('status').textContent = 'Checking invoice expiry…'; }
  }
  function render(data) {
    invoice = data;
    clockOffset = Date.parse(data.serverTime) - Date.now();
    const usd = (data.totalCents / 100).toFixed(2);
    const waiting = data.state === 'awaiting', paid = data.state === 'paid';
    el('details').hidden = false;
    el('product').textContent = data.productName;
    el('invoice-code').textContent = data.invoiceCode;
    el('quantity').textContent = 'Virtual card · ' + data.quantity + (data.quantity === 1 ? ' card' : ' cards');
    el('price').textContent = '$' + usd;
    const nile = data.network === 'TRON_NILE';
    el('hint').textContent = nile ? 'TRON Nile testnet only. Send Nile faucet USDT to this address. Mainnet funds cannot pay this invoice.' : 'This QR and address are for a simulation. Do not send cryptocurrency.';
    el('network').textContent = networks[data.network];
    el('headline').textContent = waiting ? usd + ' USDT' : paid ? 'Active' : data.state === 'checking' ? 'Checking confirmations' : 'Invoice expired';
    el('status').textContent = waiting ? 'Awaiting payment confirmation' :
      data.state === 'checking' ? 'The payment window has closed. Checking finalized TRON Nile blocks for your transfer.' : paid ? 'Test payment confirmed. Your sandbox card is active.' : 'Request a new test invoice to continue.';
    el('instructions').hidden = !waiting;
    el('finished').hidden = waiting;
    el('step-payment').textContent = paid ? '03 Done' : '03 Payment';
    el('address').value = waiting ? data.address : '';
    el('amount').textContent = usd + ' USDT';
    if (waiting && data.qr) el('qr').src = data.qr;
    if (!waiting) el('qr').removeAttribute('src');
    tick();
  }
  async function refresh() {
    let retry = true;
    try {
      const response = await fetch('./invoice' + (invoice ? '?status=1' : ''), {
        headers: { Authorization: 'Bearer ' + token }, credentials: 'omit', cache:'no-store',
        signal: AbortSignal.timeout(15000),
      });
      if (response.status === 404 || response.status === 401) {
        retry = false; el('details').hidden = true; notice('This test invoice link is invalid. Request a new link from the operator.'); return;
      }
      if (!response.ok) throw new Error();
      const data = await response.json();
      notice(''); render(data);
      retry = data.state === 'awaiting' || data.state === 'checking';
    } catch {
      notice('Unable to check payment status. Reconnecting…');
    } finally {
      el('loading').hidden = true;
      if (retry) timer = setTimeout(refresh, 4000);
    }
  }
  el('copy').addEventListener('click', async () => {
    if (invoice?.state !== 'awaiting' || remaining() <= 0) return;
    try { await navigator.clipboard.writeText(invoice.address); el('copy').textContent='Copied'; }
    catch { el('address').select(); notice('Select and copy the test address.'); }
  });
  if (!/^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) {
    el('loading').hidden = true; notice('Open the test invoice link issued in Strapi.');
    return;
  }
  const clock = setInterval(tick,1000);
  addEventListener('pagehide', () => { clearInterval(clock); clearTimeout(timer); }, {once:true});
  addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  addEventListener('hashchange', () => location.reload());
  refresh();
})();
