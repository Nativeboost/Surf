// Called from the disposable Postgres checkout suite. Issuer reports are in-memory fixtures.
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {audit} = require('../scripts/pilot-audit.cjs');
const {accountInvoices} = require('../dist/src/customer/invoice');
module.exports = async function auditFixture(app) {
  const original = global.fetch;
  const key = process.env.IZIPAY_LIVE_KEY;
  const users = app.db.query('plugin::users-permissions.user');
  const pilots = app.db.query('api::flex-pilot-card.flex-pilot-card');
  const sales = app.db.query('api::card-sale.card-sale');
  const nonce = () => randomUUID().replaceAll('-','');
  const issue = 'surf-flex-pilot-' + nonce();
  const customer = email => users.create({data:{documentId:nonce(),username:nonce(),email,confirmed:true,blocked:false}});
  const a = await customer('previous@pilot.invalid');
  const b = await customer('business@pilot.invalid');
  const subject = 'surf-account-' + b.id;
  const buyer = {subject,email:b.email};
  const pilot = await pilots.create({data:{documentId:nonce(),slot:nonce(),reference:issue,ownerSubject:'surf-account-'+a.id,
    state:'issued',cardId:'card_fixture',last4:'5555',frozen:false}});
  const env = {SURF_AUDIT_IDENTITY_URL:process.env.DATABASE_URL,SURF_AUDIT_CMS_URL:process.env.DATABASE_URL,
    SURF_AUDIT_EXISTING_EMAIL:a.email,SURF_BUSINESS_PILOT_EMAIL:b.email,SURF_BUSINESS_PILOT_SUBJECT:subject};
  let correct = true;
  try {
    process.env.IZIPAY_LIVE_KEY = 'izpk_live_reportingfixture';
    global.fetch=async (url,init) => {
      assert.equal(String(url),'https://izipay.me/api/v1/cards?limit=100&page=1');
      assert.equal(init.method ?? 'GET','GET');
      assert.equal(init.headers.Authorization,'Bearer izpk_live_reportingfixture');
      const card={cardholder_email:a.email,card_id:'card_fixture',last4:'5555',is_frozen:false,brand:'mastercard',
        client_card_ref:correct ? issue : 'different',issue_status:'issued',payment_status:'paid'};
      return Response.json({success:true,data:{page:1,total_pages:1,total:1,cards:[card]}});
    };
    const sale=await accountInvoices(app,buyer,'create',{slug:'apple-google-pay',quantity:1,nonce:nonce()});
    assert.equal((await accountInvoices(app,buyer,'list',{})).sales.length,1);
    process.env.SURF_BUSINESS_PILOT_SUBJECT=subject;
    assert.equal((await accountInvoices(app,buyer,'list',{})).sales.length,0);
    assert.equal(await accountInvoices(app,buyer,'view',{reference:sale.reference}),null);
    const report=await audit(env);
    assert.equal(report.existing.single_active_match,'sponsored');
    assert.equal(report.business.simulations,1);
    assert.equal(report.business.real_network_orders,0);
    assert.equal(report.business_subject_matches,true);
    assert.doesNotMatch(JSON.stringify(report),/@|5555|card_fixture|surf-account-|surf-flex-pilot-/);
    correct=false;
    assert.equal((await audit(env)).existing.single_active_match,null);
    delete process.env.SURF_BUSINESS_PILOT_SUBJECT;
    assert.equal((await accountInvoices(app,buyer,'list',{})).sales.length,1);
    console.log('PASS: read-only identity + issuer audit rejects a wrong reference, sandbox isolation preserves the sale');
  } finally {
    global.fetch=original;
    delete process.env.SURF_BUSINESS_PILOT_SUBJECT;
    if (key === undefined) delete process.env.IZIPAY_LIVE_KEY;
    else process.env.IZIPAY_LIVE_KEY=key;
    await sales.deleteMany({where:{accountSubject:subject}});
    await pilots.delete({where:{id:pilot.id}});
    await users.deleteMany({where:{id:{$in:[a.id,b.id]}}});
  }
};
