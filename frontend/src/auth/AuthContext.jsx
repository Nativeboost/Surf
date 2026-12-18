import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AuthContext } from './authContext.js'
import { listenToTabs, notifyTabs } from '../account/accountEvents.js'
import { strapiRequest } from './strapiApi.js'
let sessionRestorePromise = null

async function restoreSessionFromCookie() {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 20000)
  try {
    const { signal } = controller
    const session = await strapiRequest('/api/auth/refresh', { method: 'POST', body: {}, signal })
    if (!session?.jwt) return null
    const user = await strapiRequest('/api/users/me', { token: session.jwt, signal })
    return { token: session.jwt, user }
  } finally {
    clearTimeout(timer)
  }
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
  const [restoreFailed, setRestoreFailed] = useState(false)
  const current = useRef(null)
  const epoch = useRef(0)
  const verifiedAttempt = useRef(null)
  const user = session?.user ?? null
  const accessToken = session?.token ?? null

  const saveSession = useCallback((token, user) => {
    current.current = token && user ? { token, user } : null
    setRestoreFailed(false)
    setSession(current.current)
  }, [])

  const endSession = useCallback((broadcast = true) => {
    epoch.current++
    verifiedAttempt.current = null
    saveSession(null, null)
    if (broadcast) notifyTabs('session-changed')
  }, [saveSession])

  useEffect(() => {
    const unsubscribe = listenToTabs(type => {
      if (type === 'session-changed') endSession(false)
    })
    const onPageShow = event => { if (event.persisted) window.location.reload() }
    window.addEventListener('pageshow', onPageShow)
    return () => {
      unsubscribe()
      window.removeEventListener('pageshow', onPageShow)
    }
  }, [endSession])

  useEffect(() => {
    const started = epoch.current
    let mounted = true
    getSessionRestorePromise().then((session) => {
      if (mounted && started === epoch.current && session) saveSession(session.token, session.user)
    }).catch(error => {
      if (mounted && started === epoch.current && (!error.status || error.status >= 500)) {
        setRestoreFailed(true)
      }
    }).finally(() => {
      if (mounted) setReady(true)
    })
    return () => { mounted = false }
  }, [saveSession])

  const login = useCallback(async (email, password) => {
    const started = epoch.current
    const result = await strapiRequest('/api/auth/local', {
      method: 'POST',
      body: { identifier: email.trim().toLowerCase(), password },
    })
    if (!result?.jwt || !result?.user) {
      throw new Error('Sign-in could not be completed. Please try again.')
    }
    if (started !== epoch.current) throw new Error('Your session has changed.')
    saveSession(result.jwt, result.user)
    notifyTabs('session-changed')
    return result.user
  }, [saveSession])

  const register = useCallback(async (email, password) => {
    const normalizedEmail = email.trim().toLowerCase()
    const started = epoch.current
    const result = await strapiRequest('/api/auth/local/register', {
      method: 'POST',
      body: {
        username: normalizedEmail,
        email: normalizedEmail,
        password,
      },
    })

    if (result?.jwt && result?.user) {
      if (started !== epoch.current) throw new Error('Your session has changed.')
      notifyTabs('session-changed')
      saveSession(result.jwt, result.user)
      return { requiresEmailConfirmation: false, user: result.user }
    }
    return { requiresEmailConfirmation: true, user: result?.user || null }
  }, [saveSession])

  const requestEmailCode = useCallback(email =>
    strapiRequest('/api/auth/email-code/request', { method: 'POST', body: { email } }), [])

  const confirmEmailCode = useCallback(async (email, challenge, code, second = false) => {
    const started = epoch.current
    if (verifiedAttempt.current?.challenge !== challenge || verifiedAttempt.current?.email !== email) {
      const verified = await strapiRequest('/api/auth/email-code/' + (second ? 'second' : 'verify'), {
        method: 'POST', body: { email, challenge, code },
      })
      if (started !== epoch.current) throw new Error('Your session has changed.')
      if (verified.secondFactor) return verified
      verifiedAttempt.current = { email, challenge, customerId: verified.customerId }
    }
    const session = await restoreSessionFromCookie().catch(() => null)
    if (started !== epoch.current || !session || verifiedAttempt.current?.customerId !== 'surf-account-' + session.user.id)
      throw new Error('Email verified. Check your connection, allow cookies for Surf Card and try again.')
    verifiedAttempt.current = null
    saveSession(session.token, session.user)
    notifyTabs('session-changed')
  }, [saveSession])

  const forgotPassword = useCallback(async (email) => {
    return strapiRequest('/api/auth/forgot-password', {
      method: 'POST',
      body: { email: email.trim().toLowerCase() },
    })
  }, [])

  const resetPassword = useCallback(async (code, password) => {
    const started = epoch.current
    const result = await strapiRequest('/api/auth/reset-password', {
      method: 'POST',
      body: { code, password, passwordConfirmation: password },
    })
    if (result?.jwt && result?.user) {
      if (started !== epoch.current) throw new Error('Your session has changed.')
      saveSession(result.jwt, result.user)
      notifyTabs('session-changed')
    }
    return result
  }, [saveSession])

  // Retry only after an explicit 401. A lost response to an account operation
  // must never trigger a second submission. Concurrent 401s share one rotation.
  const withAccessToken = useCallback(async (send) => {
    const initial = current.current
    const started = epoch.current
    if (!initial) throw new Error('Please sign in to continue.')
    try {
      const result = await send(initial.token)
      if (epoch.current !== started || current.current?.user.id !== initial.user.id) throw new Error('Your session has changed.')
      return result
    } catch (error) {
      if (error.status !== 401) throw error
    }

    if (current.current === initial) {
      let refreshed
      try {
        refreshed = await getSessionRestorePromise()
      } catch (error) {
        if (current.current === initial && [400, 401, 403].includes(error.status)) endSession()
        throw error
      }
      if (current.current === initial) {
        if (!refreshed || refreshed.user.id !== initial.user.id) {
          endSession()
          throw new Error('Your session has changed. Please sign in again.')
        }
        saveSession(refreshed.token, refreshed.user)
      }
    }
    const latest = current.current
    if (epoch.current !== started || !latest || latest.user.id !== initial.user.id) throw new Error('Your session has changed.')
    try {
      const result = await send(latest.token)
      if (epoch.current !== started || current.current?.user.id !== initial.user.id) throw new Error('Your session has changed.')
      return result
    } catch (error) {
      if (error.status === 401 && current.current === latest) endSession()
      throw error
    }
  }, [saveSession, endSession])

  const authenticatedRequest = useCallback((path, options = {}) =>
    withAccessToken(token => strapiRequest(path, { ...options, token })), [withAccessToken])

  const logout = useCallback(async () => {
    await authenticatedRequest('/api/auth/logout', { method: 'POST', body: {} })
    endSession()
  }, [authenticatedRequest, endSession])

  const value = useMemo(() => ({
    user,
    accessToken,
    ready,
    restoreFailed,
    login,
    register,
    forgotPassword,
    resetPassword,
    logout,
    authenticatedRequest, withAccessToken, endSession,
    requestEmailCode, confirmEmailCode,
  }), [user, accessToken, ready, restoreFailed, login, register, forgotPassword, resetPassword, logout, endSession, authenticatedRequest, withAccessToken, requestEmailCode, confirmEmailCode])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
