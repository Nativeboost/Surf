const { test } = require('node:test');
const assert = require('node:assert/strict');
const { reserveNile, scanNile, nileToken } = require('../dist/src/finance/nile');
const { createHash } = require('node:crypto');

// Encode deterministic fixture bytes. No signing keys or external network calls.
function fixtureAddress() {
  const payload = Buffer.from('41' + '33'.repeat(20), 'hex');
  const hash = (bytes) => createHash('sha256').update(bytes).digest();
  let i = BigInt('0x' + Buffer.concat([payload, hash(hash(payload)).subarray(0, 4)]).toString('hex'));
  let address = '';
  while (i) {
    address = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'[Number(i % 58n)] + address;
    i /= 58n;
  }
  return address;
}
test('Nile reservations, finality, exact amounts, retries and expiry use only the pinned test network', async (t) => {
  const address = fixtureAddress();
  const receiver = { address, id: 17, invoice: null };
  const sale = {
    id: 7,
    createdAt: new Date(Date.now() - 30000),
    expiresAt: new Date(Date.now() + 90000),
  };
  const reference = 'fixture';
  const store = {
    findMany: async () => (sale.scanFinished ? [] : [sale]),
    count: async () => (sale.scanFinished ? 0 : 1),
    updateMany: async ({ where, data }) => {
      if (where.nextBlock === undefined || sale.nextBlock === where.nextBlock) {
        Object.assign(sale, data);
        return { count: 1 };
      }
      return { count: 0 };
    },
  };
  const db = {
    query: (uid) =>
      uid.includes('nile-address-source') ? {findOne:async()=>null} : uid.includes('treasury-wallet')
        ? { count: async () => 0 }
        : uid.includes('nile-receiver')
          ? {
              findOne: async () => (receiver.invoice ? null : receiver),
              updateMany: async ({ data }) => {
                Object.assign(receiver, data);
                return { count: 1 };
              },
            }
          : store,
  };
  const strapi = { db, log: { warn() {} } };
  const hash = '11'.repeat(32);
  let scenario = 'ready',
    head = 100,
    now = Date.now(),
    log,
    expectedAmount = 59000000n,
    chain = '0xcd8690dc';
  const send = (r) => Response.json(r);
  t.mock.method(global, 'fetch', async (url, { body, headers }) => {
    assert.equal(new URL(url).hostname, 'tron-nile.gateway.tatum.io');
    assert.equal(headers['x-api-key'], 'fixture-only');
    const { method, params, num } = JSON.parse(body);
    if (url.endsWith('/getnowblock'))
      return send({ block_header: { raw_data: { number: head, timestamp: now } } });
    if (url.endsWith('/gettransactioninfobyblocknum')) {
      assert.equal(num, head);
      return send([
        {
          id: hash,
          blockNumber: head,
          blockTimeStamp: now,
          receipt: { result: 'SUCCESS' },
          log: [{ ...log, address: log.address.slice(2) }],
        },
      ]);
    }
    if (url.endsWith('/gettransactioninfobyid')) {
      if (scenario === 'retry') return send({});
      return send({
        id: hash,
        blockNumber: head,
        blockTimeStamp: now,
        receipt: { result: scenario === 'failed' ? 'REVERT' : 'SUCCESS' },
        log: [{ ...log, address: log.address.slice(2) }],
      });
    }
    let result;
    if (method === 'eth_chainId') result = chain;
    assert.notEqual(method, 'eth_call');
    if (method === 'eth_getLogs') {
      const { address: contract, topics } = params[0];
      assert.equal(topics[2], '0x' + '33'.repeat(20).padStart(64, '0'));
      assert.equal(topics[0], '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef');
      log = {
        address: contract,
        topics: [topics[0], '0x' + '22'.repeat(20).padStart(64, '0'), topics[2]],
        transactionHash: '0x' + hash,
        data: '0x' + expectedAmount.toString(16).padStart(64, '0'),
      };
      if (scenario === 'free-plan')
        return send({ id: 1, jsonrpc: '2.0', error: { code: -16401, message: 'Paid plans only' } });
      result = scenario === 'ready' ? [] : [log];
    }
    return send({ id: 1, jsonrpc: '2.0', result });
  });
  const old = process.env.TATUM_TESTNET_API_KEY;
  t.after(() => {
    if (old === undefined) delete process.env.TATUM_TESTNET_API_KEY;
    else process.env.TATUM_TESTNET_API_KEY = old;
  });
  process.env.TATUM_TESTNET_API_KEY = 'fixture-only';
  assert.notEqual(address, nileToken);
  chain = '0x2b6653dc';
  await assert.rejects(reserveNile(strapi, reference, 5900));
  assert.equal(receiver.invoice, null);
  chain = '0xcd8690dc';
  Object.assign(sale, await reserveNile(strapi, reference, 5900));
  assert.equal(sale.testDestination, address);
  assert.equal(sale.tokenUnits, '59000000');
  await assert.rejects(reserveNile(strapi, 'other', 5900));
  head = 101;
  scenario = 'retry';
  await scanNile(strapi);
  assert.equal(sale.nextBlock, 101);
  scenario = 'wrong-amount';
  expectedAmount--;
  await scanNile(strapi);
  assert.equal(sale.nextBlock, 102);
  assert.equal(sale.paidAt, undefined);
  head = 102;
  scenario = 'failed';
  expectedAmount++;
  await scanNile(strapi);
  assert.equal(sale.nextBlock, 103);
  assert.equal(sale.paidAt, undefined);
  head = 103;
  scenario = 'success';
  assert.deepEqual(await scanNile(strapi), { pending: false });
  assert.equal(sale.receiptRef, 'NILE-' + hash + '-0');
  assert.deepEqual(await scanNile(strapi), { pending: false });
  Object.assign(sale, {
    scanFinished: false,
    paidAt: null,
    nextBlock: 104,
    expiresAt: new Date(now - 1),
  });
  head = 104;
  assert.deepEqual(await scanNile(strapi), { pending: false });
  assert.equal(sale.paidAt, null);
  Object.assign(sale, { scanFinished: false, nextBlock: 105, expiresAt: new Date(now + 90000) });
  scenario = 'free-plan';
  head = 105;
  assert.deepEqual(await scanNile(strapi), { pending: false });
  assert.equal(sale.receiptRef, 'NILE-' + hash + '-0');
  assert.ok(sale.paidAt);
});

test('Wallet Core derives the same TRON receive branch as the independent public BIP32 vector', async () => {
  const { deriveNileAddress } = require('../dist/src/finance/nile-addresses');
  const {account,tpub,addresses} = require('./nile-derivation.cjs');
  for (const [index,address] of addresses.entries()) {
    assert.deepEqual(await deriveNileAddress(account,index),{canonical:account,address});
    assert.deepEqual(await deriveNileAddress(tpub,index),{canonical:account,address});
  }
  for (const invalid of [addresses[0],account.slice(0,-1)+'1','xprv'+'1'.repeat(107)])
    await assert.rejects(deriveNileAddress(invalid,0));
  await assert.rejects(deriveNileAddress(account,0x80000000));
});

test('a deferred Nile invoice starts at the first finalized block in its payment window', async t => {
  const created = Date.now() - 45000;
  const sale = {id: 12, createdAt: new Date(created).toISOString(), nextBlock: null};
  const head = 5100;
  let savedBlock;
  const store = {
    findMany: async () => [sale], count: async () => 1,
    updateMany: async ({data}) => { if ('nextBlock' in data) savedBlock = data.nextBlock; return {count:0}; },
  };
  t.mock.method(global, 'fetch', async (url, options) => {
    const stamp = n => created + (n - 5085) * 3000;
    if (url.endsWith('/jsonrpc')) return Response.json({jsonrpc:'2.0',id:1,result:'0xcd8690dc'});
    const height = url.endsWith('/getnowblock') ? head : JSON.parse(options.body).num;
    return Response.json({block_header:{raw_data:{number:height,timestamp:stamp(height)}}});
  });
  await scanNile({db:{query:()=>store},log:{warn(){}}});
  assert.equal(savedBlock,5085);
});
