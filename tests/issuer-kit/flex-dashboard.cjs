// No browser, network or credentials. Execute the shipped template against a
// small DOM substitute, exercising only the file:// code path.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { runInNewContext } = require('node:vm');
const html = readFileSync(join(__dirname, '../../cloudflare/izipay-dashboard.html'), 'utf8');

async function boot() {
  const elements = {};
  const downloads = [];
  let calls = 0;
  class Element {
    constructor(name, value = '') {
      this.name = name;
      this.value = value;
      this.events = {};
      this.children = [];
    }
    addEventListener(name, callback) { this.events[name] = callback; }
    replaceChildren(...nodes) {
      this.children = nodes;
      if (this.name === 'card') this.value = nodes[0].value;
    }
    querySelector() { return this.button ??= new Element('button'); }
    add(node) { this.children.push(node); }
    append(...nodes) { this.children.push(...nodes); }
    click() { downloads.push(JSON.parse(this.href)); }
  }
  for (const [, id] of html.matchAll(/ id="([^"]+)"/g)) elements[id] = new Element(id);
  const app = runInNewContext(html.split('<script nonce="__NONCE__">')[1].split('</script>')[0] +
    ';({submit,selection,parseStaging})', {
    location: { protocol: 'file:' },
    document: {
      getElementById: id => elements[id], querySelectorAll: () => [],
      createElement: name => new Element(name), createTextNode: String,
    },
    Option: Element, fetch: () => { calls++; }, setTimeout() {}, clearTimeout() {},
    URL: { createObjectURL: blob => blob.str },
    Blob: class { constructor(parts) { this.str = parts[0]; } },
  });
  await Promise.resolve();
  return { ...app, elements, downloads, calls: () => calls };
}
const cardId = 'card_test_example';
const items = [
  {id: 2, operation: 'fund', status: 'credited', grossCents: 1000, netCents: 770, cardId,
    event: 'topup.completed', eventId: 'evt_demo2', last4: null},
  {id: 1, operation: 'issue', status: 'issued', cardId, last4: '0001',
    event: 'card.issued', eventId: 'evt_demo1'},
];
test('rehearsal goes from order to verified purchase with no requests', async () => {
  const { elements: el, submit, selection, downloads, calls } = await boot();
  assert.equal(el.buy.disabled, true);
  await submit({op:'issue', product:'virtual-card'});
  const cardId = selection().order.cardId;
  await submit({op:'fund', cardId, grossCents:1000});
  assert.equal(el.buy.disabled, false);
  await submit({op:'purchase', cardId});
  assert.equal(selection().purchase.state, 'pending');
  assert.equal(el.practice.hidden, true);
  await submit({op:'verify', cardId});
  assert.equal(selection().purchase.state, 'settled');
  assert.equal(el.buy.disabled, true);
  el.export.events.click();
  el.training.events.click();
  assert.equal(downloads[0].source, 'synthetic');
  assert.equal(downloads[1].orders[0].verifiedBalanceCents, 670);
  assert.equal(JSON.stringify(downloads).includes('card_test_'), false);
  assert.equal(calls(), 0);
});
test('legacy file remains read-only and never turns an unknown balance into zero', async () => {
  const { elements: el, submit, selection, downloads, calls } = await boot();
  el.file.files = [{size:1000, text:async () => JSON.stringify({items})}];
  await el.file.events.change();
  assert.equal(selection().funding.netCents, 770);
  assert.equal(el.buy.disabled, true);
  assert.equal(el.balance.textContent, '');
  assert.equal(JSON.stringify(selection()).includes(cardId), false);
  assert.equal(JSON.stringify(selection()).includes('evt_demo'), false);
  await submit({op:'purchase',cardId});
  assert.equal(selection().purchase, undefined);
  el.export.events.click();
  el.training.events.click();
  assert.equal(downloads.length, 0);
  assert.equal(calls(), 0);
});
test('reject ambiguous rows, invalid money and non-sandbox identifiers', async () => {
  const { parseStaging } = await boot();
  for (const patch of [{cardId:'card_wrong'}, {eventId:'evt_demo1'}, {id:1},
    {netCents:1001}, {grossCents:1.1}, {unexpected:true}, {last4:'wrong'}]) {
    assert.throws(() => parseStaging({items:[{...items[0],...patch}, items[1]]}));
  }
  assert.throws(() => parseStaging({items, environment:'live'}));
});
