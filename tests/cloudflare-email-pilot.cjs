const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { sendLifecycleMail, UnknownDelivery } = require('../dist/src/customer/lifecycle-mail');
const { cardNotice } = require('../dist/src/customer/activation-template');
const originalFetch = global.fetch;
const local = [], remote = [], logs = [];
const app = {
  plugin: () => ({ service: () => ({ send: async message => local.push(message.to) }) }),
  log: { info: message => logs.push(message) },
};
const to = 'pilot@example.test';
const message = { to, subject: 'test', text: 'text', html: '<p>text</p>' };
function checkCardImage(html, name) {
  const file = name + '-v3.png';
  assert.ok(html.includes('src="https://api.surf.cards/email/' + file + '"'));
  const image = readFileSync('public/email/' + file);
  assert.equal(image.toString('hex', 0, 8), '89504e470d0a1a0a');
  // Rendered at 3x the 260px slot in the email template.
  assert.deepEqual([image.readUInt32BE(16), image.readUInt32BE(20)], [780, 492]);
}
Object.assign(process.env, {
  SURF_WELCOME_PREVIEW_TO: to, SURF_CF_EMAIL_ACCOUNT_ID: 'a'.repeat(32), SURF_CF_EMAIL_TOKEN: 'fixture-only',
});
(async () => {
  global.fetch = async (url, options) => {
    assert.equal(new URL(url).hostname, 'api.cloudflare.com');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.Authorization, 'Bearer fixture-only');
    const body = JSON.parse(options.body);
    assert.equal(body.from, 'cards@notify.surf.cards');
    remote.push(body.to);
    return Response.json({ success: true, result: { message_id: 'fixture', delivered: [body.to] } });
  };
  await sendLifecycleMail(app, { ...message, to: 'other@example.test' });
  await sendLifecycleMail(app, message);
  await sendLifecycleMail(app, { ...message, to: 'customer@example.test' }, 'sign-in');
  await sendLifecycleMail(app, { ...message, to: 'receipt@example.test' }, 'funding');
  const invoice = 'live-' + 'a'.repeat(32);
  const business = await cardNotice('public', 'apple-google-pay', 'active', invoice);
  checkCardImage(business.html, 'business');
  assert.match(business.html, /Active · Ready for Apple Pay &amp; Google Pay/);
  assert.match(business.html, /href="https:\/\/surf.cards\/dashboard\/cards"/);
  assert.doesNotMatch(business.html, /{{|test card|simulat|flex-plus/i);
  for (const product of ['Flex','Virtual Card','virtual-card','Flex+']) {
    const flex = await cardNotice('public', product, 'active', invoice);
    checkCardImage(flex.html, 'flex-plus');
    assert.doesNotMatch(flex.html + flex.text, /Apple Pay|Google Pay|business-v/);
  }
  const testnet = await cardNotice('public', 'Apple & Google Pay', 'tron_nile', require('node:crypto').randomUUID());
  assert.match(testnet.text,/TRON Nile/);
  checkCardImage(testnet.html, 'business');
  assert.doesNotMatch(testnet.html,/Ready for Apple Pay/);
  await assert.rejects(cardNotice('public', 'unlisted', 'active', invoice));
  await assert.rejects(cardNotice('public', 'Business', 'active', '<script>'));
  await sendLifecycleMail(app, { ...business, to: 'active@example.test' }, 'activation');
  assert.deepEqual(local, ['other@example.test']);
  assert.deepEqual(remote, [to, 'customer@example.test', 'receipt@example.test', 'active@example.test']);
  assert.match(logs[0], /delivered/);
  global.fetch = async () => Response.json({ success: true, result: { message_id: 'test', suppressed_recipients: [to] } });
  await assert.rejects(sendLifecycleMail(app, message), /did not accept/);
  global.fetch = async () => new Response(null, { status: 401 });
  await assert.rejects(sendLifecycleMail(app, message), { statusCode: 401 });
  global.fetch = async () => { throw new Error('connection interrupted'); };
  await assert.rejects(sendLifecycleMail(app, message), UnknownDelivery);
  console.log('PASS: pilot scope, successful receipt, suppression, rejection and ambiguous submission.');
})().catch(err => { console.error(err); process.exitCode = 1; }).finally(() => { global.fetch = originalFetch; });
