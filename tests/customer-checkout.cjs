// Full Strapi session, SQLite persistence and checkout. Mail and identity HTTP stay in process.
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const tmp = mkdtempSync(path.join(tmpdir(), 'surf-customer-'));
const secret = () => randomBytes(32).toString('hex');
const containerFixture = process.argv.includes('--container-postgres');
// Never inherit an operator's commercial account in a disposable checkout.
for (const key of ['MODE','API_KEY','MIN_SCORE']) delete process.env['SCORECHAIN_'+key];
Object.assign(process.env, {
  NODE_ENV: 'production',
  DATABASE_CLIENT: containerFixture ? 'postgres' : 'sqlite',
  ...(containerFixture
    ? {
        DATABASE_URL: process.env.SURF_TEST_POSTGRES_URL ?? 'postgres://postgres:ci-only@postgres/surf_customer_ci',
        DATABASE_SSL: 'false',
      }
    : {}),
  DATABASE_FILENAME: path.relative(
    process.cwd(),
    path.join(tmp, 'customer.db'),
  ),
  APP_KEYS: secret() + ',' + secret(),
  ADMIN_JWT_SECRET: secret(),
  API_TOKEN_SALT: secret(),
  TRANSFER_TOKEN_SALT: secret(),
  JWT_SECRET: secret(),
  ENCRYPTION_KEY: secret(),
  HOST: '127.0.0.1',
  PORT: '0',
  TRUST_PROXY: 'true',
  PUBLIC_URL: 'http://localhost:1337',
  SURF_EMAIL_OTP_ENABLED: 'true',
  SURF_ENVIRONMENT: 'staging',
  SURF_SEED_PRODUCTS: 'true',
  SURF_PROVIDER_MODE: 'sandbox',
  STRAPI_TELEMETRY_DISABLED: 'true',
});
async function checkReceiptLedger(connection) {
  const { postPaymentMovement: post, receiptLedgerReady } = require('../dist/src/finance/customer-ledger');
  const rollback = new Error('rollback ledger fixture');
  const tx = () => 'tron-mainnet:' + secret() + ':0';
  const ref = () => 'live-' + randomBytes(16).toString('hex');
  const row = {
    reference: ref(), customerRef: 'surf-account-6', receivedUnits: '5000000', sweepState: 'custody',
    checkoutKind: 'paid_izipay', productSlug: 'apple-google-pay', issuerProvider: 'izipay',
    issuerCardId: 'izipay:receipt_fixture', issuerFeeCents: 800,
  };
  await assert.rejects(connection.transaction(async trx => {
    const table = name => trx.withSchema('surf_customer_ledger').table(name);
    const funds = () => table('order_funds').where({order_ref:row.reference}).first(trx.raw('held_usdt_micro::text AS held'), 'treasury_confirmed');
    const blocked = (data, event = 'issuer_issued', evidence) =>
      assert.rejects(trx.transaction(t => post(t, data, event, evidence)),
        /movement_prerequisite_v3_fk|does not match the confirmed amount/);
    assert.equal(await receiptLedgerReady(trx), true);
    await blocked(row);
    await post(trx, row, 'aml_queued', tx());
    await blocked({...row, customerRef:'surf-account-7'});
    await blocked({...row, reference:ref()});
    await blocked({...row, productSlug:'virtual-card'});
    await blocked({...row, sweepState:'waiting_gas'});
    await blocked(row, 'customer_refunded', tx());
    await blocked({...row,topupGrossCents:500,topupObservedCents:490,topupReceiptId:'topup_fixture'}, 'topup_credited');
    const wrongAmount = {...row, reference:ref(), receivedUnits:'4999999'};
    await post(trx, wrongAmount, 'aml_queued', tx());
    await blocked({...wrongAmount, receivedUnits:'5000000'});
    await assert.rejects(trx.transaction(t => t.withSchema('surf_customer_ledger').table('movements').insert({
      owner_ref: row.customerRef, order_ref: wrongAmount.reference, kind: 'issue_revenue', from_receipt: true,
      currency: 'USDT', amount_minor: wrongAmount.receivedUnits, evidence_ref: row.issuerCardId,
      debit_account: 'customer_deposit_hold', credit_account: 'issuance_revenue',
    })), /movement_receipt_scope/);
    await post(trx, row, 'issuer_issued');
    await post(trx, row, 'issuer_issued');
    const entries = await table('movements').where({order_ref:row.reference}).orderBy('kind');
    assert.deepEqual(entries.map(m => [m.kind, m.previous_kind, m.from_receipt]), [
      ['deposit',null,false], ['issue_revenue','deposit',true], ['issuer_fee','issue_revenue',false],
    ]);
    assert.deepEqual(await funds(), {held:'0', treasury_confirmed:false});
    await post(trx, row, 'collected', tx());
    assert.deepEqual(await funds(), {held:'0', treasury_confirmed:true});
    await assert.rejects(trx.transaction(t => post(t, row, 'customer_refunded', tx())), /ledger_order_final_outcome/);
    await trx.raw('ALTER TABLE surf_customer_ledger.movements RENAME CONSTRAINT movement_prerequisite_v3_fk TO missing_marker');
    assert.equal(await receiptLedgerReady(trx), false);
    throw rollback;
  }), error => error === rollback);
  assert.equal(await receiptLedgerReady(connection), true);
}

async function main() {
  if (containerFixture) {
    const url = new URL(process.env.DATABASE_URL);
    assert.ok(['postgres', 'localhost', '127.0.0.1'].includes(url.hostname));
    if (process.argv.includes('--automatic')) {
      assert.ok(process.argv.includes('--business-pilot') && !process.argv.includes('--manual-review'));
      assert.equal(url.pathname, '/surf_auto_ci');
    } else assert.ok(url.pathname === '/surf_customer_ci' ||
      (process.argv.includes('--business-pilot') && ['/surf_business_ci','/surf_review_ci'].includes(url.pathname)));
    const { Client } = require('pg');
    const client = new Client({ connectionString: url.href });
    await client.connect();
    try {
      for (const migration of ['001-customer-ledger.sql','002-izipay-card-topup.sql','003-business-receipt.sql'])
        await client.query(readFileSync(path.join(__dirname, '../database/finance', migration), 'utf8'));
    } finally {
      await client.end();
    }
    process.env.SURF_CUSTOMER_LEDGER_ENABLED = 'true';
  }
  const app = await require('@strapi/core')
    .createStrapi({ appDir: process.cwd(), distDir: path.resolve('dist') })
    .load();
  const original = global.fetch,
    fundingMail = [], mail = new Map(),
    welcomes = new Map(), activations = [];
  try {
    if (containerFixture) await checkReceiptLedger(app.db.connection);
    const catalogQuery = app.db.query('api::card-product.card-product');
    const { upgradeFlexRetailPrice } = require('../dist/src/finance/product-price');
    const retailPrices = async () => (await catalogQuery.findMany({ orderBy: { sortOrder: 'asc' } }))
      .map(product => Number(product.priceUsd));
    const flex = { slug: 'virtual-card' };
    assert.deepEqual(await retailPrices(), [49.90, 59, 450]);
    await catalogQuery.updateMany({ where: flex, data: { priceUsd: 49 } });
    await app.store({ type: 'core', name: 'surf-receiving' }).set({ key: 'catalog-flex-retail-4990-v1', value: false });
    await upgradeFlexRetailPrice(app);
    assert.deepEqual(await retailPrices(), [49.90, 59, 450]);
    await catalogQuery.updateMany({ where: flex, data: { priceUsd: 49 } });
    await upgradeFlexRetailPrice(app);
    assert.deepEqual(await retailPrices(), [49, 59, 450]); // Subsequent admin price edits survive restarts.
    await catalogQuery.updateMany({ where: flex, data: { priceUsd: 49.90 } });
    const rates = async () => (await catalogQuery.findMany({orderBy:{sortOrder:'asc'}}))
      .map(p=>Number(p.topUpFeePercent));
    assert.deepEqual(await rates(),[3,3.5,3.5]);
    const {upgradeVirtualTopUpFees} = require('../dist/src/finance/top-up-settings');
    const virtual = {slug:{$in:['virtual-card','apple-google-pay']}};
    await catalogQuery.updateMany({where:virtual,data:{topUpFeePercent:4}});
    await app.store({type:'core',name:'surf-receiving'}).set({key:'catalog-top-up-300-350-v2',value:false});
    await upgradeVirtualTopUpFees(app);
    assert.deepEqual(await rates(),[3,3.5,3.5]);
    await catalogQuery.updateMany({where:virtual,data:{topUpFeePercent:4.25}});
    await upgradeVirtualTopUpFees(app);
    assert.deepEqual(await rates(),[4.25,4.25,3.5]);
    for (const [slug,topUpFeePercent] of [['virtual-card',3],['apple-google-pay',3.5]])
      await catalogQuery.updateMany({where:{slug},data:{topUpFeePercent}});
    await require('./live-deposit.cjs')(app);
    if (containerFixture && process.argv.includes('--business-pilot')) await require('./pilot-audit.cjs')(app);
    assert.equal(app.cron.jobs.filter((job) => job.name === 'customerWelcomeDelivery').length, 1);
    app.plugin('email').service('email').send = async (data) => {
      if (data.subject === 'Surf Card · Simulated top-up receipt') {
        fundingMail.push(data);
        if(fundingMail.length===2) throw new Error('Mail unavailable');
        return;
      }
      if (data.subject === 'Welcome to Surf Card') {
        assert.match(data.html, /Payment successful/);
        assert.doesNotMatch(data.html, /Spotify|24\.90/i);
      }
      if (data.subject === 'Surf Card security code') { mail.set(data.to,data.text.slice(0,6)); return; }
      if (data.subject === 'Your Surf Card is active · Test card') {
        activations.push(data);
      } else if (data.subject === 'Welcome to Surf Card') {
        assert.ok(data.html.includes('https://api.surf.cards/email/business-v3.png'));
        assert.ok(data.html.includes('href="https://surf.cards/dashboard/cards"'));
        assert.match(data.html, /Customer ID: surf-account-[1-9][0-9]*/);
        assert.ok(data.text.includes('https://surf.cards/dashboard/cards'));
        welcomes.set(data.to, (welcomes.get(data.to) || 0) + 1);
      } else {
        assert.equal(data.subject, 'Your Surf Card sign-in code');
        const code = data.text.match(/\b\d{6}\b/)[0];
        assert.ok(data.html.includes('>' + code + '</p>'));
        assert.ok(data.html.includes(data.text.match(/Valid until (.*?)\./)[1]));
        assert.doesNotMatch(data.html, /{{/);
        mail.set(data.to, code);
      }
    };
    await app.server.mount();
    const handler = app.server.app.callback();
    const server = require('node:http').createServer(handler);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    try {
      global.fetch = async (url, options) => {
        if (url !== 'https://api.surf.cards/api/users/me')
          return original(url, options);
        return original(base + '/api/users/me', { headers: options.headers });
      };
      async function post(route, body, headers = {}) {
        return original(base + route, {
          method: 'POST',
          headers: {
            origin: 'https://surf.cards',
            'x-forwarded-proto': 'https',
            'content-type': 'application/json',
            ...headers,
          },
          body: JSON.stringify(body),
        });
      }
      const auth = (action, data) =>
        post('/api/auth/email-code/' + action, data);
      const alice = 'buyer-a@example.test',
        bob = 'buyer-b@example.test';
      const ids = new Map();
      async function login(email) {
        const issued = await auth('request', { email });
        assert.equal(issued.status, 200);
        const { challenge } = await issued.json(),
          code = mail.get(email);
        assert.match(code, /^\d{6}$/);
        const wrong = (Number(code) + 1).toString().padStart(6, '0').slice(-6);
        assert.equal(
          (await auth('verify', { email, challenge, code: wrong })).status,
          401,
        );
        const response = await auth('verify', { email, challenge, code });
        assert.equal(response.status, 200);
        const identity = await response.json();
        assert.match(identity.customerId, /^surf-account-[1-9][0-9]*$/);
        if (ids.has(email)) assert.equal(identity.customerId, ids.get(email));
        ids.set(email, identity.customerId);
        const cookie = response.headers.get('set-cookie');
        assert.match(cookie, /; secure/i);
        assert.match(cookie, /httponly/i);
        assert.equal(
          (await auth('verify', { email, challenge, code })).status,
          401,
        );
        const refreshed = await post(
          '/api/auth/refresh',
          {},
          { cookie: cookie.split(';')[0] },
        );
        assert.equal(refreshed.status, 200);
        return (await refreshed.json()).jwt;
      }
      // Production disables password-based signups. A verified email must still create a customer.
      const permissionsStore = app.store({ type: 'plugin', name: 'users-permissions' });
      const advance = await permissionsStore.get({ key: 'advanced' });
      await permissionsStore.set({ key: 'advanced', value: { ...advance, allow_register: false } });
      const a = await login(alice),
        b = await login(bob);
      assert.equal((await auth('request', { email: alice })).status, 429);
      await app.db.query('api::email-challenge.email-challenge').updateMany({
        where: { challengeKey: { $notNull: true } },
        data: { issued: Date.now() - 61000 },
      });
      await login(alice);
      const localSignup = await post('/api/auth/local/register', {
        username: 'password-fixture', email: 'password-fixture@example.test', password: secret(),
      });
      assert.equal(localSignup.ok, false);
      const customer = await app.db.query('plugin::users-permissions.user').findOne({
        where: { email: alice }, populate: ['role'],
      });
      assert.equal(customer.role.type, 'authenticated');
      assert.equal(customer.confirmed, true);
      process.env.SURF_EMAIL_OTP_SIGNUP_ENABLED = 'false';
      const pausedEmail = 'paused@example.test';
      const paused = await (await auth('request', { email: pausedEmail })).json();
      const denied = await auth('verify', { email: pausedEmail, challenge: paused.challenge, code: mail.get(pausedEmail) });
      assert.equal(denied.status, 403);
      assert.equal((await denied.json()).code, 'registration_unavailable');
      assert.equal(await app.db.query('plugin::users-permissions.user').count({ where: { email: pausedEmail } }), 0);
      delete process.env.SURF_EMAIL_OTP_SIGNUP_ENABLED;
      assert.equal(welcomes.size, 0);
      const queued = await app.db.query('api::customer-welcome.customer-welcome').findMany();
      assert.equal(queued.length, 2);
      for (const row of queued)
        assert.ok(Math.abs(Date.parse(row.retryAt) - Date.parse(row.createdAt) - 3600000) < 2000);
      const api = (jwt, action, data = {}) =>
        post(
          '/surf-account-invoices/' + action,
          data,
          jwt ? { authorization: 'Bearer ' + jwt } : {},
        );
      const receipt = async (jwt, action, data) => {
        const res = await api(jwt, action, data);
        assert.equal(res.status, 200, action);
        return res.json();
      };
      assert.equal((await api(null, 'list')).status, 401);
      const nonce = randomUUID().replaceAll('-', ''),
        input = {
          nonce,
          slug: 'virtual-card',
          quantity: 1,
          totalCents: 1,
          cardholderEmail: bob,
        };
      const first = await receipt(a, 'create', input),
        second = await receipt(b, 'create', input);
      assert.equal(first.totalCents, 4990);
      assert.equal(first.state, 'awaiting');
      assert.equal(first.receipt, undefined);
      assert.match(first.qr, /^data:image\/svg\+xml/);
      assert.notEqual(first.address, second.address);
      assert.match(first.address, /^TEST-TRON-/);
      assert.equal(
        (await receipt(a, 'create', input)).reference,
        first.reference,
      );
      assert.equal(
        (await api(b, 'view', { reference: first.reference })).status,
        404,
      );
      assert.equal(
        (await api(b, 'simulate', { reference: first.reference })).status,
        404,
      );
      const paid = await receipt(a, 'simulate', { reference: first.reference });
      assert.equal(paid.state, 'paid');
      assert.equal(paid.receipt.reference, 'SIM-' + first.reference);
      assert.equal(paid.receipt.amountCents, 4990);
      assert.ok(Number.isFinite(Date.parse(paid.receipt.receivedAt)));
      for (const action of ['simulate', 'view']) {
        assert.deepEqual((await receipt(a, action, { reference: first.reference })).receipt, paid.receipt);
      }
      const wallet = jwt => receipt(jwt,'portfolio',{});
      const before = await wallet(a);
      assert.equal(before.balanceCents,0);
      assert.deepEqual(before.fundingHistory,[]);
      assert.equal(before.issuanceRevenueCents,4990);
      assert.equal(before.cards.length,1);
      assert.equal(before.cards[0].retailBps,300);
      for (const slug of ['virtual-card','apple-google-pay'])
        assert.equal(before.catalog.find(p=>p.slug===slug)?.retailBps,slug==='virtual-card'?300:350);
      assert.equal((await wallet(b)).cards.length,0);
      const claim = token => receipt(token,'portfolio',{view:'claim-dashboard-tour'});
      assert.deepEqual(await claim(a),{show:true});
      assert.deepEqual(await claim(a),{show:false});
      assert.deepEqual(await claim(b),{show:true});
      const topUp = {saleReference:first.reference,cardNumber:1,grossCents:100000,retailBps:300,nonce:randomUUID().replaceAll('-','')};
      assert.equal((await api(b,'fund',topUp)).status,404);
      assert.equal((await api(a,'fund',{...topUp,cardNumber:2})).status,404);
      assert.equal((await api(a,'fund',{...topUp,retailBps:100})).status,422);
      assert.equal((await api(a,'fund',{...topUp,retailBps:350})).status,422);
      const control = {saleReference:first.reference, cardNumber:1, status:'frozen'};
      const name = {...control, nickname:'Travel'};
      assert.equal((await api(b,'card-name',name)).status,404);
      assert.equal((await receipt(a,'card-name',name)).nickname,'Travel');
      assert.equal((await wallet(a)).cards[0].nickname,'Travel');
      assert.equal((await api(a,'card-name',{...name,nickname:'x'.repeat(41)})).status,422);
      assert.equal((await receipt(a,'card-name',{...name,nickname:''})).nickname,'');
      assert.equal((await api(b,'card-status',control)).status,404);
      assert.equal((await api(a,'card-status',{...control,cardNumber:2})).status,404);
      assert.equal((await receipt(a,'card-status',control)).status,'frozen');
      assert.equal((await wallet(a)).cards[0].status,'frozen');
      assert.equal((await api(a,'fund',topUp)).status,422);
      assert.equal((await receipt(a,'card-status',{...control,status:'active'})).status,'active');
      const funded = await receipt(a,'fund',topUp);
      assert.equal(funded.creditedCents,97000);
      const posted = await app.db.query('api::card-top-up.card-top-up').findOne({where:{reference:funded.reference}});
      assert.equal(posted.surfRevenueCents,1500);
      assert.equal(posted.issuerCents,98500);
      assert.equal(posted.providerFeeCents,1500);
      assert.equal(funded.surfRevenueCents,undefined);
      const { salesOverview } = require('../dist/src/finance/sales');
      const overview = await salesOverview(app);
      assert.equal(overview.simulatedTotals.issuance,4990);
      assert.deepEqual(overview.simulatedTotals,{issuance:4990,gross:100000,credited:97000,surf:1500,issuer:98500});
      assert.equal((await receipt(a,'fund',topUp)).reference,funded.reference);
      assert.equal((await api(a,'fund',{...topUp,grossCents:120000})).status,422);
      assert.equal(fundingMail.length,1);
      assert.equal(fundingMail[0].to,alice);
      for(const part of ['Simulation only','Flex+','1000.00 USDT','$30.00','$970.00',funded.reference])
        assert.ok(fundingMail[0].text.includes(part));
      const after = await wallet(a);
      assert.equal(after.balanceCents,97000);
      assert.equal(after.cards[0].balanceCents,97000);
      assert.deepEqual(after.fundingHistory,[{
        reference:funded.reference, saleReference:first.reference, cardNumber:1,
        creditedCents:97000, createdAt:funded.createdAt
      }]);
      assert.deepEqual((await wallet(b)).fundingHistory,[]);
      const summary = await receipt(a,'portfolio',{view:'summary'});
      assert.equal(summary.balanceCents,after.balanceCents);
      assert.equal(summary.lastFundingReference,funded.reference);
      assert.deepEqual(summary.cards,after.cards);
      assert.equal(summary.fundingHistory,undefined);
      const fundingPage = await receipt(a,'portfolio',{view:'history',saleReference:first.reference,cardNumber:1});
      assert.deepEqual(fundingPage,{items:after.fundingHistory,nextBefore:null});
      assert.deepEqual(await receipt(b,'portfolio',{view:'history',saleReference:first.reference,cardNumber:1}),{items:[],nextBefore:null});
      assert.equal((await receipt(a,'portfolio',{view:'fund-status',nonce:topUp.nonce})).receipt.reference,funded.reference);
      assert.equal((await receipt(b,'portfolio',{view:'fund-status',nonce:topUp.nonce})).receipt,null);
      assert.equal(after.issuanceRevenueCents,4990);
      assert.equal((await wallet(b)).balanceCents,0);
      const { relayPaidActivations, inspectActivationReceipt } = require('../dist/src/finance/activation-receipt');
      const { acceptActivation, deliverActivationMails } = require('../dist/src/customer/activation-mail');
      const upstreamFetch = global.fetch;
      let proof, paymentRelayUp = false;
      try {
        global.fetch = async (url, options) => {
          const ticket = options.headers.Authorization.slice(7);
          if (url === 'https://api.surf.cards/api/card-activations/receive') {
            proof = ticket;
            if (!paymentRelayUp) return new Response(null, { status: 503 });
            return new Response(null, { status: await acceptActivation(app, ticket) });
          }
          if (url === 'https://surf.cards/dashboard/payment-lab/activation-receipt') {
            const result = await inspectActivationReceipt(app, ticket);
            return Response.json(result, { status: result ? 200 : 404 });
          }
          throw Error('Unexpected external request in activation fixture');
        };
        const sales = app.db.query('api::card-sale.card-sale');
        const target = { where: { reference: first.reference } };
        assert.equal(await relayPaidActivations(app), true);
        assert.equal(activations.length, 0);
        const bad = proof.slice(0, -1) + (proof.endsWith('A') ? 'B' : 'A');
        assert.equal(await acceptActivation(app, bad), 404);
        await sales.update({ ...target, data: { activationNotifyAt: new Date().toISOString() } });
        paymentRelayUp = true;
        assert.equal(await relayPaidActivations(app), false);
        assert.equal(await acceptActivation(app, proof), 202);
        assert.equal(await acceptActivation(app, proof), 202);
        await deliverActivationMails({ strapi: app });
        await deliverActivationMails({ strapi: app });
        assert.equal(activations.length, 1);
        assert.equal(activations[0].to, alice);
        assert.match(activations[0].html,/Flex\+/);
        assert.match(activations[0].html,/flex-plus-v3.png/);
        assert.match(activations[0].html,/No funds were moved/);
        assert.doesNotMatch(activations[0].html,/Apple Pay|Google Pay|Spotify|{{/);
        assert.ok(activations[0].html.includes(first.reference));
        assert.equal(await sales.count({ where: { activationNotifyAt: { $notNull: true } } }), 0);
      } finally { global.fetch = upstreamFetch; }
      const history = await receipt(b, 'list');
      assert.equal(history.customerId, ids.get(bob));
      assert.equal(history.cardholderEmail, bob);
      assert.equal(history.sales.length, 1);
      assert.equal(history.sales[0].paidAt, null);
      const db = app.db.query('api::card-sale.card-sale');
      assert.equal(
        (await db.findOne({ where: { reference: first.reference } }))
          .cardholderEmail,
        alice,
      );
      await db.update({
        where: { reference: second.reference },
        data: { expiresAt: new Date(Date.now() - 10000).toISOString() },
      });
      assert.equal(
        (await api(b, 'simulate', { reference: second.reference })).status,
        422,
      );
      await db.update({
        where: { reference: second.reference },
        data: { checkoutMode: 'tron_nile' },
      });
      assert.equal(
        (await api(b, 'simulate', { reference: second.reference })).status,
        422,
      );
      assert.equal(
        (await db.findOne({ where: { reference: first.reference } }))
          .sweepState,
        'simulated',
      );
      // Different browsers requesting this address must be able to use the same letter.
      const tabsEmail = 'two-tabs@example.test';
      const firstTab = await (
        await auth('request', { email: tabsEmail })
      ).json();
      const sameCode = mail.get(tabsEmail);
      const secondTab = await (
        await auth('request', { email: tabsEmail })
      ).json();
      assert.equal(firstTab.sent, true);
      assert.equal(secondTab.sent, false);
      assert.equal(secondTab.challenge, firstTab.challenge);
      assert.equal(secondTab.expiresAt, firstTab.expiresAt);
      const whereTab = { challengeKey: 'v2:' + firstTab.challenge };
      const store = app.db.query('api::email-challenge.email-challenge');
      const guess = sameCode === '000000' ? '111111' : '000000';
      const incorrect = await auth('verify', {
        email: tabsEmail,
        challenge: secondTab.challenge,
        code: guess,
      });
      assert.equal((await incorrect.json()).code, 'incorrect_code');
      await store.updateMany({
        where: whereTab,
        data: { issued: Date.now() - 61000 },
      });
      const resent = await (await auth('request', { email: tabsEmail })).json();
      assert.equal(resent.sent, true);
      assert.equal(resent.challenge, firstTab.challenge);
      assert.equal(resent.expiresAt, firstTab.expiresAt);
      assert.equal(sameCode, mail.get(tabsEmail));
      assert.equal((await store.findOne({ where: whereTab })).attempts, 1);
      const accepted = await auth('verify', {
        email: tabsEmail,
        challenge: firstTab.challenge,
        code: sameCode,
      });
      assert.equal(accepted.status, 200);
      const replay = await auth('verify', {
        email: tabsEmail,
        challenge: resent.challenge,
        code: sameCode,
      });
      assert.equal(replay.status, 401);
      assert.equal((await replay.json()).code, 'request_new_code');
      const other = 'verify-limits@example.test',
        request = await auth('request', { email: other }),
        { challenge } = await request.json();
      const correct = mail.get(other),
        bad = correct === '000000' ? '111111' : '000000';
      for (let i = 0; i < 5; i++)
        assert.equal(
          (await auth('verify', { email: other, challenge, code: bad })).status,
          401,
        );
      assert.equal(
        (await auth('verify', { email: other, challenge, code: correct }))
          .status,
        401,
      );
      for (let i=0; i<20; i++) await receipt(a, 'fund', {...topUp, nonce:randomUUID().replaceAll('-','')});
      const newest = await receipt(a,'portfolio',{view:'history'});
      assert.equal(newest.items.length,20);
      assert.ok(Number.isInteger(newest.nextBefore));
      const oldest = await receipt(a,'portfolio',{view:'history',before:newest.nextBefore});
      assert.equal(oldest.nextBefore,null);
      assert.deepEqual(oldest.items,after.fundingHistory);
      assert.equal((await receipt(a,'portfolio',{view:'summary'})).balanceCents,21*97000);
      await require('./issuer-api-http.cjs')({app,base,original,post});
      await require('./nile-sweep.cjs')(app);
      await require('./customer-factor.cjs')({app,auth,post,mail,login,base,original});
      await require('./issuer-operations.cjs')(app,post);
      await require('./issuer-journal.cjs')(app,{post,original,base});
      await require('./issuer-card-access.cjs')(app);
      console.log(
        'PASS: one-time mail codes, sessions, attempts, identity isolation, QR, idempotent receipts, expiry and Nile separation',
      );
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  } finally {
    global.fetch = original;
    await app.destroy();
    rmSync(tmp, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
