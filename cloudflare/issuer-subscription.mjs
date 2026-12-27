// Private scheduled maintenance. No URL, credentials, or event list come from HTTP.
const endpoint = 'https://surf.cards/dashboard/issuer-webhooks/izipay'
const events = ['card.issued', 'card.failed', 'card.transaction']
const path = '/api/v1/webhooks'
const recordKey = 'izipay-paid-hook-v1'
const encode = value => new TextEncoder().encode(value)
const hex = bytes => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('')
const expected = values => Array.isArray(values) && values.length === events.length &&
  events.every(value => values.includes(value))

async function signature(secret, data) {
  const key = await crypto.subtle.importKey('raw', encode(secret),
    {name:'HMAC', hash:'SHA-256'}, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, encode(data)))
}

async function provider(env, create = false) {
  const token = env.IZIPAY_FLEX_PILOT_KEY
  const signing = env.IZIPAY_FLEX_PILOT_SIGNING_SECRET
  if (!/^izpk_live_\S+$/.test(token ?? '') || !signing?.trim()) throw Error()
  const method = create ? 'POST' : 'GET'
  const body = create ? JSON.stringify({url:endpoint, events}) : ''
  const ts = String(Math.floor(Date.now()/1000))
  const response = await fetch('https://izipay.me'+path, {
    method, redirect:'manual', cache:'no-store', signal:AbortSignal.timeout(12000),
    headers:{Authorization:'Bearer '+token,'X-Timestamp':ts,
      'X-Signature':await signature(signing, [ts,method,path,body].join('\n')),
      'User-Agent':'SurfCards-IZIPAY/1.0',Accept:'application/json',
      ...(create ? {'Content-Type':'application/json'} : {})},
    ...(create ? {body} : {}),
  })
  if (response.status !== (create ? 201 : 200)) {
    await response.body?.cancel()
    return {status:response.status}
  }
  const reply = await response.json()
  if (reply?.success !== true || !reply.data || reply.data.sandbox) throw Error()
  return {status:response.status, data:reply.data}
}

// The issuer returns the new signing secret exactly once. Keep it sealed in
// the cms Durable Object. The separate wrapping key never reaches Strapi.
function wrappingKey(env) {
  const key = env.SURF_IZIPAY_HOOK_STORAGE_KEY
  if (!/^[0-9a-f]{64}$/.test(key ?? '')) throw Error()
  return crypto.subtle.importKey('raw', Uint8Array.from(key.match(/../g), b=>parseInt(b,16)),
    'AES-GCM', false, ['encrypt','decrypt'])
}
const cipher = (iv,id) => ({name:'AES-GCM',iv,additionalData:encode(recordKey+'/'+endpoint+'/'+id)})

export async function subscriptionSecret(storage, env) {
  if (env.IZIPAY_FLEX_WEBHOOK_SECRET) return env.IZIPAY_FLEX_WEBHOOK_SECRET
  if (!env.SURF_IZIPAY_HOOK_STORAGE_KEY) return
  const data = await storage.get(recordKey)
  if (!data?.sealed) return
  return new TextDecoder('utf-8',{fatal:true}).decode(await crypto.subtle.decrypt(
    cipher(data.iv,data.id), await wrappingKey(env), data.sealed))
}

async function inspect(env, flags) {
  const {status,data} = await provider(env)
  flags.listStatus = status
  if (!Array.isArray(data?.webhooks) ||
      data.webhooks.some(h=>typeof h?.url !== 'string' || typeof h.is_active !== 'boolean' ||
        !Array.isArray(h.events) || !h.id)) throw Error()
  const same = data.webhooks.filter(h=>{
    const url = new URL(h.url)
    return url.hostname === 'surf.cards' &&
      url.pathname.replace(/\/+$/,'') === new URL(endpoint).pathname
  })
  flags.existing = same.length > 0
  flags.active = same.length === 1 && same[0].is_active && same[0].url === endpoint && expected(same[0].events)
  return flags.active ? String(same[0].id) : undefined
}

// Validate the CMS secret without storing an event. Unknown event types
// return 204 only after authentication; the public route rejects this type.
async function checkCms(secret, forward) {
  const created = Math.floor(Date.now()/1000)
  const type = 'surf.subscription.check'
  const body = JSON.stringify({id:'evt_surf_check', type, created, data:{}})
  const request = new Request('https://cms.surf.cards/api/issuer-webhooks/izipay/paid-flex', {
    method:'POST',body,redirect:'manual',signal:AbortSignal.timeout(30000),
    headers:{'Content-Type':'application/json','X-Izipay-Timestamp':String(created),
      'X-Izipay-Event':type,'X-Izipay-Signature':await signature(secret,body)},
  })
  const result = await forward(request)
  await result.body?.cancel()
  return result.status === 204
}

export async function maintainSubscription(storage, env, matchAccount, forward, restart) {
  const match = /^(inspect|install):(\d{10}):(\d{4})$/.exec(env.SURF_IZIPAY_HOOK_JOB ?? '')
  const until = Number(match?.[2])*1000
  if (!match || until <= Date.now() || until > Date.now()+900000) return
  const claim = await storage.transaction(async tx=>{
    if ((await tx.get('paid-hook-check-until')) >= until) return false
    await tx.put('paid-hook-check-until',until)
    return true
  })
  if (!claim) return
  const flags = {accountMatched:false,created:false,cmsVerified:false}
  try {
    flags.accountMatched = await matchAccount(match[2],match[3]) === true
    if (!flags.accountMatched) return flags
    let id = await inspect(env,flags)
    let saved = await storage.get(recordKey)
    if (!flags.existing && !saved && !env.IZIPAY_FLEX_WEBHOOK_SECRET && match[1] === 'install') {
      const key = await wrappingKey(env)
      const iv = crypto.getRandomValues(new Uint8Array(12))
      // Persist intent before dispatch. A timeout, malformed success, or
      // storage failure requires reconciliation. Never repeat an uncertain POST.
      const acquired = await storage.transaction(async tx=>{
        if (await tx.get(recordKey) || Date.now() >= until) return false
        await tx.put(recordKey,{pending:true})
        return true
      })
      if (!acquired) return flags
      const {status,data} = await provider(env,true)
      flags.createStatus = status
      if (!data?.webhook_id || data.url !== endpoint || !expected(data.events) ||
          typeof data.signing_secret !== 'string' || !/^\S{16,512}$/.test(data.signing_secret) ||
          [env.IZIPAY_FLEX_PILOT_KEY,env.IZIPAY_FLEX_PILOT_SIGNING_SECRET].includes(data.signing_secret)) throw Error()
      const hook = String(data.webhook_id)
      const sealed = await crypto.subtle.encrypt(cipher(iv,hook),key,encode(data.signing_secret))
      saved = {id:hook,iv,sealed}
      await storage.put(recordKey,saved)
      flags.created = true
      id = await inspect(env,flags)
    }
    if (saved?.pending) flags.review = true
    if (!id || (saved && saved.id !== id)) return flags
    const secret = await subscriptionSecret(storage,env)
    flags.secretPresent = Boolean(secret)
    if (!secret) return flags
    flags.cmsVerified = await checkCms(secret,forward)
    if (!flags.cmsVerified && flags.created) {
      await restart()
      flags.restartRequested = true
    }
  } catch { flags.review = true }
  return flags
}
