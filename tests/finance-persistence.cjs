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
  if (mode === 'setup') {
    const pool = await create('treasury-wallet',{poolRef:'CI-TRON-USDT',network:'TRON',asset:'USDT'});
    const changed = await fetch(base+'/content-manager/collection-types/api::treasury-wallet.treasury-wallet/'+pool,{
      method:'PUT',headers,body:JSON.stringify({asset:'USDC'}),
    });
    assert.equal(changed.status,400);
    const custody = await fetch(base+'/surf-finance/custody',{headers});
    assert.equal(custody.status,200);
    const ledger = await custody.json();
    assert.equal(ledger.length,11);
    assert.deepEqual(ledger.filter(r=>r.chain==='TRON').map(r=>r.asset),['USDT']);
    const deposit = await create('crypto-payment', {
      network: 'TRON',
      asset: 'USDT',
      amount: '49',
      txHash: 'CI-DEPOSIT',
      toAddress: 'CI-ADDRESS',
      entryStatus: 'confirmed',
      valueUsdCents: '4900',
    });
    const conversion = await create('conversion', {
      reference: 'CI-FX',
      deposit,
      grossUsdCents: '4900',
      feeUsdCents: '25',
      netUsdCents: '4875',
      entryStatus: 'settled',
    });
    const funding = await create('card-funding', {
      reference: 'CI-FUND',
      conversion,
      amountUsdCents: '4875',
      entryStatus: 'credited',
    });
    await create('card-transaction', {
      reference: 'CI-PURCHASE',
      funding,
      amountUsdCents: '500',
      kind: 'purchase',
      entryStatus: 'settled',
    });
  }
  for (const [section, end] of [
    ['reconciliation', 'matched'],
    ['transactions', 'settled'],
  ]) {
    const r = await fetch(base + '/surf-finance/report?section=' + section, { headers });
    assert.equal(r.status, 200);
    const result = await r.json();
    assert.equal(result.rows.length, 1);
    assert.equal(result.rows[0].at(-1), end);
    assert.equal(result.metrics.funded, '48.75');
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
