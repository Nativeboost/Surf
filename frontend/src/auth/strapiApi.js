const API_ROOT = (import.meta.env.VITE_STRAPI_URL || 'https://api.surf.cards').replace(/\/+$/, '')

const friendlyMessages = {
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

export async function strapiRequest(path, { method = 'GET', body, token, headers = {} } = {}) {
  const requestHeaders = new Headers(headers)
  if (body !== undefined && !requestHeaders.has('Content-Type')) {
    requestHeaders.set('Content-Type', 'application/json')
  }
  if (token) requestHeaders.set('Authorization', `Bearer ${token}`)

  let response
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      method,
      credentials: 'include',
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
    const message = friendlyMessages[rawMessage] || rawMessage || 'Something went wrong. Please try again.'
    throw new StrapiApiError(message, response.status, payload)
  }

  return payload
}
