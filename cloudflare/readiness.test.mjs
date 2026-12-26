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

test('pilot readiness is short-lived, single-use and logs only approved booleans', async () => {
  const { probePilot } = await import('./readiness.mjs')
  const items = new Map()
  const storage = { transaction: async fn => fn({ get:key=>items.get(key), put:(key,value)=>items.set(key,value) }) }
  const now = 1900000000000
  const setting = '1900000600:1234:800:200:150'
  const flags = { balanceRead:true, cardListRead:true, priorLinked:false, noIssuerDuplicate:true,
    noLocalOrders:true, invitation:false, termsMatch:true, issueFunds:true, issueQuota:false,
    ledgerSchema:false, receiving:false }
  let runs = 0
  const check = async () => { runs++; return {...flags, private:'redact'} }
  for (const input of ['', undefined, 'not a check', '1900000999:1234:800:200:150', '1900000000:1234:800:200:150'])
    assert.equal(await probePilot(storage,input,check,now),undefined)
  assert.deepEqual(await probePilot(storage,setting,check,now),flags)
  assert.equal(await probePilot(storage,setting,check,now),undefined)
  assert.equal(runs,1)
  assert.deepEqual(await probePilot(storage,'1900000601:1234:800:200:150', async () => {
    throw Error('must not reach logs')
  },now), {unavailable:true})
  assert.deepEqual(await probePilot(storage,'1900000602:1234:800:200:150', async () =>
    ({...flags, priorLinked:'untrusted'}),now), {unavailable:true})
})

test('the scheduled invocation emits a filtered RPC result, never a raw error or extra data', async () => {
  const { reportPilot } = await import('./readiness.mjs')
  const messages = []
  const log = msg => messages.push(msg)
  await reportPilot(async()=>undefined,log)
  assert.equal(messages.length,0)
  const flags = {balanceRead:true, cardListRead:true, priorLinked:true, noIssuerDuplicate:true,
    noLocalOrders:true, invitation:true, termsMatch:false, issueFunds:false, issueQuota:true,
    ledgerSchema:true, receiving:false}
  await reportPilot(async()=>({...flags, other:'private'}),log)
  await reportPilot(async()=>{throw Error('private')},log)
  await reportPilot(async()=>({unavailable:true,other:'private'}),log)
  assert.deepEqual(messages.map(msg=>JSON.parse(msg.slice('Surf issuer readiness '.length))),
    [flags,{unavailable:true},{unavailable:true}])
})
