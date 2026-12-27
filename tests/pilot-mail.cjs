const {test} = require('node:test')
const assert = require('node:assert/strict')
const {createHash, randomBytes} = require('node:crypto')
const {pilotMailRequest,cardMailReady} = require('../dist/src/customer/pilot-mail')
const {sendCardDetailCode} = require('../dist/src/customer/card-detail-mail')

test('only a verified pilot mailbox receives challenge messages through the private binding', async t => {
  const {pilotMail,mailTest} = await import('../cloudflare/pilot-mail.mjs')
  const original = {...process.env}
  t.after(()=>{process.env=original})
  const to = 'owner@example.invalid'
  const pin = createHash('sha256').update(to).digest('hex')
  const accepted = []
  const worker = { SURF_BUSINESS_PILOT_EMAIL:to, SURF_BUSINESS_PILOT_SUBJECT:'surf-account-101',
    SURF_PILOT_MAIL_KEY:randomBytes(32).toString('hex') }
  Object.assign(process.env,worker)
  delete process.env.SURF_CARD_SMTP_URL
  delete process.env.SURF_PILOT_MAIL_VERIFIED
  worker.SURF_CARD_EMAIL = {send:async m=>{accepted.push(m);return {messageId:'fixture'}}}
  let last
  t.mock.method(global,'fetch',async(url,options)=>{
    assert.equal(url,'http://surf-card-mail.internal/v1/code')
    assert.equal(options.redirect,'error')
    assert.equal(Buffer.from(options.body).includes(Buffer.from(to)),false)
    assert.equal(Buffer.from(options.body).includes(Buffer.from('456789')),false)
    last = new Request(url,options)
    return pilotMail(last.clone(),worker)
  })
  const send = (recipient,code='456789',wallet=true)=>sendCardDetailCode(recipient,code,Date.now()+550000,'0001',wallet)
  assert.equal(await pilotMailRequest(to,{kind:'check'}),true)
  assert.equal(await cardMailReady(to),false)
  await assert.rejects(send(to))
  assert.equal(accepted.length,0)
  const until = Math.floor(Date.now()/1000)+300
  const store = new Map()
  const storage = {transaction: fn=>fn({get:k=>store.get(k),put:(k,v)=>store.set(k,v)})}
  assert.equal(await mailTest(storage,worker),undefined)
  worker.SURF_PILOT_MAIL_TEST = until+':'+'0'.repeat(64)
  assert.deepEqual(await mailTest(storage,worker),{matched:false})
  worker.SURF_PILOT_MAIL_TEST = until+':'+pin
  assert.deepEqual(await mailTest(storage,worker),{accepted:true})
  assert.equal(await mailTest(storage,worker),undefined)
  assert.equal(accepted.length,1)
  assert.equal(accepted[0].to,to)
  assert.doesNotMatch(accepted[0].text,/\d|https?:/)
  assert.equal(await cardMailReady(to),false)
  process.env.SURF_PILOT_MAIL_VERIFIED = pin
  assert.equal(await cardMailReady(to),false)
  await assert.rejects(send(to))
  worker.SURF_PILOT_MAIL_VERIFIED = pin
  assert.equal(await cardMailReady(to),true)
  assert.equal(await cardMailReady('other@example.invalid'),false)
  await assert.rejects(send('other@example.invalid'))
  await assert.rejects(send(to,'456789\nextra'))
  await send(to)
  assert.equal(accepted.length,2)
  assert.equal(accepted[1].to,to)
  assert.equal(accepted[1].from,'cards@notify.surf.cards')
  assert.match(accepted[1].subject,/Apple Pay/)
  await send(to,'456789',false)
  assert.match(accepted[2].subject,/details/)
  const bad = new Uint8Array(await last.arrayBuffer())
  bad[20] ^= 1
  assert.notEqual((await pilotMail(new Request(last.url,{method:'POST',headers:last.headers,body:bad}),worker)).status,204)
  assert.equal(accepted.length,3)
  worker.SURF_CARD_EMAIL.send = async()=>{throw Error('do not disclose')}
  await assert.rejects(send(to),/^Error: Card email delivery unavailable$/)
  worker.SURF_PILOT_MAIL_KEY = '00'.repeat(32)
  assert.equal(await cardMailReady(to),false)
  process.env.SURF_CARD_SMTP_URL='smtps://fixture:fixture@example.invalid'
  process.env.SURF_CARD_MAIL_FROM='fixture@example.invalid'
  assert.equal(await cardMailReady('smtp@example.invalid'),true)
})
