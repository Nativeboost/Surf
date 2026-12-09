const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { accountInvoices } = require('../dist/src/customer/invoice');
const { issueCode, redeemCode } = require('../dist/src/customer/email-code');
const { reconcileApprovedCard, refreshIssuedCards } = require('../dist/src/finance/live-issuer');

module.exports = async function testIssuer(app,owner,other,reference,unpaid) {
  const store = app.db.query('api::live-deposit.live-deposit');
  const mail = require('nodemailer');
  const originalTransport = mail.createTransport;
  const fetchOriginal = global.fetch;
  const bin = '999991';
  const credentials = {id:'card_fixture',pan:'4000000000000042',cvv:'000',exp_month:10,exp_year:2030};
  const cards = [];
  let code, creates = 0, revealCalls = 0, loseResponse = false, walletSupported = true;
  const setRef = ref => {process.env.SURF_ISSUER_APPROVED_INVOICE = ref;};
  const read = ref => store.findOne({where:{reference:ref}});
  try {
    Object.assign(process.env,{SURF_CARD_SMTP_URL:'smtps://user:fixture@example.test',SURF_CARD_MAIL_FROM:'surf@example.test',SURF_ISSUER_PILOT_TOKEN:'fixture',SURF_ISSUER_VIRTUAL_BIN:bin,SURF_ISSUER_WALLET_BIN:bin});
    global.fetch = async (url,init) => {
      assert.equal(init.headers.Authorization,'Bearer fixture');
      const path = new URL(url).pathname.replace('/api/v1/','');
      assert.equal(new URL(url).origin,'https://usdtcryptocard.com');
      if (path === 'bins') return Response.json({data:[{id:bin,apple_pay:walletSupported,google_pay:true}]});
      if (path === 'cards' && init.method === 'POST') {
        creates++;
        const req = JSON.parse(init.body);
        assert.equal(req.bin_id,bin);
        assert.equal(req.amount,50);
        assert.equal(req.label,init.headers['X-Idempotency-Key']);
        assert.equal(req.metadata.surf_order,req.label);
        const card = {id:creates===1?credentials.id:'card_fixture_2',label:req.label,bin_id:bin,network:'visa',last4:'0042',status:'active'};
        cards.push(card);
        if (loseResponse) throw Error('Connection lost after create');
        return Response.json({...card,...credentials});
      }
      if (path === 'cards') return Response.json({data:cards,page:1,per_page:100,total:cards.length});
      if (path === 'cards/'+credentials.id) return Response.json(cards[0]);
      if (path === 'cards/'+credentials.id+'/details') { revealCalls++; return Response.json(credentials); }
      throw Error('Unexpected issuer route');
    };
    mail.createTransport = options => {
      assert.ok(options.secure && options.requireTLS);
      return {close(){},async sendMail(msg){ assert.equal(msg.to,owner.email); code=msg.text.match(/Enter (\d{6})/)[1]; }};
    };
    await reconcileApprovedCard(app);
    setRef(unpaid); await reconcileApprovedCard(app);
    assert.equal(creates,0);
    setRef(reference);
    await Promise.all([reconcileApprovedCard(app),reconcileApprovedCard(app)]);
    await reconcileApprovedCard(app);
    assert.equal(creates,1);
    const row = await read(reference);
    assert.equal(row.issuerState,'issued');
    assert.equal(row.issuerStatus,'active');
    assert.equal(row.issuerLoadCents,5000);
    assert.equal((await accountInvoices(app,owner,'view',{reference})).state,'issued');
    const info = await accountInvoices(app,owner,'portfolio',{view:'summary'});
    assert.equal(info.liveCards[0].last4,'0042');
    assert.equal((await accountInvoices(app,other,'portfolio',{view:'summary'})).liveCards,undefined);
    assert.doesNotMatch(JSON.stringify([row,info]),/4000000000000042|"cvv"/);
    assert.equal(await accountInvoices(app,other,'card-code',{reference}),null);
    const challenge = await accountInvoices(app,owner,'card-code',{reference});
    assert.equal(typeof code,'string');
    const body = {reference,challenge:challenge.challenge,code};
    assert.equal(await accountInvoices(app,other,'card-details',body),null);
    assert.equal(await redeemCode(app,owner.email,body.challenge,code),'request_new_code');
    const login = await issueCode(app,owner.email,'fixture',async()=>{});
    await assert.rejects(accountInvoices(app,owner,'card-details',{...body,challenge:login.challenge}));
    assert.equal(revealCalls,0);
    assert.deepEqual(await accountInvoices(app,owner,'card-details',body),{
      pan:credentials.pan,cvv:credentials.cvv,expMonth:10,expYear:2030});
    await assert.rejects(accountInvoices(app,owner,'card-details',body));
    assert.equal(revealCalls,1);

    // An eligible second order uses the wallet BIN. A lost response is recovered by reads only.
    const second = 'live-'+randomUUID().replaceAll('-','');
    await store.create({data:{reference:second,documentId:randomUUID(),address:'fixture-recovery-only',addressIndex:99999,
      customerRef:owner.subject,customerEmail:owner.email,openedAt:row.openedAt,expiresAt:row.expiresAt,
      productName:'Apple & Google Pay',productSlug:'apple-google-pay',totalCents:100,receivedUnits:'1000000',
      paymentState:'confirmed',txId:'b'.repeat(64),issuerState:'issuer_pending'}});
    setRef(second); walletSupported=false;
    await reconcileApprovedCard(app);
    assert.equal(creates,1);
    walletSupported=true; loseResponse=true;
    await reconcileApprovedCard(app);
    assert.equal((await read(second)).issuerState,'issuer_review');
    await store.update({where:{reference:second},data:{issuerCheckAt:new Date(0)}});
    await reconcileApprovedCard(app); await reconcileApprovedCard(app);
    assert.equal((await read(second)).issuerState,'issued');
    assert.equal(creates,2);
    cards[0].status='frozen';
    await store.update({where:{reference},data:{issuerCheckAt:new Date(0)}});
    await refreshIssuedCards(app);
    assert.equal((await read(reference)).issuerStatus,'frozen');
    assert.equal(revealCalls,1);
  } finally {
    mail.createTransport=originalTransport; global.fetch=fetchOriginal;
    for (const key of ['SURF_CARD_SMTP_URL','SURF_CARD_MAIL_FROM','SURF_ISSUER_PILOT_TOKEN','SURF_ISSUER_VIRTUAL_BIN','SURF_ISSUER_WALLET_BIN','SURF_ISSUER_APPROVED_INVOICE']) delete process.env[key];
  }
};
