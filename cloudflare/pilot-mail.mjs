// Private HTTP interception for the CMS container only. The Worker determines
// both addresses and the template, and never accepts arbitrary mail content.
export const mailHost = 'surf-card-mail.internal'
const sender = 'cards@notify.surf.cards'
const encode = value => new TextEncoder().encode(value)
const hex = bytes => [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('')
const status = code => new Response(null, {status:code})

async function target(env) {
  const to = env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase()
  if (!to || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(to) ||
      !/^surf-account-[1-9]\d*$/.test(env.SURF_BUSINESS_PILOT_SUBJECT ?? '') ||
      typeof env.SURF_CARD_EMAIL?.send !== 'function' ||
      !/^[a-f0-9]{64}$/.test(env.SURF_PILOT_MAIL_KEY ?? '')) return
  const pin = hex(await crypto.subtle.digest('SHA-256',encode(to)))
  return {to,pin}
}

async function deliver(env, to, subject, text) {
  const receipt = await env.SURF_CARD_EMAIL.send({from:sender, to, subject, text})
  return Boolean(receipt?.messageId)
}

// Intercept only this private host. The container seals its request with a
// dedicated key, even though no HTTPS interception or public route is used.
export async function pilotMail(request,env) {
  if (request.method !== 'POST' || request.url !== 'http://'+mailHost+'/v1/code' ||
      request.headers.get('content-type') !== 'application/octet-stream') return status(404)
  try {
    const owner = await target(env)
    if (!owner) return status(503)
    const body = new Uint8Array(await request.arrayBuffer())
    if (body.length < 29 || body.length > 1024) return status(400)
    const bytes = Uint8Array.from(env.SURF_PILOT_MAIL_KEY.match(/../g),pair=>parseInt(pair,16))
    const key = await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt'])
    const clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:body.slice(0,12),
      additionalData:encode('surf-pilot-mail/v1')},key,body.slice(12))
    const data = JSON.parse(new TextDecoder().decode(clear))
    if (data.to !== owner.to || !Number.isSafeInteger(data.time) ||
        Math.abs(Date.now()-data.time)>30000) return status(403)
    if (data.kind === 'check') return status(204)
    if (owner.pin !== env.SURF_PILOT_MAIL_VERIFIED) return status(403)
    if (data.kind === 'ready') return status(204)
    if (!['wallet','details'].includes(data.kind) ||
        typeof data.code !== 'string' || !/^\d{6}$/.test(data.code) ||
        typeof data.last4 !== 'string' || !/^\d{4}$/.test(data.last4) ||
        !Number.isSafeInteger(data.expiresAt) || data.expiresAt <= Date.now() ||
        data.expiresAt > data.time + 600000) return status(403)
    const wallet = data.kind === 'wallet'
    const sent = await deliver(env,owner.to,
      wallet ? 'Set up Apple Pay for your Surf Card' : 'View your Surf Card details',
      'Enter '+data.code+(wallet ? ' in Surf Card to prepare Apple Pay and view your card ending in ' :
      ' to view the details of your card ending in ')+data.last4+'. This code expires at '+
      new Date(data.expiresAt).toUTCString()+'. Never share it with anyone.')
    return status(sent ? 204 : 502)
  } catch { return status(503) }
}

// Explicit, expiring operator instruction. Claim before the send. A retry or
// crash must never send a second message. Delivery never authorises checkout.
export async function mailTest(storage,env) {
  const setting = /^(\d{10}):([a-f0-9]{64})$/.exec(env.SURF_PILOT_MAIL_TEST ?? '')
  if (!setting) return
  const until = Number(setting[1])*1000
  if (until<=Date.now() || until>Date.now()+900000) return
  const owner = await target(env)
  if (!owner || owner.pin!==setting[2]) return {matched:false}
  const first = await storage.transaction(async tx=>{
    if ((await tx.get('pilot-mail-until'))>=until || Date.now()>=until) return false
    await tx.put('pilot-mail-until',until)
    return true
  })
  if (!first) return
  try {
    return {accepted:await deliver(env,owner.to,'Surf Card email delivery check',
      'This is the delivery check you requested for Surf Card. No payment has been requested. You can close this email.')}
  } catch {return {accepted:false}}
}
