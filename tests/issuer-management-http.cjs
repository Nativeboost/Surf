const assert = require('node:assert/strict');

// Only used with the disposable Strapi database, before and after restart.
module.exports = async ({ base, headers, mode }) => {
  const inbox = base + '/surf-finance/issuer-webhooks';
  if (mode === 'setup') {
    const delivery = await fetch(inbox + '/simulate', {
      method: 'POST',
      headers,
      body: JSON.stringify({ type: 'payout.completed' }),
    });
    assert.equal(delivery.status, 200);
  }
  const log = await fetch(inbox, { headers });
  assert.equal(log.status, 200);
  assert.match(log.headers.get('cache-control'), /no-store/);
  const { local, gateway, sandbox, canReadBalance } = await log.json();
  assert.deepEqual(local.rows.map((row) => row.type), ['payout.completed']);
  assert.deepEqual(gateway.rows, []);
  assert.deepEqual(sandbox.rows, []);
  assert.equal(gateway.enabled, false);
  assert.equal(canReadBalance, false);
  const endpoint = base + '/surf-finance/issuer-plans';
  const request = (body, auth = headers) =>
    fetch(endpoint, {
      headers: auth,
      ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
    });
  assert.equal((await request(null, {})).status, 401);
  assert.equal(
    (await request({ action: 'save' }, { 'content-type': 'application/json' }))
      .status,
    401,
  );
  const response = await request();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const { plan } = await response.json();
  if (mode === 'setup') {
    const profile = {
      id: '',
      name: 'Demo',
      active: true,
      wallets: true,
      dailyCents: 100000,
      terms: {},
    };
    for (const slug of ['virtual-card', 'apple-google-pay'])
      profile.terms[slug] = {
        costBps: 150,
        retailBps: 400,
        fixedCents: 0,
        dailyCents: null,
      };
    assert.equal(plan.revision, 0);
    assert.equal(
      (
        await request({
          revision: 0,
          action: 'save',
          data: { ...profile, live: true },
        })
      ).status,
      400,
    );
    const add = { action: 'save', data: profile, revision: 0 };
    const results = await Promise.all([request(add), request(add)]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const { plan: saved } = await results.find((r) => r.ok).json();
    const id = saved.profiles[0].id;
    assert.ok(id);
    assert.equal(
      (
        await request({
          revision: saved.revision,
          action: 'assign',
          data: { 'virtual-card': id, 'apple-google-pay': null },
        })
      ).status,
      200,
    );
  } else {
    assert.equal(plan.revision, 2);
    assert.equal(plan.profiles.length, 1);
    assert.equal(plan.profiles[0].name, 'Demo');
    assert.equal(plan.profiles[0].dailyCents, 100000);
    assert.equal(plan.assignments['virtual-card'], plan.profiles[0].id);
    const preview = await request({
      revision: 2,
      action: 'preview',
      data: { product: 'virtual-card', customerCents: 10000, day: plan.day },
    });
    assert.equal(preview.status, 200);
    assert.equal((await preview.json()).quote.grossCents, 9750);
  }
};
