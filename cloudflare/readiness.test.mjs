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
  const extended = {...flags, dualInvitation:true, flexListed:true, businessListed:true,
    invitedActive:false, invitedOther:false}
  await reportPilot(async()=>({...extended, private:'redact'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),extended)
  const checkout = {...extended,scorechainConfigured:true,scorechainTronFull:true,
    issueConfigured:true,businessFundingConfigured:false,businessQuoteAvailable:false}
  await reportPilot(async()=>({...checkout,private:'redact'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),checkout)
  const pinned = {...checkout,keyMaskMatches:true,keyOwnerMatches:true,businessKeyBound:true,
    issueCapsReady:true,issuerHookLoaded:true}
  await reportPilot(async()=>({...pinned,pin:'private'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),pinned)
  const staged = {...pinned,mailRoute:true,mailVerified:true,businessEnabled:true,topUpLimitsReady:true}
  await reportPilot(async()=>({...staged,recipient:'redact'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),staged)
  const readers = {...staged,tronReaderReady:true,tronHistoryReady:false,ledgerEnabled:true,businessPilotOn:false}
  await reportPilot(async()=>({...readers,treasury:'private',ids:['redact']}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),readers)
  await reportPilot(async()=>({...readers,tronHistoryReady:'private'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),{unavailable:true})
  await reportPilot(async()=>({...staged,topUpLimitsReady:'secret'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),{unavailable:true})
  await reportPilot(async()=>({...pinned,keyMaskMatches:'secret'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),{unavailable:true})
  await reportPilot(async()=>({...checkout,scorechainConfigured:'untrusted'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),{unavailable:true})
  await reportPilot(async()=>({...flags, dualInvitation:'untrusted'}),log)
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),{unavailable:true})
  await reportPilot(async()=>flags,log,{
    SURF_BUSINESS_PILOT_EMAIL:'private@example.invalid', SURF_PAID_PILOT_EMAIL:'PRIVATE@example.invalid',
    SURF_BUSINESS_PILOT_SUBJECT:'surf-account-123', SURF_FLEX_PILOT_EMAIL:'previous@example.invalid',
  })
  assert.deepEqual(JSON.parse(messages.at(-1).slice('Surf issuer readiness '.length)),
    {...flags,businessPinned:true,overlappingPaidInvite:true,separatePrior:true})
})

test('issuer-only fallback limits requests, separates partial reads from CMS matches and redacts errors', async t => {
  const { createHmac } = await import('node:crypto')
  const { issuerSummary } = await import('./issuer-summary.mjs')
  const { reportPilot } = await import('./readiness.mjs')
  const env = {IZIPAY_FLEX_PILOT_KEY:'izpk_live_fixture',IZIPAY_FLEX_PILOT_SIGNING_SECRET:'sign-fixture',
    SURF_FLEX_PILOT_EMAIL:'prior@example.invalid', SURF_BUSINESS_PILOT_EMAIL:'owner@example.invalid'}
  const now=Date.now()
  const setting=Math.floor(now/1000+300)+':1234:800:200:150'
  const paths=[]
  const account = {pricing:{mastercard_issue_usd:8, mastercard_topup_commission_pct:2,
    topup_network_fee_by_network:{trc20:1.5}},limits:{max_cards_per_day:2,cards_used_today:1},account_balance:{balance_usd:9}}
  const list = {page:1,total_pages:1,total:1,cards:[{card_id:'card_private',last4:'1234',issue_status:'issued',
    payment_status:'paid',is_frozen:false,brand:'mastercard',cardholder_email:'PRIOR@example.invalid'}]}
  let status=200
  t.mock.method(globalThis,'fetch',async(url,init)=>{
    const path=url.slice('https://izipay.me'.length)
    paths.push([url,init.method,init.redirect,init.headers["X-Signature"]===createHmac('sha256','sign-fixture')
      .update([init.headers['X-Timestamp'],'GET',path,''].join('\n')).digest('hex')])
    if(status===403) return Response.json({error:{code:"ACCOUNT_RESTRICTED",message:'private'}},{status})
    if(status===502) return new Response('private',{status})
    if(status===500) throw Error('private')
    return Response.json({success:true,data:path.endsWith('balance')?account:list})
  })
  await assert.rejects(issuerSummary(env,setting,now+310000))
  await issuerSummary({...env,IZIPAY_FLEX_PILOT_KEY:'izpk_test_bad'},setting)
  await issuerSummary({...env,IZIPAY_FLEX_PILOT_SIGNING_SECRET:''},setting)
  assert.equal(paths.length,0)
  const ok=await issuerSummary(env,setting)
  assert.deepEqual(paths,[
    ['https://izipay.me/api/v1/balance','GET','manual',true],
    ['https://izipay.me/api/v1/cards?limit=100&page=1','GET','manual',true],
  ])
  for (const key of ['cmsUnavailable','priceMatch','topUpMatch','balanceRead','cardListRead','noIssuerDuplicate',
    'priorEmailMatch','suffixActive','issueFunds','issueQuota']) assert.equal(ok[key],true)
  const output=[]
  await reportPilot(async()=>({...ok,private:'private',priorLinked:true}),line=>output.push(line))
  assert.deepEqual(JSON.parse(output[0].slice('Surf issuer readiness '.length)),ok)
  list.total=2
  const partial=await issuerSummary(env,setting)
  assert.equal(partial.noIssuerDuplicate,false)
  assert.equal(partial.priorEmailMatch,false)
  status=403
  const restricted=await issuerSummary(env,setting)
  assert.equal(restricted.restricted,true)
  assert.equal(restricted.forbidden,true)
  assert.equal(paths.length,5)
  status=500
  assert.equal((await issuerSummary(env,setting)).transportFailure,true)
  assert.equal(paths.length,6)
  status=502
  const failure=await issuerSummary(env,setting,now,503)
  assert.equal(failure.cmsNotReady,true)
  assert.equal(failure.invalidJson,true)
  assert.equal(failure.balanceRead,false)
  assert.equal(JSON.stringify(failure).includes('private'),false)
})
