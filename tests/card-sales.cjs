const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

module.exports = async function checkCardSales({ base, headers, mode, create }) {
  const root = base + '/surf-finance/sales';
  const post = (path, payload) =>
    fetch(root + path, { method: 'POST', headers, body: JSON.stringify(payload) });
  const board = async () => {
    const r = await fetch(root, { headers });
    assert.equal(r.status, 200);
    return r.json();
  };
  const newOrder = (network, customerRef = 'qa-a') => ({
    reference: randomUUID(),
    slug: 'virtual-card',
    quantity: 2,
    network,
    customerRef,
    cardholderEmail: customerRef + '@example.test',
  });
  const pay = (sale, overrides = {}) =>
    post('/test/' + sale.reference + '/confirm', {
      testDestination: sale.testDestination,
      network: sale.network,
      asset: 'USDT',
      totalCents: sale.totalCents,
      ...overrides,
    });
  if (mode === 'setup') {
    assert.equal((await fetch(root)).status, 401);
    assert.equal((await fetch(root + '/test', { method: 'POST' })).status, 401);
    assert.equal(
      (await post('/test', { ...newOrder('BNB'), slug: 'physical-crypto-card' })).status,
      400
    );
    assert.equal((await post('/test', { ...newOrder('ETHEREUM'), quantity: -1 })).status, 400);
    const products = await (
      await fetch(base + '/content-manager/collection-types/api::card-product.card-product', {
        headers,
      })
    ).json();
    const product = products.results.find((p) => p.slug === 'virtual-card');
    for (const [index, paymentStatus, productStatus, customerRef] of [
      [1, 'confirmed', 'issuer_pending', 'ci-same'],
      [2, 'confirmed', 'issuer_active', 'ci-same'],
      [3, 'pending', 'inactive', 'ci-unpaid'],
      [4, 'confirmed', 'sandbox_active', 'ci-demo'],
    ])
      await create('card-order', {
        orderRef: 'CI-SALES-' + index,
        customerRef,
        product: product.documentId,
        priceUsd: '49',
        paymentStatus,
        productStatus,
      });
    const data = await board();
    assert.deepEqual(
      new Set(data.networks),
      new Set(['ETHEREUM', 'BNB', 'ARBITRUM', 'SOLANA', 'TRON'])
    );
    assert.equal((await fetch(root+'/nile-receivers',{method:'POST'})).status,401);
    assert.equal((await fetch(base+'/internal-nile-scan',{method:'POST'})).status,404);
    assert.equal((await post('/nile-receivers',{address:data.nile.contract})).status,400);
    assert.equal((await post('/nile-receivers',{address:'TBXSw8fM4jpQkGc6zZjsVABFpVN7UvXPdV'})).status,400);
    // Base58Check encoding of 20 fixture bytes (0x33), no wallet key.
    const inputAddress = {address:'TEdvoHEatmDKvTh3o9vBRB9Vdtbhn4QFhy'};
    for (const saved of await Promise.all([post('/nile-receivers',inputAddress),post('/nile-receivers',inputAddress)])) {
      assert.equal(saved.status,200);
      assert.equal((await saved.json()).available,1);
    }
    assert.equal((await post('/nile',{...newOrder('TRON'),network:'ETHEREUM'})).status,400);
    const orders = [];
    for (const network of data.networks) {
      const input = newOrder(network);
      const r = await post('/test', input);
      assert.equal(r.status, 200);
      const sale = await r.json();
      orders.push(sale);
      assert.equal(sale.paymentStatus, 'unpaid');
      assert.equal(sale.totalCents, 2 * 4990);
      assert.ok(sale.testDestination.startsWith('TEST-' + network + '-'));
      const retry = await (await post('/test', input)).json();
      assert.equal(retry.testDestination, sale.testDestination);
      assert.equal((await post('/test', { ...input, customerRef: 'qa-conflict' })).status, 400);
    }
    const second = await (await post('/test', newOrder(orders[0].network, 'qa-b'))).json();
    assert.notEqual(second.testDestination, orders[0].testDestination);
    assert.equal((await pay(second, { testDestination: orders[0].testDestination })).status, 400);
    assert.equal((await pay(orders[0], { asset: 'USDC' })).status, 400);
    assert.equal((await pay(orders[0], { totalCents: 1 })).status, 400);
    const portal = async (sale, token = new URL(sale.checkoutUrl).hash.slice(1), search = '') =>
      fetch(base + '/sandbox-invoice-view' + search, {headers: {Authorization: 'Bearer '+token}});
    const left = await (await portal(orders[0])).json();
    const right = await (await portal(second)).json();
    assert.equal(new URL(orders[0].checkoutUrl).pathname,'/dashboard/cards/pay-test/');
    assert.equal(left.address,orders[0].testDestination);
    assert.equal(left.state,'awaiting');
    assert.equal(left.invoiceCode,'SC-'+orders[0].reference);
    assert.equal(left.purpose,'card_purchase');
    assert.match(left.qr,/^data:image\/svg\+xml;base64,/);
    assert.match(Buffer.from(left.qr.split(',')[1],'base64').toString(), /<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.notEqual(left.qr,right.qr);
    assert.equal(Object.hasOwn(left,'customerRef'),false);
    assert.equal(Object.hasOwn(left,'cardholderEmail'),false);
    const missing = newOrder('TRON');
    delete missing.cardholderEmail;
    assert.equal((await post('/test',missing)).status,400);
    const legacyRef = randomUUID();
    await create('card-sale',{customerRef:'legacy',quantity:2,network:'TRON',reference:legacyRef,product:product.documentId,productName:product.name,
      totalCents:9800,testDestination:'TEST-TRON-'+randomUUID()});
    const legacy = '/test/' + legacyRef + '/cardholder';
    assert.equal((await fetch(root + legacy, {method:'POST'})).status,401);
    assert.equal((await post(legacy,{cardholderEmail:'cust'})).status,400);
    assert.equal((await (await post(legacy,{cardholderEmail:'legacy@EXAMPLE.TEST'})).json()).cardholderEmail,'legacy@example.test');
    assert.equal((await post(legacy,{cardholderEmail:'someone-else@example.test'})).status,400);
    assert.equal(Object.hasOwn(left,'treasuryWallet'),false);
    assert.equal((await portal(second,second.reference)).status,404);
    assert.equal((await portal(second,new URL(orders[0].checkoutUrl).hash.slice(1).replace(orders[0].reference,second.reference))).status,404);
    assert.equal((await fetch(base+'/sandbox-invoice-view',{method:'POST'})).status,405);
    assert.equal((await fetch(root+'/test-receipts',{method:'POST'})).status,401);
    assert.equal((await fetch(root+'/test/'+second.reference)).status,401);
    const receipt = {receiptRef:'SIM-'+orders[0].reference, testDestination:orders[0].testDestination,
      totalCents:orders[0].totalCents, network:orders[0].network, asset:'USDT'};
    for (const bad of [{totalCents:1},{asset:'USDC'},{network:'SOLANA'}])
      assert.equal((await post('/test-receipts',{...receipt,...bad})).status,400);
    assert.equal((await post('/test-receipts',receipt)).status,200);
    assert.equal((await post('/test-receipts',{...receipt,testDestination:second.testDestination})).status,400);
    assert.equal((await (await portal(orders[0])).json()).state,'paid');
    assert.equal((await (await portal(second)).json()).state,'awaiting');
    assert.equal((await (await portal(second,undefined,'?status=1')).json()).qr,undefined);
    const attempts = await Promise.all([pay(orders[0]), pay(orders[0])]);
    const paid = await Promise.all(
      attempts.map((r) => {
        assert.equal(r.status, 200);
        return r.json();
      })
    );
    assert.equal(paid[0].badge, 'Active');
    assert.equal(paid[0].paidAt, paid[1].paidAt);
    assert.equal((await pay(orders[1])).status, 200);
    assert.equal((await pay(second)).status, 200);
    const salesCollection = base + '/content-manager/collection-types/api::card-sale.card-sale';
    const entries = (await (await fetch(salesCollection,{headers})).json()).results;
    const expired = orders[2], entry = entries.find(s=>s.reference===expired.reference);
    assert.equal((await fetch(salesCollection+'/'+entry.documentId,{method:'PUT',headers,
      body:JSON.stringify({expiresAt:new Date(Date.now()-10000).toISOString()})})).status,200);
    assert.equal((await pay(expired)).status,400);
    const expiredView = await (await portal(expired)).json();
    assert.equal(expiredView.state,'expired');
    assert.equal(expiredView.address,null);

  }
  const report = await board(),
    product = report.products.find((p) => p.slug === 'virtual-card');
  assert.equal(report.nile.available,1);
  const fixture = require('./nile-derivation.cjs');
  if (mode === 'setup') {
    assert.equal(report.nile.automatic,false);
    assert.equal((await fetch(root+'/nile-account',{method:'POST'})).status,401);
    assert.equal((await fetch(root+'/nile-first-invoice',{method:'POST'})).status,401);
    const guest = (data) => fetch(base+'/surf-nile-guest-invoice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.equal((await guest({slug:'physical-card',quantity:1,nonce:'a'.repeat(64)})).status,400);
    assert.equal((await post('/nile-first-invoice',{account:fixture.account,firstAddress:fixture.addresses[1],reference:randomUUID()})).status,400);
    assert.equal((await post('/nile-account',{account:fixture.account,firstAddress:fixture.addresses[1]})).status,400);
    const input = {slug:'apple-google-pay', quantity:2, nonce:'b'.repeat(64)};
    assert.equal((await guest(input)).status,422);
    assert.equal((await guest({...input,cardholderEmail:'cust'})).status,422);
    const results = await Promise.all([input,input,{...input,nonce:'c'.repeat(64)}].map(data =>
      guest({...data,cardholderEmail:'guest@example.test'})));
    const links = await Promise.all(results.map(async r => {
      assert.equal(r.status,200);
      const result = await r.json();
      assert.deepEqual(Object.keys(result),['checkoutUrl']);
      return result.checkoutUrl;
    }));
    assert.equal(links[0],links[1]);
    assert.equal((await (await guest(input)).json()).checkoutUrl,links[0]);
    assert.equal((await guest({...input,cardholderEmail:'other@example.test'})).status,400);
    assert.notEqual(links[0],links[2]);
    const views = await Promise.all([links[0],links[2]].map(async link => {
      const r = await fetch(base+'/sandbox-invoice-view',{headers:{Authorization:'Bearer '+new URL(link).hash.slice(1)}});
      assert.equal(r.status,200);
      return r.json();
    }));
    assert.notEqual(views[0].address,views[1].address);
    assert.equal(views[0].network,'TRON_NILE');
    assert.equal(views[0].totalCents,11800);
    assert.equal(Object.hasOwn(views[0],'cardholderEmail'),false);
    assert.equal((await post('/nile-account',{account:fixture.account,firstAddress:fixture.addresses[0]})).status,400);
  }
  const snapshot = await board();
  assert.equal(snapshot.nile.automatic,true);
  assert.ok(!JSON.stringify(snapshot).includes(fixture.account));
  assert.deepEqual(product.test, { buyers: 2, purchases: 3 });
  assert.deepEqual(product.live, { buyers: 1, purchases: 2 });
  assert.equal(snapshot.sales.filter(s => s.cardholderEmail === 'guest@example.test').length,2);
  const legacySales = snapshot.sales.filter(s => s.cardholderEmail === 'legacy@example.test');
  assert.equal(legacySales.length, 1);
  assert.equal(legacySales[0].totalCents, 9800);
  assert.equal(snapshot.sales.filter((s) => s.paymentStatus === 'unpaid').length, 6);
  assert.equal(report.sales.filter((s) => s.badge === 'Active').length, 3);
};
