import test from 'node:test'
import assert from 'node:assert/strict'
import { probeRelease } from './readiness.mjs'

function fixture() {
  const values = new Map()
  const storage = { get: key => values.get(key), put: (key, value) => values.set(key, value) }
  let calls = 0
  return {
    count: () => calls,
    run: (version, status) => probeRelease(storage, version, async req => {
      calls++
      assert.equal(req.method, 'GET')
      assert.equal(req.url, 'https://cms.surf.cards/_health')
      if (!status) throw new Error('Container sidecar is shutting down')
      return new Response(null, {status})
    }),
  }
}
test('recover on next tick, stop after readiness, rearm on new release', async () => {
  const f = fixture()
  await assert.rejects(f.run('a'), /not ready/)
  await f.run('a', 204)
  await f.run('a', 204)
  assert.equal(f.count(), 2)
  await f.run('b', 204)
  assert.equal(f.count(), 3)
})
test('reject redirects, HTML and unavailable responses, cap attempts', async () => {
  const f = fixture()
  for (const status of [302, 200, 503]) await assert.rejects(f.run('a',status), /not ready/)
  await f.run('a', 204)
  assert.equal(f.count(), 3)
})
