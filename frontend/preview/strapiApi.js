const user = { id: 1, username: 'Design preview', email: 'preview@example.invalid' }
const sessionKey = 'surf.design.session'
let pending = null

export async function strapiRequest(path, {body = {}} = {}) {
  const active = sessionStorage.getItem(sessionKey) === 'active'
  if (path === '/api/auth/refresh') return active ? { jwt: 'design-preview' } : {}
  if (path === '/api/users/me' && active) return user
  if (path === '/api/auth/email-code/request') {
    pending = { email: body.email, challenge: crypto.randomUUID(), expires: Date.now() + 600000 }
    return { challenge: pending.challenge, previewCode: '123456' }
  }
  if (path === '/api/auth/email-code/verify') {
    if (!pending || pending.expires <= Date.now() || body.challenge !== pending.challenge || body.email !== pending.email)
      throw new Error('Request a new preview code.')
    if (body.code !== '123456') throw new Error('Incorrect preview code. Try again.')
    pending = null
    sessionStorage.setItem(sessionKey, 'active')
    return { customerId: 'surf-account-' + user.id }
  }
  if (path === '/api/auth/logout') {
    sessionStorage.removeItem(sessionKey)
    pending = null
    return {}
  }
  throw new Error('This design preview uses a sample account.')
}
