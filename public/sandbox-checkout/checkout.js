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
      const response = await fetch('/dashboard/cards/pay-test/invoice' + (invoice ? '?status=1' : ''), {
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
  const signature = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.[A-Za-z0-9_-]{43}$/;
  const url = new URL(location.href);
  const dashboard = url.pathname === '/dashboard/cards' && url.searchParams.get('test') === 'nile';
  if (!signature.test(token)) {
    el('loading').hidden = true;
    if (!dashboard || (token && !/^request=[a-f0-9]{64}$/.test(token))) {
      notice('This invoice link is invalid. Open the original Surf Card link.'); return;
    }
    el('open-ticket').hidden = false;
    const product = url.searchParams.get('card');
    const quantity = Number(url.searchParams.get('quantity'));
    const selected = ['virtual-card','apple-google-pay'].includes(product) && Number.isInteger(quantity) && quantity >= 1 && quantity <= 100;
    if (selected) {
      el('ticket-form').hidden = true;
      let nonce = token.slice(8);
      if (!nonce) {
        nonce = Array.from(crypto.getRandomValues(new Uint8Array(32)), b=>b.toString(16).padStart(2,'0')).join('');
        url.hash = 'request=' + nonce;
        history.replaceState(null, '', url.href);
      }
      async function issue(cardholderEmail) {
        el('retry-order').hidden = true;
        notice('Preparing your TRON Nile test invoice…');
        try {
          const reply = await fetch('/dashboard/cards/pay-test/new', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({slug:product, quantity, nonce, cardholderEmail}), credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(90000),
          });
          const result = await reply.json();
          if (reply.status === 422) {
            el('cardholder-form').hidden = false;
            notice(result.code === 'invalid_email' ? 'Enter a valid email address.' : '');
            return;
          }
          if (!reply.ok) {
            if (result.code === 'wallet_pending') throw new Error('Surf’s TRON Nile test wallet is not connected yet. No receiving address has been issued.');
            if (reply.status === 429) throw new Error('Too many requests. Try again in one minute.');
            throw new Error('Your test invoice is temporarily unavailable. Try again.');
          }
          const issued = new URL(result.checkoutUrl);
          if (issued.origin !== 'https://surf.cards' || issued.pathname !== '/dashboard/cards' ||
              issued.searchParams.get('test') !== 'nile' || !signature.test(issued.hash.slice(1))) throw new Error('Unable to verify the invoice link.');
          history.replaceState(null, '', issued.pathname + issued.search + issued.hash);
          location.reload();
        } catch (e) {
          notice(e.name === 'TimeoutError' ? 'The test network is taking longer than expected. Try again.' : e.message);
          el('retry-order').hidden = false;
        }
      }
      el('cardholder-form').addEventListener('submit', async event => {
        event.preventDefault();
        const submit = el('cardholder-form').querySelector('button');
        if (submit.disabled) return;
        submit.disabled = true;
        try { await issue(el('cardholder-email').value.trim()); } finally { submit.disabled = false; }
      });
      el('retry-order').addEventListener('click', () => el('cardholder-form').hidden ? issue() : el('cardholder-form').requestSubmit());
      issue();
    } else {
      el('ticket-form').addEventListener('submit', event => {
        event.preventDefault();
        url.searchParams.set('card', el('test-card').value);
        url.searchParams.set('quantity', el('test-quantity').value);
        url.hash = '';
        location.assign(url.href);
      });
    }
    return;
  }
  const clock = setInterval(tick,1000);
  addEventListener('pagehide', () => { clearInterval(clock); clearTimeout(timer); }, {once:true});
  addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  addEventListener('hashchange', () => location.reload());
  refresh();
})();
