const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { paidKeySource, paidKeyAllows, businessKeyStatus } = require('../dist/src/finance/issuers/paid-key');
const { izipayPaidCard, izipayPaidTopUp } = require('../dist/src/finance/issuers/izipay');
const { paidCheckoutConfig, paidWebhookSecret, pilotProduct, liveTopUpConfig } = require('../dist/src/finance/paid-card-policy');

test('Business price and invoice revalidation use different signed reads and fresh issuer data',async t=>{
  const before={...process.env};
  t.after(()=>{process.env=before});
  process.env={
    IZIPAY_FLEX_ISSUE_KEY:'izpk_live_fixture',
    IZIPAY_FLEX_ISSUE_SIGNING_SECRET:'fixture-secret',
  };
  const signatures = new Set();
  const paths = [];
  let price = 8;
  t.mock.method(global,'fetch',async (url,opts)=>{
    assert.equal(opts.method,'GET');
    const signature=opts.headers['X-Signature'];
    assert.match(signature,/^[a-f0-9]{64}$/);
    assert.ok(!signatures.has(signature),'replayed issuer signature');
    signatures.add(signature);
    const path=url.slice('https://izipay.me/api/v1/'.length);
    paths.push(path);
    const data = path==='balance' ? {
      account_balance:{balance_usd:10}, limits:{max_cards_per_day:5,cards_used_today:0},
      pricing:{mastercard_issue_usd:price,mastercard_topup_commission_pct:2,
        topup_network_fee_by_network:{trc20:1.50}},
    } : {page:1,total_pages:1,total:0,cards:[]};
    return Response.json({success:true,data});
  });
  const read=()=>izipayPaidCard('apple-google-pay').businessOffer('buyer@example.invalid',800);
  const [first,second]=await Promise.all([read(),read()]);
  assert.equal(first.issueCents,800);
  assert.equal(second.issueCents,800);
  price=9;
  assert.equal(await read(),null);
  assert.equal(paths.filter(path=>path==='balance').length,3);
  assert.equal(paths.filter(path=>path==='cards?limit=100&page=1').length,2);
});

test('an explicit Live mask and verified owner are both required, with no implicit key reuse',async t=>{
  const before={...process.env};
  t.after(()=>{process.env=before});
  const hash=value=>createHash('sha256').update(value).digest('hex');
  const owner={subject:'surf-account-123',email:'test@example.invalid'};
  const fixture={
    IZIPAY_FLEX_PILOT_KEY:'izpk_live_abcd1234_private_1234', IZIPAY_FLEX_PILOT_SIGNING_SECRET:'izps_fixture',
    SURF_BUSINESS_PILOT_SUBJECT:owner.subject, SURF_BUSINESS_PILOT_EMAIL:owner.email,
    SURF_BUSINESS_PILOT_ENABLED:'true', SURF_PAID_PILOT_EMAIL:owner.email,
    SURF_CUSTOMER_LEDGER_ENABLED:'true',SURF_IZIPAY_MAX_ISSUE_CENTS:'800',SURF_IZIPAY_DAILY_ISSUE_BUDGET_CENTS:'800',
    SURF_PAID_IZIPAY_ENABLED:'true',SURF_PAID_IZIPAY_TOPUP_ENABLED:'true',SURF_IZIPAY_MAX_TOPUP_CENTS:'6000',
    SURF_IZIPAY_DAILY_TOPUP_BUDGET_CENTS:'18000', TATUM_API_KEY:'fixture',IZIPAY_FLEX_WEBHOOK_SECRET:'hook',
    SCORECHAIN_MODE:'off',
  };
  const pin='v1:'+hash('izpk_live_abcd1234...1234')+':'+hash(owner.subject+'\n'+owner.email);
  const app={db:{dialect:{client:'postgres'}}};
  process.env={...fixture};
  assert.equal(paidKeySource(),null);
  const external=t.mock.method(global,'fetch',async()=>{throw Error('unexpected request')});
  for (const change of [
    {SURF_IZIPAY_BUSINESS_KEY_PIN:''},{SURF_IZIPAY_BUSINESS_KEY_PIN:'v2:'+pin.slice(3)},
    {SURF_BUSINESS_PILOT_SUBJECT:'surf-account-124'},{SURF_BUSINESS_PILOT_EMAIL:'test2@example.invalid'},
    {IZIPAY_FLEX_PILOT_KEY:'izpk_test_abcd1234_private_1234'},{IZIPAY_FLEX_PILOT_SIGNING_SECRET:''},
    {IZIPAY_FLEX_PILOT_KEY:'izpk_live_abcd1234_private_1235'},{IZIPAY_FLEX_PILOT_SIGNING_SECRET:'other'},
    {IZIPAY_FLEX_ISSUE_KEY:'izpk_live_other'},{IZIPAY_FLEX_ISSUE_SIGNING_SECRET:'other'},
  ]) {
    process.env={...fixture,SURF_IZIPAY_BUSINESS_KEY_PIN:pin,...change};
    assert.equal(paidKeySource(),null);
    assert.equal(liveTopUpConfig(app),null);
    await assert.rejects(izipayPaidCard('apple-google-pay').canIssue(800));
  }
  process.env={...fixture,SURF_IZIPAY_BUSINESS_KEY_PIN:pin};
  assert.deepEqual(businessKeyStatus(),{keyMaskMatches:true,keyOwnerMatches:true,businessKeyBound:true});
  assert.equal(paidKeySource(),'IZIPAY_FLEX_PILOT');
  assert.equal(pilotProduct(app,owner),'apple-google-pay');
  assert.equal(pilotProduct(app,owner,'virtual-card'),null);
  assert.equal(paidKeyAllows('apple-google-pay','surf-account-456',owner.email),false);
  assert.equal(paidKeyAllows('apple-google-pay',owner.subject,'other@example.invalid'),false);
  assert.equal(paidCheckoutConfig(),null);
  await assert.rejects(izipayPaidCard('apple-google-pay').issue(owner.email,'live-order'));
  await assert.rejects(izipayPaidTopUp().submit('card1',1500,'topup-order'));
  Object.assign(process.env,{SCORECHAIN_MODE:'required',SCORECHAIN_API_KEY:'fixture',SCORECHAIN_MIN_SCORE:'75'});
  assert.equal(paidCheckoutConfig().maxFeeCents,800);
  assert.equal(liveTopUpConfig(app).maxCents,6000);
  await assert.rejects(izipayPaidCard('virtual-card').issue(owner.email,'live-order'));
  await assert.rejects(izipayPaidCard('apple-google-pay').issue('other@example.invalid','live-order'));
  process.env.IZIPAY_FLEX_WEBHOOK_SECRET=fixture.IZIPAY_FLEX_PILOT_SIGNING_SECRET;
  assert.equal(paidWebhookSecret(),null);
  assert.equal(external.mock.callCount(),0);
});
