const API_ROOT = (import.meta.env.VITE_STRAPI_URL || 'https://api.surf.cards').replace(/\/+$/, '')

const friendlyMessages = {
  invalid_factor: 'Check the code or try the next one. After five failed attempts, wait 15 minutes.',
  use_email_login: 'Two-factor authentication is on. Sign in with an email code.',
  factor_unavailable: 'Security settings are unavailable. Please try again later.',
  incorrect_code: 'These digits do not match. Check your email and try again.',
  request_new_code: 'This code has expired or has already been used. Request a new code.',
  registration_unavailable: 'Registration is temporarily paused. Please try again later.',
  account_unavailable: 'Use your original sign-in method or contact Surf support.',
  mail_unavailable: 'Email is temporarily unavailable. Please try again later.',
  'Invalid identifier or password': 'The email or password is incorrect.',
  'Your account email is not confirmed': 'Please confirm your email using the link we sent you.',
  'Register action is currently disabled': 'Sign-up is temporarily unavailable. Please try again later.',
  'Email or Username are already taken': 'An account with this email already exists. Try signing in instead.',
}

export class StrapiApiError extends Error {
  constructor(message, status = 0, payload = null) {
    super(message)
    this.name = 'StrapiApiError'
    this.status = status
    this.payload = payload
  }
}

export async function strapiRequest(path, { method = 'GET', body, token, signal, headers = {} } = {}) {
  const requestHeaders = new Headers(headers)
  if (body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json')
  }
  if (token) requestHeaders.set('Authorization', `Bearer ${token}`)

  let response
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      method,
      credentials: 'include', signal,
      headers: requestHeaders,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    })
  } catch {
    throw new StrapiApiError('Could not connect to Surf Card. Please check your connection and try again.')
  }

  const responseText = await response.text()
  let payload = null
  if (responseText) {
    try {
      payload = JSON.parse(responseText)
    } catch {
      payload = { message: responseText }
    }
  }

  if (!response.ok) {
    const rawMessage = payload?.error?.message || payload?.message
    const message = friendlyMessages[payload?.code] || friendlyMessages[rawMessage] ||
      (response.status === 429 && 'Too many requests. Please wait before trying again.') || rawMessage || 'Something went wrong. Please try again.'
    throw new StrapiApiError(message, response.status, payload)
  }

  return payload
}
