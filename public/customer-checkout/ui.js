'use strict';
const $ = (id) => document.getElementById(id);
const order = $('order'),
  fields = order.elements,
  api = '/dashboard/payment-lab/api/';
const params = new URLSearchParams(location.search);
let token,
  current,
  nonce,
  refreshTask,
  clock,
  poll,
  generation = 0;
const money = (cents) => (Number(cents) / 100).toFixed(2) + ' USDT';
const say = (text) => {
  $('message').textContent = text;
};
async function refresh() {
  if (!refreshTask)
    refreshTask = (async () => {
      const r = await fetch('https://api.surf.cards/api/auth/refresh', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      if (!r.ok) {
        if ([400, 401, 403].includes(r.status)) {
          signedOut();
          throw Error('Please sign in to use your invoices.');
        }
        throw Error(
          'The account service is temporarily unavailable. Reload to retry.',
        );
      }
      const data = await r.json();
      if (!data.jwt) throw Error('Could not restore your session.');
      token = data.jwt;
    })().finally(() => {
      refreshTask = null;
    });
  return refreshTask;
}
function signedOut() {
  generation++;
  token = null;
  current = null;
  clearInterval(clock);
  clearTimeout(poll);
  for (const id of ['shop', 'history', 'invoice', 'customer-id']) $(id).hidden = true;
  $('sales').replaceChildren();
  $('destination').value = '';
  $('qr').removeAttribute('src');
  $('signin').hidden = false;
}
$('signin').querySelector('a').onclick = () => {
  sessionStorage.setItem('surf.returnToLab', '1');
};
async function call(action, data = {}, retry = true) {
  if (!token) await refresh();
  const r = await fetch(api + action, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token,
    },
    body: JSON.stringify(data),
  });
  if (r.status === 401 && retry) {
    await refresh();
    return call(action, data, false);
  }
  if (r.status === 401) signedOut();
  if (!r.ok)
    throw Error(
      r.status === 422
        ? 'This invoice is unavailable or has expired.'
        : r.status === 429
          ? 'Too many requests. Please wait a minute.'
          : r.status === 401
            ? 'Please sign in again.'
            : 'Could not load the invoice. Please retry.',
    );
  return r.json();
}
function status(row) {
  return row.paidAt
    ? 'Paid · Active'
    : Date.parse(row.expiresAt) <= Date.now()
      ? 'Expired or awaiting final check'
      : 'Awaiting payment';
}
async function list() {
  const { sales, catalog, customerId, cardholderEmail } = await call('list');
  $('customer-id').textContent = [cardholderEmail, 'Customer ID · ' + customerId].filter(Boolean).join(' · ');
  $('customer-id').hidden=!customerId;
  const previous = fields.product.value;
  fields.product.replaceChildren(
    ...catalog.map(
      (p) =>
        new Option(p.name + ' · $' + Number(p.priceUsd).toFixed(2), p.slug),
    ),
  );
  if (catalog.some((p) => p.slug === previous)) fields.product.value = previous;
  $('sales').replaceChildren(
    ...sales.map((s) => {
      const li = document.createElement('li'),
        button = document.createElement('button');
      button.type = 'button';
      button.textContent = [
        s.productName,
        money(s.totalCents),
        s.checkoutMode === 'tron_nile' ? 'TRON Nile' : 'Simulation',
        status(s),
      ].join(' · ');
      button.onclick = () => view(s.reference);
      li.append(button);
      return li;
    }),
  );
  if (!sales.length) $('sales').textContent = 'No test invoices yet.';
  $('shop').hidden = $('history').hidden = false;
  $('signin').hidden = true;
}
function show(d) {
  current = d;
  clearInterval(clock);
  clearTimeout(poll);
  $('invoice').hidden = false;
  $('card').textContent = d.productName + ' × ' + d.quantity;
  $('amount').textContent = money(d.totalCents);
  $('ref').textContent = d.invoiceCode;
  const sim = d.mode === 'simulation';
  $('status').textContent = {
    paid: 'Paid · Active (test card)',
    expired: 'Invoice expired',
    checking: 'Checking final Nile blocks',
    awaiting: sim
      ? 'Awaiting simulated payment'
      : 'Awaiting a confirmed TRON Nile transfer',
  }[d.state];
  const receipt = d.receipt;
  $('payment-receipt').hidden = !receipt;
  $('receipt-detail').textContent = receipt
    ? money(receipt.amountCents) + ' · Simulated card issuance payment · ' + new Date(receipt.receivedAt).toLocaleString()
    : '';
  $('receipt-ref').textContent = receipt ? receipt.reference : '';
  $('receiver').hidden = !d.address;
  $('pay').hidden = !sim || d.state !== 'awaiting';
  $('destination-label').textContent = sim
    ? 'Test reference · no funds can be sent here'
    : 'TRON Nile receiving address · test USDT only';
  $('destination').value = d.address || '';
  if (d.qr) $('qr').src = d.qr;
  else $('qr').removeAttribute('src');
  if (d.state === 'awaiting') {
    const end = Date.parse(d.expiresAt),
      offset = Date.parse(d.serverTime) - Date.now();
    function tick() {
      const s = Math.max(0, Math.ceil((end - Date.now() - offset) / 1000));
      $('expiry').textContent =
        'Expires in ' +
        Math.floor(s / 3600) +
        'h ' +
        (Math.floor(s / 60) % 60) +
        'm ' +
        (s % 60) +
        's';
      if (s === 0) {
        clearInterval(clock);
        view(d.reference);
      }
    }
    clock = setInterval(tick, 1000);
    tick();
  }
  if (!sim && ['awaiting', 'checking'].includes(d.state))
    poll = setTimeout(() => view(d.reference), 30000);
}
async function view(reference) {
  const n = ++generation;
  clearTimeout(poll);
  try {
    const d = await call('view', { reference });
    if (generation !== n) return;
    show(d);
    if (d.state === 'paid') await list();
  } catch (e) {
    say(e.message);
    if (current?.reference === reference && !$('invoice').hidden)
      poll = setTimeout(() => view(reference), 30000);
  }
}
order.onchange = () => {
  nonce = null;
  sessionStorage.removeItem('surf.newCardInvoice');
};
order.onsubmit = async (e) => {
  e.preventDefault();
  const button = order.querySelector('button');
  button.disabled = true;
  nonce ||= crypto.randomUUID().replaceAll('-', '');
  sessionStorage.setItem(
    'surf.newCardInvoice',
    JSON.stringify({
      slug: fields.product.value,
      quantity: Number(fields.quantity.value),
      mode: fields.mode.value,
      nonce,
    }),
  );
  clearTimeout(poll);
  const n = ++generation;
  try {
    const d = await call(
      fields.mode.value === 'tron_nile' ? 'nile' : 'create',
      {
        slug: fields.product.value,
        quantity: Number(fields.quantity.value),
        nonce,
      },
    );
    if (n !== generation) return;
    nonce = null;
    sessionStorage.removeItem('surf.newCardInvoice');
    show(d);
    history.replaceState(
      null,
      '',
      '?invoice=' + encodeURIComponent(d.reference),
    );
    say('Test invoice created.');
    await list();
  } catch (err) {
    say(err.message);
  } finally {
    button.disabled = false;
  }
};
$('pay').onclick = async () => {
  const d = current,
    n = ++generation;
  $('pay').disabled = true;
  try {
    const paid = await call('simulate', { reference: d.reference });
    if (n !== generation) return;
    show(paid);
    await list();
    say('Your test card is active. A confirmation email will be sent to your verified address.');
  } catch (e) {
    say(e.message);
  } finally {
    $('pay').disabled = false;
  }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('destination').value);
    say('Copied.');
  } catch {
    $('destination').select();
    say('Select and copy the destination.');
  }
};
(async () => {
  try {
    await list();
    say('');
    if (params.has('invoice')) return view(params.get('invoice'));
    if (
      [...fields.product.options].some((o) => o.value === params.get('product'))
    )
      fields.product.value = params.get('product');
    const qty = Number(params.get('quantity'));
    if (Number.isInteger(qty) && qty >= 1 && qty <= 100)
      fields.quantity.value = qty;
    if (params.get('mode') === 'tron_nile') fields.mode.value = 'tron_nile';
    const saved = JSON.parse(
      sessionStorage.getItem('surf.newCardInvoice') || 'null',
    );
    if (
      saved &&
      /^[a-f0-9]{32}$/.test(saved.nonce) &&
      [...fields.product.options].some((p) => p.value === saved.slug) &&
      ['simulation', 'tron_nile'].includes(saved.mode) &&
      Number.isInteger(saved.quantity) &&
      saved.quantity >= 1 &&
      saved.quantity <= 100
    ) {
      fields.product.value = saved.slug;
      fields.quantity.value = saved.quantity;
      fields.mode.value = saved.mode;
      nonce = saved.nonce;
      if (
        params.get('product') === saved.slug &&
        params.get('mode') === saved.mode &&
        Number(params.get('quantity')) === saved.quantity
      )
        order.requestSubmit();
    }
  } catch (e) {
    say(e.message);
  }
})();
window.addEventListener('pageshow', (e) => {
  if (e.persisted) location.reload();
});
