// Run only against the disposable local CI application.
const assert = require('node:assert/strict');
const base = 'http://127.0.0.1:1337';
async function main() {
  const mode = process.argv[2],
    password = process.env.FINANCE_CI_PASSWORD;
  assert.ok(password && ['setup', 'verify'].includes(mode));
  const login = { email: 'finance@example.test', password };
  const tokenReply = await fetch(base + (mode === 'setup' ? '/admin/register-admin' : '/admin/login'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(mode === 'setup' ? { ...login, firstname: 'CI', lastname: 'Finance' } : login),
  });
  assert.equal(tokenReply.status, 200);
  const {
    data: { token },
  } = await tokenReply.json();
  const headers = { authorization: 'Bearer ' + token, 'content-type': 'application/json' };
  await require('./issuer-management-http.cjs')({base,headers,mode});
  const journal = await fetch(base + '/surf-finance/issuer/journal', { headers });
  assert.equal(journal.status, 200);
  assert.match(journal.headers.get('cache-control'), /no-store/);
  const snapshot = await journal.json();
  assert.equal(snapshot.source, 'sandbox');
  assert.equal(snapshot.reservedCents, 0);
  assert.equal(snapshot.availableCents, snapshot.limitCents);
  assert.deepEqual(snapshot.pending, []);
  const missingTransfer = await fetch(base + '/surf-finance/issuer/journal/1/reconcile', {
    method: 'POST', headers, body: '{}',
  });
  assert.equal(missingTransfer.status, 409);
  assert.equal((await missingTransfer.json()).error.message, 'No transfer to reconcile');
  const create = async (name, data) => {
    const response = await fetch(base + '/content-manager/collection-types/api::' + name + '.' + name, {
      method: 'POST',
      headers,
      body: JSON.stringify(data),
    });
    if (!response.ok) throw new Error(name + ' ' + response.status + ' ' + (await response.text()));
    const body = await response.json();
    return (body.data ?? body).documentId;
  };
  const importReceivers = (addresses) => fetch(base + '/surf-finance/custody/import', {
    method: 'POST', headers, body: JSON.stringify({ addresses }),
  });
  const receiver = '0x1111111111111111111111111111111111111111';
  const batch = { ETHEREUM: receiver, BNB: receiver, ARBITRUM: receiver, SOLANA:'11111111111111111111111111111112', TRON:'TBXSw8fM4jpQkGc6zZjsVABFpVN7UvXPdV' };
  const unauthorized = await fetch(base + '/surf-finance/custody/import', {method: 'POST',
    headers: {'content-type':'application/json'}, body: JSON.stringify({addresses:batch})});
  assert.equal(unauthorized.status, 401);
  if (mode === 'setup') {
    const invalid = await importReceivers({ ETHEREUM: receiver, TRON: 'wrong-network' });
    assert.equal(invalid.status, 400);
    const saved = await Promise.all([importReceivers(batch), importReceivers(batch)]);
    assert.ok(saved.every(r => r.ok));
    const counts = await Promise.all(saved.map(r => r.json()));
    assert.deepEqual(counts.sort((a,b) => b.created-a.created), [{created:5,existing:0},{created:0,existing:5}]);
    const conflicting = await importReceivers({
      AVALANCHE: receiver, ETHEREUM: '0x2222222222222222222222222222222222222222',
    });
    assert.equal(conflicting.status, 400);
    const pool = await create('treasury-wallet',{poolRef:'CI-TRON-USDT',network:'TRON',asset:'USDT'});
    const changed = await fetch(base+'/content-manager/collection-types/api::treasury-wallet.treasury-wallet/'+pool,{
      method:'PUT',headers,body:JSON.stringify({asset:'USDC'}),
    });
    assert.equal(changed.status,400);
    const custody = await fetch(base+'/surf-finance/custody',{headers});
    assert.equal(custody.status,200);
    const ledger = await custody.json();
    assert.equal(ledger.length,14);
    assert.ok(ledger.some(row=>row.chain==='BASE' && row.asset==='USDT'));
    assert.deepEqual(ledger.filter(r=>r.chain==='TRON').map(r=>r.asset),['USDT']);
    const deposit = await create('crypto-payment', {
      network: 'TRON',
      asset: 'USDT',
      paymentPurpose: 'virtual_top_up_v1',
      topUpFeeBps: 999,
      amount: '1000',
      txHash: 'CI-DEPOSIT',
      toAddress: 'CI-ADDRESS',
      entryStatus: 'confirmed',
      valueUsdCents: '100000',
    });
    const conversion = await create('conversion', {
      reference: 'CI-TOP-UP',
      deposit,
      grossUsdCents: '100000',
      feeUsdCents: '3000',
      netUsdCents: '97000',
      entryStatus: 'settled',
    });
    const funding = await create('card-funding', {
      reference: 'CI-FUND',
      conversion,
      amountUsdCents: '97000',
      entryStatus: 'credited',
    });
    await create('card-transaction', {
      reference: 'CI-PURCHASE',
      funding,
      amountUsdCents: '500',
      kind: 'purchase',
      entryStatus: 'settled',
    });
    const cm = base + '/content-manager/collection-types/api::';
    const products = (await (await fetch(cm+'card-product.card-product',{headers})).json()).results;
    const product = products.find(p => p.slug === 'virtual-card');
    assert.equal(Number(product.topUpFeePercent),3);
    assert.equal(Number(products.find(p=>p.slug==='apple-google-pay').topUpFeePercent),3.5);
    assert.equal(Number(products.find(p=>p.slug==='physical-crypto-card').topUpFeePercent),3.5);
    const update = (path,data) => fetch(cm+path,{method:'PUT',headers,body:JSON.stringify(data)});
    const productPath = 'card-product.card-product/'+product.documentId;
    assert.equal((await update(productPath,{topUpFeePercent:1})).status,400);
    assert.equal((await update(productPath,{topUpFeePercent:3.5})).status,200);
    assert.equal((await update('crypto-payment.crypto-payment/'+deposit,{paymentPurpose:'card_purchase'})).status,400);
    assert.equal((await update('crypto-payment.crypto-payment/'+deposit,{topUpFeeBps:350})).status,200);
    await create('crypto-payment', {network:'TRON',asset:'USDT',amount:'1000',txHash:'CI-SECOND-TOPUP',
      toAddress:'CI-ADDRESS',entryStatus:'confirmed',paymentPurpose:'virtual_top_up_v1'});
    await create('crypto-payment', {network:'TRON',asset:'USDT',amount:'59',txHash:'CI-CARD-SALE',
      toAddress:'CI-ADDRESS',entryStatus:'confirmed',valueUsdCents:'5900',paymentPurpose:'card_purchase'});
  }
  const retry = await importReceivers(batch);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), {created:0,existing:5});
  const body = await (await fetch(base+'/surf-finance/custody',{headers})).json();
  for (const network of Object.keys(batch)) {
    assert.deepEqual(body.find(r=>r.chain===network && r.asset==='USDT').addresses,[batch[network]]);
  }
  assert.deepEqual(body.find(r=>r.chain==='AVALANCHE' && r.asset==='USDT').addresses,[]);
  await require('./card-sales.cjs')({base,headers,mode,create});
  for (const [section, end] of [
    ['reconciliation', 'matched'],
    ['transactions', 'settled'],
  ]) {
    const r = await fetch(base + '/surf-finance/report?section=' + section, { headers });
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(result.rows.length, section === 'reconciliation' ? 3 : 1);
    const row = section === 'reconciliation' ? result.rows.find(x=>x[0] === 'CI-DEPOSIT') : result.rows[0];
    assert.equal(row.at(-1), end);
    assert.equal(result.metrics.funded, '970.00');
    assert.equal(result.metrics.sale,'59.00');
    assert.equal(result.metrics.cost,'30.00');
    assert.equal(result.metrics.fees,'65.00');
    assert.equal(result.metrics.margin,'35.00');
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
