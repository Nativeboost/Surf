import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AuthContext } from './authContext.js'
import { strapiRequest } from './strapiApi.js'
let sessionRestorePromise = null

async function restoreSessionFromCookie() {
  const session = await strapiRequest('/api/auth/refresh', { method: 'POST', body: {} })
  if (!session?.jwt) return null
  const user = await strapiRequest('/api/users/me', { token: session.jwt })
  return { token: session.jwt, user }
}

function getSessionRestorePromise() {
  if (!sessionRestorePromise) {
    sessionRestorePromise = restoreSessionFromCookie().finally(() => {
      sessionRestorePromise = null
    })
  }
  return sessionRestorePromise
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null)
  const [ready, setReady] = useState(false)
  const current = useRef(null)
  const user = session?.user ?? null
  const accessToken = session?.token ?? null

  const saveSession = useCallback((token, user) => {
    current.current = token && user ? { token, user } : null
    setSession(current.current)
  }, [])

  useEffect(() => {
    let mounted = true
    getSessionRestorePromise().then((session) => {
      if (mounted && session) saveSession(session.token, session.user)
    }).catch(() => { /* An unauthenticated visitor can use the sign-in form. */ }).finally(() => {
      if (mounted) setReady(true)
    })
    return () => { mounted = false }
  }, [saveSession])

  const login = useCallback(async (email, password) => {
    const result = await strapiRequest('/api/auth/local', {
      method: 'POST',
      body: { identifier: email.trim().toLowerCase(), password },
    })
    if (!result?.jwt || !result?.user) {
      throw new Error('Sign-in could not be completed. Please try again.')
    }
    saveSession(result.jwt, result.user)
    return result.user
  }, [saveSession])

  const register = useCallback(async (email, password) => {
    const normalizedEmail = email.trim().toLowerCase()
    const result = await strapiRequest('/api/auth/local/register', {
      method: 'POST',
      body: {
        username: normalizedEmail,
        email: normalizedEmail,
        password,
      },
    })

    if (result?.jwt && result?.user) {
      saveSession(result.jwt, result.user)
      return { requiresEmailConfirmation: false, user: result.user }
    }
    return { requiresEmailConfirmation: true, user: result?.user || null }
  }, [saveSession])

  const requestEmailCode = useCallback(email =>
    strapiRequest('/api/auth/email-code/request', { method: 'POST', body: { email } }), [])

  const verifiedAttempt = useRef(null)
  const confirmEmailCode = useCallback(async (email, challenge, code) => {
    if (verifiedAttempt.current?.challenge !== challenge || verifiedAttempt.current?.email !== email) {
      const verified = await strapiRequest('/api/auth/email-code/verify', {
        method: 'POST', body: { email, challenge, code },
      })
      verifiedAttempt.current = { email, challenge, customerId: verified.customerId }
    }
    const session = await restoreSessionFromCookie().catch(() => null)
    if (!session || verifiedAttempt.current?.customerId !== 'surf-account-' + session.user.id)
      throw new Error('Email verified. Check your connection, allow cookies for Surf Card and try again.')
    verifiedAttempt.current = null
    saveSession(session.token, session.user)
  }, [saveSession])

  const forgotPassword = useCallback(async (email) => {
    return strapiRequest('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: email.trim().toLowerCase() },
    })
  }, [])

  const resetPassword = useCallback(async (code, password) => {
    const result = await strapiRequest('/api/auth/reset-password', {
      method: 'POST',
      body: { code, password, passwordConfirmation: password },
    })
    if (result?.jwt && result?.user) saveSession(result.jwt, result.user)
    return result
  }, [saveSession])

  // Retry only after an explicit 401. A lost response to an account operation
  // must never trigger a second submission. Concurrent 401s share one rotation.
  const withAccessToken = useCallback(async (send) => {
    const initial = current.current
    if (!initial) throw new Error('Please sign in to continue.')
    try {
      return await send(initial.token)
    } catch (error) {
      if (error.status !== 401) throw error
    }

    if (current.current === initial) {
      let refreshed
      try {
        refreshed = await getSessionRestorePromise()
      } catch (error) {
        if (current.current === initial && [400, 401, 403].includes(error.status)) saveSession(null, null)
        throw error
      }
      if (current.current === initial) {
        if (!refreshed || refreshed.user.id !== initial.user.id) {
          saveSession(null, null)
          throw new Error('Your session has changed. Please sign in again.')
        }
        saveSession(refreshed.token, refreshed.user)
      }
    }
    const latest = current.current
    if (!latest || latest.user.id !== initial.user.id) throw new Error('Your session has changed.')
    try {
      return await send(latest.token)
    } catch (error) {
      if (error.status === 401 && current.current === latest) saveSession(null, null)
      throw error
    }
  }, [saveSession])

  const authenticatedRequest = useCallback((path, options = {}) =>
    withAccessToken(token => strapiRequest(path, { ...options, token })), [withAccessToken])

  const logout = useCallback(async () => {
    await authenticatedRequest('/api/auth/logout', { method: 'POST', body: {} })
    saveSession(null, null)
  }, [authenticatedRequest, saveSession])

  const value = useMemo(() => ({
    user,
    accessToken,
    ready,
    login,
    register,
    forgotPassword,
    resetPassword,
    logout,
    authenticatedRequest, withAccessToken,
    requestEmailCode, confirmEmailCode,
  }), [user, accessToken, ready, login, register, forgotPassword, resetPassword, logout, authenticatedRequest, withAccessToken, requestEmailCode, confirmEmailCode])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

