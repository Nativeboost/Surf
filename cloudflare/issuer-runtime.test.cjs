const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { createHmac } = require('node:crypto')
const { Miniflare, convertV4MiniflareOptions } = require('miniflare')

// Exercise Request and fetch in workerd itself. Node's fetch accepts redirect
// options that are unavailable at the project's Workers compatibility date.
test('both signed checks reach only their pinned hosts and never follow a redirect', async t => {
  const config = JSON.parse(readFileSync(join(__dirname, '../wrangler.jsonc'), 'utf8'))
  const source = readFileSync(join(__dirname, 'issuer-summary.mjs'), 'utf8')
  const settings = Math.floor(Date.now()/1000 + 300) + ':1234:800:200:150'
  const routes = []
  let redirect = false
  const mf = new Miniflare(convertV4MiniflareOptions({
    compatibilityDate:config.compatibility_date, compatibilityFlags:config.compatibility_flags ?? [],
    modules:true,
    bindings:{
      IZIPAY_FLEX_PILOT_KEY:'izpk_live_fixture',
      IZIPAY_FLEX_PILOT_SIGNING_SECRET:'fixture-only',
      CHECK:settings,
    },
    script:source+`
      export default {async fetch(request,env) {
        const cms = await readCmsSummary('cms-test', env.CHECK, req=>fetch(req)).catch(()=>null)
        const issuer = await issuerSummary(env, env.CHECK)
        return Response.json({cms:cms?.ok===true, balance:issuer.balanceRead, cards:issuer.cardListRead})
      }}
    `,
    // Intercept all outgoing traffic, including any unanticipated redirects.
    outboundService:async req=>{
      const {origin, pathname, search} = new URL(req.url)
      const url = origin+pathname+search
      const cms = origin==='https://cms.surf.cards'
      const payload = cms ? 'surf-izipay-readiness-v2/'+settings :
        [req.headers.get('X-Timestamp'),'GET',pathname+search,''].join('\n')
      const signature = createHmac('sha256',cms?'cms-test':'fixture-only').update(payload).digest('hex')
      const signed = req.headers.get(cms?'X-Surf-Pilot-Check':'X-Signature')===signature
      routes.push([req.method,url,signed,req.headers.has('Authorization')])
      if(redirect) return Response.redirect('https://untrusted.invalid/',307)
      if(cms) return Response.json({ok:true})
      return Response.json({success:true,data:pathname.endsWith('/balance')?{}:{page:1,total:0,cards:[]}})
    },
  }))
  t.after(()=>mf.dispose())
  const read = async () => (await mf.dispatchFetch('https://test.invalid/')).json()
  const cms = ['POST','https://cms.surf.cards/internal-izipay-readiness',true,false]
  const balance = ['GET','https://izipay.me/api/v1/balance',true,true]
  assert.deepEqual(await read(),{cms:true,balance:true,cards:true})
  assert.deepEqual(routes,[cms,balance,['GET','https://izipay.me/api/v1/cards?limit=100&page=1',true,true]])
  routes.length=0
  redirect=true
  assert.deepEqual(await read(),{cms:false,balance:false,cards:false})
  assert.deepEqual(routes,[cms,balance])
})
