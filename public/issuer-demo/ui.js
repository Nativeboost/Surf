'use strict';
(() => {
  const el = (id) => document.getElementById(id);
  const money = (n) =>
    new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(n);
  const key = 'surf.issuer-demo.v1',
    writes = new Set(['issue', 'fund', 'freeze', 'unfreeze', 'close']);
  const dialog = el('editor');
  let history = [],
    selected = 'demo-6048',
    cards = [],
    rates = {},
    busy = false,
    mode = '',
    revealed = false;
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved && Array.isArray(saved.history) && saved.history.length <= 48) {
      history = saved.history;
      selected = saved.selected;
    }
  } catch {}
  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify({ history, selected }));
    } catch {}
  }
  function card() {
    return cards.find((c) => c.id === selected);
  }
  async function run(action, reset = false) {
    if (busy) return;
    busy = true;
    el('apply').disabled = true;
    try {
      const past = reset ? [] : history;
      const reply = await fetch('/dashboard/issuer-demo/run', {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ history: past, action }),
        signal: AbortSignal.timeout(60000),
      });
      if (reply.status === 429)
        throw Error('Too many requests. Try again in one minute.');
      const packet = await reply.json();
      if (!reply.ok || packet.source !== 'demo')
        throw Error(
          packet.error || 'The demo service is temporarily unavailable.'
        );
      if (reset) {
        history = [];
        selected = 'demo-6048';
        revealed = false;
      }
      if (writes.has(action.op)) history = [...past, action];
      cards = packet.cards;
      rates = packet.rates;
      if (action.op === 'issue') selected = cards[cards.length - 1].id;
      if (!card()) selected = cards[0]?.id;
      save();
      render();
      return packet;
    } catch (error) {
      (dialog.open ? el('form-error') : el('status')).textContent =
        error.message || 'Unable to load the demo.';
      return null;
    } finally {
      busy = false;
      el('apply').disabled = false;
    }
  }
  function render() {
    el('balance').textContent = money(
      cards.reduce((s, c) => s + c.cents, 0) / 100
    );
    el('count').textContent =
      cards.filter((c) => c.status !== 'terminated').length + ' open cards';
    const list = el('cards');
    list.replaceChildren();
    for (const c of cards) {
      const button = document.createElement('button'),
        meta = document.createElement('small');
      button.type = 'button';
      button.textContent = c.name;
      button.setAttribute('aria-pressed', String(c.id === selected));
      meta.textContent =
        '•••• ' + c.last4 + ' · ' + c.status + ' · ' + money(c.cents / 100);
      button.append(meta);
      button.onclick = () => {
        if (busy) return;
        selected = c.id;
        revealed = false;
        save();
        el('status').textContent = '';
        render();
      };
      list.append(button);
    }
    const c = card();
    el('detail').hidden = !c;
    if (!c) return;
    el('title').textContent = c.name;
    el('card-status').textContent = c.status;
    el('available').textContent = money(c.cents / 100) + ' available';
    const closed = c.status === 'terminated';
    el('freeze').textContent =
      c.status === 'frozen' ? 'Unfreeze card' : 'Freeze card';
    el('freeze').disabled = closed;
    document.querySelector('[data-action=close]').disabled = closed;
    document.querySelector('[data-action=fund]').disabled =
      c.status !== 'active';
    el('show').disabled = closed;
    if (!revealed) {
      el('show').textContent = 'Show';
      el('requisites').textContent = '•••• •••• •••• ' + c.last4;
    }
    el('fees').textContent = 'Top up fee · ' + rates[c.product] / 100 + '%';
    el('wallet-support').textContent =
      c.product === 'apple'
        ? 'Wallet-compatible demo BIN'
        : 'This demo BIN has no wallet support';
    el('wallet').disabled = closed || c.product !== 'apple';
  }
  function form(op) {
    mode = op;
    el('form-error').textContent = '';
    el('quote').textContent = '';
    const usesAmount = op === 'issue' || op === 'fund';
    el('amount-field').hidden = !usesAmount;
    el('amount').required = usesAmount;
    el('amount').disabled = !usesAmount;
    el('amount').min = op === 'issue' ? '50' : '0.01';
    el('amount').value = op === 'issue' ? '50' : '1000';
    el('product-field').hidden = op !== 'issue';
    el('form-title').textContent = {
      issue: 'Issue a demo card',
      fund: 'Top up',
      close: 'Deactivate this demo card',
    }[op];
    el('description').textContent =
      op === 'issue'
        ? 'Initial load starts at $50. The demo issuer charges $1 for issuance.'
        : op === 'fund'
          ? 'Enter the incoming amount in test USDT.'
          : 'The remaining demo balance returns to the issuer wallet. This card will close.';
    el('apply').textContent =
      op === 'close' ? 'Confirm deactivation' : 'Confirm';
    updateQuote();
    dialog.showModal();
  }
  function updateQuote() {
    if (mode !== 'fund') return;
    const gross = Math.round(Number(el('amount').value) * 100),
      fee = Math.floor((gross * rates[card().product] + 5000) / 10000);
    el('quote').textContent =
      Number.isSafeInteger(gross) && gross > 0
        ? 'Card receives ' +
          money((gross - fee) / 100) +
          ' · fee ' +
          money(fee / 100)
        : '';
  }
  el('amount').oninput = updateQuote;
  el('dismiss').onclick = () => {
    if (!busy) dialog.close();
  };
  dialog.addEventListener('cancel', (e) => {
    if (busy) e.preventDefault();
  });
  el('form').onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    const action =
      mode === 'issue'
        ? { op: mode, amount: el('amount').value, product: el('product').value }
        : mode === 'fund'
          ? { op: mode, cardId: selected, amount: el('amount').value }
          : { op: mode, cardId: selected };
    revealed = false;
    const packet = await run(action);
    if (!packet) return;
    dialog.close();
    el('status').textContent =
      mode === 'fund'
        ? 'Demo card credited ' + money(packet.quote.card) + '.'
        : mode === 'issue'
          ? 'Demo card issued.'
          : 'Demo card closed.';
  };
  document.addEventListener('click', async (event) => {
    const op = event.target.closest('[data-action]')?.dataset.action;
    if (!op || busy || !cards.length) return;
    if (['fund', 'issue', 'close'].includes(op)) {
      form(op);
      return;
    }
    if (op === 'wallet') {
      el('status').textContent =
        'Wallet provisioning codes require a separate issuer integration. The 3-D Secure service handles purchases.';
      return;
    }
    if (op === 'details' && revealed) {
      revealed = false;
      render();
      return;
    }
    const action = {
      op: op === 'freeze' && card().status === 'frozen' ? 'unfreeze' : op,
      cardId: selected,
    };
    const packet = await run(action);
    if (!packet) return;
    const data = packet.response;
    if (op === 'details') {
      revealed = true;
      el('requisites').textContent =
        data.pan +
        ' · ' +
        data.exp_month +
        '/' +
        data.exp_year +
        ' · CVV ' +
        data.cvv;
      el('show').textContent = 'Hide';
    } else if (op === 'transactions') {
      el('status').textContent = data.data.length
        ? data.data
            .map(
              (row) =>
                row.merchant.name + ' · ' + row.type + ' · ' + money(row.amount)
            )
            .join('\n')
        : 'No matching demo transactions.';
    } else if (op === 'threeDS') {
      el('status').textContent = data.data.length
        ? data.data
            .map(
              (row) =>
                row.merchant +
                ' · ' +
                money(row.amount) +
                ' · test code ' +
                row.otp
            )
            .join('\n')
        : 'No pending 3-D Secure challenges for this card.';
    } else el('status').textContent = 'Demo card is ' + card().status + '.';
  });
  el('reset').onclick = async () => {
    if (await run({ op: 'cards' }, true))
      el('status').textContent = 'Demo reset.';
  };
  run({ op: 'cards' }).then((packet) => {
    if (packet) el('status').textContent = '';
  });
})();
