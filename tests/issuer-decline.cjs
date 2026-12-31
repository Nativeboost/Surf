const assert = require('node:assert/strict');
const { test } = require('node:test');
const { CardIssueDenied, requestJson } = require('../dist/src/finance/issuers/contract');
const izipay = require('../dist/src/finance/issuers/izipay');
const keys = require('../dist/src/finance/issuers/paid-key');
const policy = require('../dist/src/finance/paid-card-policy');
const events = require('../dist/src/finance/payment-events');
const { reconcilePaidCards } = require('../dist/src/finance/paid-card-issuance');
const { recordBusinessClosure } = require('../dist/src/finance/business-issuer-closure');
const { recentLiveDeposits, liveInvoice } = require('../dist/src/finance/live-deposit');
const path = 'https://izipay.me/api/v1/cards/issue';
const closed = { success:false, error:{ message:'This card type is closed for new cards. Please choose another card type. private-issuer-text' } };

test('only an explicit issue decline identifies closure and no raw response escapes', async t => {
  let payload = closed, status = 403;
  t.mock.method(global,'fetch',async()=>payload ? Response.json(payload,{status}) : new Response('private-issuer-text',{status}));
  const expect = reason => error => {
    assert.equal(error instanceof CardIssueDenied, !!reason);
    assert.equal(error.reason, reason);
    assert.doesNotMatch(error.message+JSON.stringify(error),/private-issuer-text/);
    return true;
  };
  await assert.rejects(requestJson(path,{},'{}'),expect('card_type_closed'));
  await assert.rejects(requestJson(path,{}),expect());
  await assert.rejects(requestJson(path.replace('issue','other'),{},'{}'),expect());
  status = 503;
  await assert.rejects(requestJson(path,{},'{}'),expect());
  status = 403;
  for (payload of [null,{success:false,error:{message:'Access denied'}},{...closed,success:true}])
    await assert.rejects(requestJson(path,{},'{}'),expect('issuer_forbidden'));
});

function matches(row, where) {
  return Object.entries(where).every(([key,v]) => {
    if (key === '$or') return v.some(w=>matches(row,w));
    if (key === '$and') return v.every(w=>matches(row,w));
    if (v?.$in) return v.$in.includes(row[key]);
    if (v?.$null) return row[key] == null;
    if (v?.$lte) return row[key] != null && row[key] <= v.$lte;
    if (v?.$gt != null) return row[key] > v.$gt;
    return row[key] === v;
  });
}
function fixture(t) {
  const row = { id:1, customerEmail:'buyer@example.invalid', customerRef:'surf-account-10',
    reference:'live-'+'a'.repeat(32), checkoutKind:policy.paidCheckout, productSlug:policy.businessProduct,
    issuerProvider:'izipay', issuerState:'issuing', paymentState:'confirmed', amlStatus:'clear',
    amlProvider:'manual_business_v1', sweepState:'custody', issuerFeeLimitCents:800, totalCents:500,
    issuerAttempts:0, issuerAttemptAt:new Date(), txId:'e'.repeat(64), transferIndex:0 };
  const flow = { row, calls:0, writes:[], actor:'admin:8', funds:true, noCard:true, match:{ state:'absent' } };
  const app = { log:{warn:assert.fail}, db:{dialect:{client:'sqlite'},transaction:fn=>fn({trx:{}}),
    query:uid=>uid===events.events ? { findOne:async()=>({eventKind:'take',details:{actor:flow.actor}}) } :
      uid===policy.liveOrders ? {findOne:async({where})=>matches(row,where)?{...row}:null,
        findMany:async({where})=>matches(row,where)?[{...row}]:[]} : {findMany:async()=>[]} }};
  flow.app=app;
  t.mock.method(keys,'businessKeyStatus',()=>({businessKeyBound:true}));
  t.mock.method(keys,'paidKeyAllows',(_,ref)=>ref==='surf-account-10');
  t.mock.method(policy,'issuanceConfig',()=>({maxFeeCents:800,dailyBudgetCents:800}));
  t.mock.method(policy,'releasablePayment',()=>true);
  t.mock.method(policy,'confirmedOrderFunds',async()=>flow.funds);
  t.mock.method(policy,'pilotProduct',()=>policy.businessProduct);
  t.mock.method(require('../dist/src/finance/manual-aml-evidence'),'directBusinessIssue',()=>true);
  t.mock.method(events,'transition',async(_app,id,kind,{where,data},extra)=>{
    if (id!==row.id || !matches(row,where)) return {count:0};
    flow.writes.push({kind,data,extra});
    Object.assign(row,data);
    return {count:1};
  });
  t.mock.method(izipay,'izipayPaidCard',()=>({
    noOpenCard:async()=>flow.noCard, canIssue:async()=>true,
    find:async()=>{if (!flow.match) throw Error('unavailable');return flow.match;},
    issue:async()=>{flow.calls++;throw new CardIssueDenied('card_type_closed');},
  }));
  return flow;
}

test('one denied write, read-only rechecks and a verified late issue keep the same paid order',async t=>{
  const f=fixture(t);
  await reconcilePaidCards(f.app);
  assert.equal(f.row.issuerReviewReason,'card_type_closed');
  assert.equal(f.row.issuerState,'issuer_review');
  assert.equal(f.row.issuerLease,null);
  assert.equal(f.row.issuerAttempts,1);
  assert.deepEqual(f.writes.at(-1).extra,{issuerHttpStatus:403});
  for (const match of [{state:'absent'},null,{state:'unknown'}]) {
    f.match=match;
    f.row.issuerCheckAt=new Date(0);
    await reconcilePaidCards(f.app);
    assert.equal(f.row.issuerReviewReason,'card_type_closed');
    assert.equal(f.row.paymentState,'confirmed');
    assert.equal(f.writes.at(-1).kind,'issuer_check_deferred');
  }
  f.match={state:'issued',id:'card_fixture',feeCents:800,last4:'0123',frozen:false};
  f.row.issuerCheckAt=new Date(0);
  await reconcilePaidCards(f.app);
  assert.equal(f.row.issuerState,'issued');
  assert.equal(f.row.issuerReviewReason,null);
  assert.equal(f.calls,1);
});

test('legacy attestation requires the assigned operator, pinned order, verified funds and empty issuer list',async t=>{
  const f=fixture(t);
  Object.assign(f.row,{issuerState:'issuer_review',issuerReviewReason:'issuer_confirmation_unavailable',issuerAttempts:3});
  const attest=(id='12345',confirmed=true)=>recordBusinessClosure(f.app,f.row.reference,id,confirmed,'admin:8');
  await assert.rejects(attest('invalid'));
  await assert.rejects(attest('12345',false));
  for (const [field,bad] of [['actor','admin:9'],['noCard',false],['funds',false]]) {
    const orig=f[field]; f[field]=bad; await assert.rejects(attest()); f[field]=orig;
  }
  for (const [field,bad] of [['customerRef','surf-account-99'],['issuerLease','in-use'],['issuerAttempts',2],
      ['issuerCardId','card_other'],['additionalPaymentReview',true],['issuerFeeCents',800],['refundedAt',new Date()]]) {
    const orig=f.row[field]; f.row[field]=bad; await assert.rejects(attest()); f.row[field]=orig;
  }
  assert.equal(f.writes.length,0);
  await attest();
  await assert.rejects(attest());
  assert.equal(f.calls,0);
  assert.equal(f.writes.length,1);
  assert.deepEqual(f.writes[0].extra,{actor:'admin:8',issuerHttpStatus:403,issuerRequestId:'12345'});
  assert.equal(f.row.issuerReviewReason,'card_type_closed');
  assert.equal(f.row.paymentState,'confirmed');
});

test('invoice and portfolio share an allowlisted block only on a paid Business review',async t=>{
  const f=fixture(t), buyer={subject:f.row.customerRef,email:f.row.customerEmail};
  Object.assign(f.row,{issuerState:'issuer_review',issuerReviewReason:'card_type_closed'});
  const invoice=()=>liveInvoice(f.app,buyer,f.row.reference);
  assert.equal((await invoice()).address,null);
  for (const [reason,blocked] of [['card_type_closed',true],['issuer_forbidden',true],['internal_only',false]]) {
    f.row.issuerReviewReason=reason;
    const [order]=await recentLiveDeposits(f.app,buyer);
    assert.equal(order.issuerBlock,blocked?reason:undefined);
    assert.equal((await invoice()).issuerBlock,order.issuerBlock);
    assert.equal(order.issuerReviewReason,undefined);
  }
  f.row.issuerReviewReason='card_type_closed';
  f.row.refundedAt=new Date();
  assert.equal((await invoice()).issuerBlock,undefined);
  assert.equal((await invoice()).state,'refunded');
});
