import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { maintainSubscription, subscriptionSecret } from './issuer-subscription.mjs'

const endpoint = 'https://surf.cards/dashboard/issuer-webhooks/izipay'
const events = ['card.issued','card.failed','card.transaction']
const signing = 'subscription-fixture-only'
const hmac = (key,body) => createHmac('sha256',key).update(body).digest('hex')
const active = {id:19,events,url:endpoint,is_active:true}
const job = (mode,seconds=60) => mode+':'+(Math.floor(Date.now()/1000)+seconds)+':1234'
function setup(t) {
  const store = new Map()
  let queue = Promise.resolve()
  const storage = {
    get:k=>structuredClone(store.get(k)), put:(k,v)=>store.set(k,structuredClone(v)),
    transaction:f=>queue=queue.then(()=>f(storage)),
  }
  const env = {IZIPAY_FLEX_PILOT_KEY:'izpk_live_fixture', IZIPAY_FLEX_PILOT_SIGNING_SECRET:'sign-fixture',
    SURF_IZIPAY_HOOK_STORAGE_KEY:'ab'.repeat(32), SURF_IZIPAY_HOOK_JOB:job('install')}
  const app = {rows:[],methods:[],storage,env,store,match:true,cmsStatus:204,restarts:0}
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    app.methods.push(options.method)
    assert.equal(url,'https://izipay.me/api/v1/webhooks')
    assert.equal(options.redirect,'manual')
    const headers = new Headers(options.headers)
    assert.equal(headers.get('Authorization'),'Bearer izpk_live_fixture')
    assert.equal(headers.get('X-Signature'),hmac('sign-fixture',
      [headers.get('X-Timestamp'),options.method,new URL(url).pathname,options.body||''].join('\n')))
    if (app.failList) return app.failList()
    if (options.method==='GET') return Response.json({success:true,data:{webhooks:app.rows}})
    assert.equal(options.method,'POST')
    assert.deepEqual(JSON.parse(options.body),{url:endpoint,events})
    if (app.failPost) return app.failPost()
    app.rows.push(active)
    return Response.json({success:true,data:{url:endpoint,events,webhook_id:19,signing_secret:signing}},{status:201})
  })
  app.run = ()=>maintainSubscription(storage,env,async (_,digits)=>app.match&&digits==='1234',async request=>{
    assert.equal(request.url,'https://cms.surf.cards/api/issuer-webhooks/izipay/paid-flex')
    const body = await request.text()
    assert.equal(JSON.parse(body).type,'surf.subscription.check')
    assert.equal(request.headers.get('X-Izipay-Signature'),hmac(signing,body))
    return new Response(null,{status:app.cmsStatus})
  },async ()=>{app.restarts++})
  return app
}

test('only scheduled, unexpired, matched live accounts can register; verify without creating an event',async t=>{
  const s=setup(t)
  const results=await Promise.all([s.run(),s.run()])
  assert.equal(results.filter(Boolean).length,1)
  const result = results.find(Boolean)
  assert.ok(result.created && result.active && result.cmsVerified)
  assert.deepEqual(s.methods,['GET','POST','GET'])
  assert.equal(s.restarts,0)
  assert.equal(await subscriptionSecret(s.storage,s.env),signing)
  assert.doesNotMatch(JSON.stringify([result,...s.store.values()]),/fixture/)
  s.env.SURF_IZIPAY_HOOK_JOB=job('install',120)
  assert.ok((await s.run()).cmsVerified)
  assert.deepEqual(s.methods,['GET','POST','GET','GET'])
  s.env.SURF_IZIPAY_HOOK_STORAGE_KEY='00'.repeat(32)
  await assert.rejects(subscriptionSecret(s.storage,s.env))
})

test('a warm CMS reload is requested once only after a new, verified subscription',async t=>{
  const s=setup(t)
  s.cmsStatus=404
  assert.equal((await s.run()).restartRequested,true)
  s.env.SURF_IZIPAY_HOOK_JOB=job('inspect',120)
  s.cmsStatus=204
  assert.equal((await s.run()).cmsVerified,true)
  assert.equal(s.restarts,1)
})

test('inspect, wrong account, key type, missing wrapping key and existing subscriptions do not write',async t=>{
  const s=setup(t)
  let tick=2
  for(const setting of [undefined,'install',job('install',-5),job('install',1800)]){
    s.env.SURF_IZIPAY_HOOK_JOB=setting
    assert.equal(await s.run(),undefined)
  }
  const run=async(mode='install')=>{s.env.SURF_IZIPAY_HOOK_JOB=job(mode,++tick);return s.run()}
  s.match=false
  assert.equal((await run()).accountMatched,false)
  s.match=true
  s.env.IZIPAY_FLEX_PILOT_KEY='izpk_test_fixture'
  assert.ok((await run()).review)
  assert.deepEqual(s.methods,[])
  s.env.IZIPAY_FLEX_PILOT_KEY='izpk_live_fixture'
  assert.equal((await run('inspect')).existing,false)
  for (const row of [active,{...active,is_active:false},{...active,events:['*']},{...active,url:endpoint+'/'}]){
    s.rows=[row]
    assert.ok((await run()).existing)
  }
  s.rows=[]
  s.env.IZIPAY_FLEX_WEBHOOK_SECRET=signing
  await run()
  delete s.env.IZIPAY_FLEX_WEBHOOK_SECRET
  delete s.env.SURF_IZIPAY_HOOK_STORAGE_KEY
  assert.ok((await run()).review)
  assert.ok(s.methods.every(m=>m==='GET'))
})

test('ambiguous POST stays blocked even after a new operator job',async t=>{
  const s=setup(t)
  s.failPost=()=>{throw Error('sensitive fixture')}
  assert.ok((await s.run()).review)
  s.env.SURF_IZIPAY_HOOK_JOB=job('install',100)
  assert.ok((await s.run()).review)
  assert.deepEqual(s.methods,['GET','POST','GET'])
})

test('reject redirects, ambiguous lists, invalid payloads, and denied API access',async t=>{
  const s=setup(t)
  let tick=10
  for (const fail of [()=>Response.redirect('https://example.invalid/'),()=>new Response(null,{status:403}),
      ()=>Response.json({success:true,data:{}}),()=>Response.json({success:true,data:{sandbox:true,webhooks:[]}})]){
    s.env.SURF_IZIPAY_HOOK_JOB=job('install',++tick)
    s.failList=fail
    assert.ok((await s.run()).review)
  }
  assert.deepEqual(s.methods,['GET','GET','GET','GET'])
})
