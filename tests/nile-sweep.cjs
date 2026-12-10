// A real disposable Strapi database and real Wallet Core signatures, with a local Nile RPC fixture.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
module.exports = async function checkNileSweeps(app) {
  const nile = require('../dist/src/finance/nile');
  const { processNileSweeps } = require('../dist/src/finance/nile-sweep');
  const {
    nileCollectionAddress,
  } = require('../dist/src/finance/nile-addresses');
  const { openTestSale } = require('../dist/src/finance/sales');
  const sales = app.db.query('api::card-sale.card-sale');
  const now = Date.now,
    request = nile.request,
    rpc = nile.rpc;
  const fixed = 1796531943000;
  const balances = new Map(),
    receipts = new Map(),
    broadcast = [];
  let common;
  try {
    nile.rpc = async (method) => {
      assert.equal(method, 'eth_chainId');
      return '0xcd8690dc';
    };
    nile.request = async (path, input) => {
      switch (path) {
        case 'walletsolidity/getnowblock':
          return {
            blockID:
              '00000000045ee71d0481d485de12e814b254bf663a2076e4b9a71e2a6de6ba99',
            block_header: {
              raw_data: {
                number: 73328413,
                timestamp: fixed,
                version: 40,
                txTrieRoot:
                  '24af856a40f3f8c690d84e99c6ad5c95941809c8f8705af019f95385d2b6bcae',
                parentHash:
                  '00000000045ee71c0de209ffbdde7e46c15157eec06a69ee07e5fee3568f70ac',
                witness_address: '4194a21bec5d0e1dde2151475f72ed158a87eb4817',
              },
            },
          };
        case 'walletsolidity/getaccount':
          return { balance: balances.get(input.address) || 0 };
        case 'walletsolidity/triggerconstantcontract':
          return {
            constant_result: [(49000000).toString(16).padStart(64, '0')],
          };
        case 'wallet/broadcasttransaction':
          broadcast.push(input);
          return { result: true };
        case 'walletsolidity/gettransactioninfobyid':
          return receipts.get(input.value) || {};
        case 'walletsolidity/gettransactionbyid':
          return { txID: input.value, ret: [{ contractRet: 'SUCCESS' }] };
        default:
          throw Error('Unexpected test RPC ' + path);
      }
    };
    async function invoice(customer) {
      const reference = randomUUID();
      await openTestSale(
        app,
        {
          reference,
          slug: 'virtual-card',
          quantity: 1,
          network: 'TRON',
          customerRef: customer,
          cardholderEmail: customer + '@example.test',
        },
        'tron_nile',
        true,
        true,
        customer,
      );
      await sales.updateMany({
        where: { reference },
        data: {
          paidAt: new Date().toISOString(),
          scanFinished: true,
          receiptRef: 'NILE-' + reference.replaceAll('-', '').repeat(2) + '-0',
          sweepState: 'queued',
          sweepNextAt: new Date(0).toISOString(),
        },
      });
      return () => sales.findOne({ where: { reference } });
    }
    const first = await invoice('surf-account-801');
    common = await nileCollectionAddress(app);
    const address = (await first()).testDestination;
    assert.notEqual(common, address);
    async function advance(read) {
      const { id } = await read();
      await sales.updateMany({
        where: { id },
        data: { sweepNextAt: new Date(0).toISOString() },
      });
      Date.now = () => fixed + 12000;
      try {
        await processNileSweeps(app);
      } finally {
        Date.now = now;
      }
      return read();
    }
    assert.equal((await advance(first)).sweepState, 'waiting_gas');
    assert.equal(broadcast.length, 0);
    balances.set(common, 200000000);
    let row = await advance(first);
    assert.equal(row.sweepState, 'funding');
    const gas = row.gasTxId;
    assert.equal(
      broadcast.at(-1).raw_data.contract[0].parameter.value.amount,
      51000000,
    );
    const originalGas = broadcast.at(-1);
    await advance(first);
    assert.deepEqual(broadcast.at(-1), originalGas);
    receipts.set(gas, { id: gas, blockNumber: 73328413 });
    balances.set(address, 51000000);
    assert.equal((await advance(first)).sweepState, 'queued');
    row = await advance(first);
    assert.equal(row.sweepState, 'broadcast');
    const tx = broadcast.at(-1);
    assert.equal(
      tx.raw_data.contract[0].parameter.value.contract_address,
      '41' + nile.addressHex(nile.nileToken),
    );
    assert.equal(
      tx.raw_data.contract[0].parameter.value.owner_address,
      '41' + nile.addressHex(address),
    );
    const amount = (49000000).toString(16).padStart(64, '0'),
      recipient = nile.addressHex(common).padStart(64, '0');
    assert.equal(
      tx.raw_data.contract[0].parameter.value.data,
      'a9059cbb' + recipient + amount,
    );
    await advance(first);
    assert.deepEqual(broadcast.at(-1), tx);
    const log = {
      address: nile.addressHex(nile.nileToken),
      topics: [
        'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        nile.addressHex(address).padStart(64, '0'),
        recipient,
      ],
      data: amount,
    };
    receipts.set(tx.txID, {
      id: tx.txID,
      blockNumber: 73328413,
      receipt: { result: 'SUCCESS' },
      log: [log],
    });
    assert.equal((await advance(first)).sweepState, 'confirmed');
    const second = await invoice('surf-account-802');
    const other = (await second()).testDestination;
    assert.notEqual(other, address);
    balances.set(other, 60000000);
    row = await advance(second);
    assert.equal(row.sweepAddress, common);
    assert.equal(row.sweepState, 'broadcast');
    receipts.set(row.sweepTxId, {
      id: row.sweepTxId,
      blockNumber: 73328413,
      receipt: { result: 'SUCCESS' },
      log: [log],
    });
    assert.equal((await advance(second)).sweepState, 'review');
    assert.equal((await first()).sweepState, 'confirmed');
    console.log(
      'PASS: two customer IDs, two Nile addresses, one treasury, signed gas and USDT, exact replay, confirmed receipt and reconciliation',
    );
  } finally {
    Date.now = now;
    nile.rpc = rpc;
    nile.request = request;
  }
};
