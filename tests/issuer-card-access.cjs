// All card numbers and tokens here are inert fixtures. No issuer or SMTP network.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { cardRequisites } = require('../dist/src/finance/live-issuer');
const { storedCardId } = require('../dist/src/finance/issuers/registry');
const { issueCode } = require('../dist/src/customer/email-code');
module.exports = async (app) => {
  const original = global.fetch;
  const config = {
    SURF_ISSUER_PILOT_TOKEN: 'test-legacy',
    IZIPAY_CARD_KEY: 'izpk_live_fixture',
    SURF_FLEX_ISSUER: 'izipay',
  };
  const saved = Object.fromEntries(
    Object.keys(config).map((k) => [k, process.env[k]]),
  );
  Object.assign(process.env, config);
  try {
    const buyer = {
      subject: 'surf-account-84673',
      email: 'card-fixture@example.test',
    };
    const store = app.db.query('api::live-deposit.live-deposit');
    const external = 'card_shared';
    let count = 0;
    for (const legacy of [true, false]) {
      const reference = 'live-' + randomBytes(16).toString('hex');
      const issuerCardId = storedCardId(
        legacy ? 'usdtcryptocard' : 'izipay',
        external,
      );
      const issuerLast4 = legacy ? '0042' : '0075';
      await store.create({
        data: {
          reference,
          address: reference,
          addressIndex: legacy ? 80001 : 80002,
          productSlug: 'virtual-card',
          productName: 'Virtual Card',
          paymentState: 'confirmed',
          customerRef: buyer.subject,
          customerEmail: buyer.email,
          openedAt: new Date(),
          expiresAt: new Date(),
          totalCents: 100,
          issuerCardId,
          issuerState: 'issued',
          issuerLast4,
          issuerNetwork: 'mastercard',
          issuerBin: '900001',
          ...(legacy ? {} : { issuerProvider: 'izipay' }),
        },
      });
      const purpose = JSON.stringify([
        'card-details',
        buyer.subject,
        reference,
        issuerCardId,
      ]);
      let otp;
      const challenge = await issueCode(
        app,
        buyer.email,
        buyer.subject,
        async (_, code) => {
          otp = code;
        },
        purpose,
      );
      const input = {
        challenge: challenge.challenge,
        code: otp,
        reference,
        issuerProvider: legacy ? 'izipay' : 'usdtcryptocard',
      };
      const cardNumber = '0'.repeat(12) + issuerLast4;
      global.fetch = async (url, opts) => {
        count++;
        if (legacy) {
          assert.equal(opts.headers.Authorization, 'Bearer test-legacy');
          const base = 'https://usdtcryptocard.com/api/v1/cards/' + external;
          if (url === base)
            return Response.json({
              id: external,
              status: 'active',
              bin_id: '900001',
              label: reference,
              network: 'mastercard',
              last4: issuerLast4,
            });
          assert.equal(url, base + '/details');
          return Response.json({
            id: external,
            pan: cardNumber,
            cvv: '000',
            exp_month: 12,
            exp_year: 2030,
          });
        }
        assert.equal(opts.headers.Authorization, 'Bearer izpk_live_fixture');
        assert.equal(url, 'https://izipay.me/api/v1/cards/' + external);
        return Response.json({
          success: true,
          data: {
            card_id: external,
            client_card_ref: reference,
            payment_status: 'paid',
            issue_status: 'issued',
            card: {
              number: cardNumber,
              cvv: '000',
              last4: issuerLast4,
              brand: 'mastercard',
              is_frozen: false,
              exp_month: '12',
              exp_year: '2030',
            },
          },
        });
      };
      assert.equal(
        await cardRequisites(
          app,
          { ...buyer, subject: 'surf-account-2' },
          'card-details',
          input,
        ),
        null,
      );
      const reveal = await cardRequisites(app, buyer, 'card-details', input);
      assert.equal(reveal.pan, cardNumber);
      await assert.rejects(
        cardRequisites(app, buyer, 'card-details', input),
        /Invalid or expired code/,
      );
      const row = await store.findOne({ where: { reference } });
      assert.equal(row.issuerStatus, 'active');
      assert.ok(!JSON.stringify(row).includes(cardNumber));
    }
    assert.equal(count, 3);
    console.log(
      'PASS: per-card routing, legacy fallback, customer isolation and OTP consumption',
    );
  } finally {
    global.fetch = original;
    for (const [k, v] of Object.entries(saved))
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  }
};
