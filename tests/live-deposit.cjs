// Uses a public derivation fixture and mocked TronGrid history + solid receipts.
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fixture = require('./nile-derivation.cjs');
const { accountInvoices } = require('../dist/src/customer/invoice.js');
const { checkLiveDeposit } = require('../dist/src/finance/live-deposit.js');
const { addressHex } = require('../dist/src/finance/nile.js');
const { mainnets } = require('../dist/src/finance/custody.js');
const { receiptTransfers } = require('../dist/src/finance/tron-mainnet.js');

module.exports = async function testIntake(app) {
  const owner = { subject:'surf-account-164', email:'pilot@example.test' };
  const other = { subject:'surf-account-165', email:'other@example.test' };
  const productStore = app.db.query('api::card-product.card-product');
  const product = await productStore.findOne({where:{slug:'virtual-card'}});
  const store = app.db.query('api::live-deposit.live-deposit');
  const input = {slug:'virtual-card',quantity:1,quotedCents:100,nonce:randomUUID().replaceAll('-','')};
  assert.equal((await accountInvoices(app,owner,'portfolio',{})).liveTronPilot,undefined);
  await assert.rejects(accountInvoices(app,owner,'live-tron',input));
  Object.assign(process.env,{SURF_DEPOSIT_PILOT_SUBJECT:owner.subject,SURF_TRON_ACCOUNT_XPUB:fixture.account,SURF_TRONGRID_KEY:'fixture'});
  const original = global.fetch;
  try {
    const head = () => Response.json({block_header:{raw_data:{number:300,timestamp:Date.now()}}});
    global.fetch = async url => {
      if (url === 'https://api.trongrid.io/walletsolidity/getnowblock') return head();
      throw Error('Unexpected mainnet request');
    };
    await app.documents('api::card-product.card-product').update({documentId:product.documentId,data:{pilotPriceUsd:'1.00'}});
    const overview = await accountInvoices(app,owner,'portfolio',{});
    assert.equal(Number(overview.livePrices['virtual-card']),1);
    assert.equal(Number(overview.catalog.find(item=>item.slug==='virtual-card').priceUsd),Number(product.priceUsd));
    assert.equal((await accountInvoices(app,other,'portfolio',{})).livePrices,undefined);
    await assert.rejects(app.documents('api::card-product.card-product').update({documentId:product.documentId,data:{priceUsd:'1.001'}}));
    await app.db.query('api::treasury-wallet.treasury-wallet').create({data:{
      documentId:randomUUID(),poolRef:'LIVE-FIXTURE',asset:'USDT',network:'TRON',publicAddress:fixture.addresses[0],
      active:true,addressSource:'trust_wallet'}});
    await assert.rejects(accountInvoices(app,owner,'live-tron',{...input,quotedCents:4900}));
    await assert.rejects(accountInvoices(app,other,'live-tron',input));
    const result = await accountInvoices(app,owner,'live-tron',input);
    assert.deepEqual(await accountInvoices(app,owner,'live-tron',input),result);
    assert.equal(await accountInvoices(app,other,'view',result),null);
    await assert.rejects(accountInvoices(app,owner,'simulate',result));
    const where = {reference:result.reference};
    let row = await store.findOne({where});
    assert.equal(row.address,fixture.addresses[1]);
    assert.equal(row.totalCents,100);
    const txId='a'.repeat(64);
    const log={address:addressHex(mainnets.TRON.tokens.USDT),topics:[
      'ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
      '0'.repeat(64),addressHex(row.address).padStart(64,'0')],data:(1000000).toString(16).padStart(64,'0')};
    const receipt={id:txId,blockNumber:300,blockTimeStamp:Date.parse(row.openedAt)+1,receipt:{result:'SUCCESS'},log:[log]};
    assert.equal(receiptTransfers({...receipt,log:[{...log,address:'f'.repeat(40)}]},txId,row.address).length,0);
    assert.equal(receiptTransfers({...receipt,receipt:{result:'REVERT'}},txId,row.address).length,0);
    assert.equal(receiptTransfers(receipt,txId,fixture.addresses[2]).length,0);
    let include = false;
    global.fetch = async (url,options) => {
      if (url === 'https://api.trongrid.io/walletsolidity/getnowblock') return head();
      if (String(url).startsWith('https://api.trongrid.io/v1/accounts/'+row.address+'/transactions/trc20?'))
        return Response.json({success:true,data:include?[{type:'Transfer',to:row.address,transaction_id:txId}]:[]});
      if (url==='https://api.trongrid.io/walletsolidity/gettransactioninfobyid' && JSON.parse(options.body).value===txId)
        return Response.json(receipt);
      throw Error('Unexpected mainnet request in fixture');
    };
    const pending=await accountInvoices(app,owner,'view',result);
    assert.equal(pending.state,'awaiting');
    assert.match(pending.qr,/^data:image\/svg\+xml;base64,/);
    include=true;
    await store.update({where,data:{nextCheckAt:new Date(0)}});
    await checkLiveDeposit(app,row);
    const saved=await store.findOne({where});
    assert.equal(saved.paymentState,'confirmed');
    assert.equal(saved.issuerState,'issuer_pending');
    assert.equal(saved.receivedUnits,'1000000');
    assert.equal(saved.txId,txId);
    const v=await accountInvoices(app,owner,'view',result);
    assert.equal(v.state,'issuer_pending');assert.equal(v.address,null);
    assert.equal((await accountInvoices(app,owner,'portfolio',{})).cards.length,0);
    const second=await accountInvoices(app,owner,'live-tron',{...input,nonce:randomUUID().replaceAll('-','')});
    row=await store.findOne({where:{reference:second.reference}});
    assert.equal(row.address,fixture.addresses[2]);
    log.topics[2]=addressHex(row.address).padStart(64,'0');
    log.data=(2000000).toString(16).padStart(64,'0');
    receipt.blockTimeStamp=Date.parse(row.openedAt)+1;
    await checkLiveDeposit(app,row);
    assert.equal((await store.findOne({where:{id:row.id}})).paymentState,'review');
    await require('./live-issuer.cjs')(app,owner,other,result.reference,second.reference);
  } finally {
    global.fetch=original;
    await store.deleteMany({where:{customerRef:owner.subject}});
    await app.db.query('api::treasury-wallet.treasury-wallet').deleteMany({where:{poolRef:'LIVE-FIXTURE'}});
    delete process.env.SURF_DEPOSIT_PILOT_SUBJECT;
    delete process.env.SURF_TRON_ACCOUNT_XPUB;
    delete process.env.SURF_TRONGRID_KEY;
    await productStore.update({where:{id:product.id},data:{pilotPriceUsd:null}});
  }
};
