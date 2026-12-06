import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AuthContext } from './authContext.js'
import { strapiRequest } from './strapiApi.js'
let sessionRestorePromise = null

async function restoreSessionFromCookie() {
  try {
    const session = await strapiRequest('/api/auth/refresh', {
      method: 'POST',
      body: {},
    })
    if (!session?.jwt) return null

    const user = await strapiRequest('/api/users/me', { token: session.jwt })
    return { token: session.jwt, user }
  } catch {
    return null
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
  const [user, setUser] = useState(null)
  const [accessToken, setAccessToken] = useState(null)
  const [ready, setReady] = useState(false)
  const tokenRef = useRef(null)

  const saveSession = useCallback((nextToken, nextUser) => {
    tokenRef.current = nextToken || null
    setAccessToken(nextToken || null)
    setUser(nextUser || null)
  }, [])

  useEffect(() => {
    let mounted = true
    getSessionRestorePromise().then((session) => {
      if (mounted && session) saveSession(session.token, session.user)
    }).finally(() => {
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
    const session = await restoreSessionFromCookie()
    if (!session || verifiedAttempt.current?.customerId !== 'surf-account-' + session.user.id)
      throw new Error('Email verified. Allow cookies for Surf Card and try again to open your dashboard.')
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

  const refreshAccessToken = useCallback(async () => {
    const session = await strapiRequest('/api/auth/refresh', {
      method: 'POST',
      body: {},
    })
    if (!session?.jwt) throw new Error('Your session has expired. Please sign in again.')
    tokenRef.current = session.jwt
    setAccessToken(session.jwt)
    return session.jwt
  }, [])

  const authenticatedRequest = useCallback(async (path, options = {}) => {
    if (!tokenRef.current) throw new Error('Please sign in to continue.')
    try {
      return await strapiRequest(path, { ...options, token: tokenRef.current })
    } catch (error) {
      if (error?.status !== 401) throw error
      try {
        const refreshedToken = await refreshAccessToken()
        return await strapiRequest(path, { ...options, token: refreshedToken })
      } catch (refreshError) {
        saveSession(null, null)
        throw refreshError
      }
    }
  }, [refreshAccessToken, saveSession])

  const logout = useCallback(async () => {
    const currentToken = tokenRef.current
    try {
      if (currentToken) {
        await strapiRequest('/api/auth/logout', {
          method: 'POST',
          body: {},
          token: currentToken,
        })
      }
    } finally {
      saveSession(null, null)
    }
  }, [saveSession])

  const value = useMemo(() => ({
    user,
    accessToken,
    ready,
    login,
    register,
    forgotPassword,
    resetPassword,
    logout,
    authenticatedRequest,
    requestEmailCode, confirmEmailCode,
  }), [user, accessToken, ready, login, register, forgotPassword, resetPassword, logout, authenticatedRequest, requestEmailCode, confirmEmailCode])

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

