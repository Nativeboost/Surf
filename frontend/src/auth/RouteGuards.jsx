import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './useAuth.js'
import { lazy, Suspense } from 'react'
import styles from '../pages/AuthPages.module.css'

const AccountStore = lazy(() => import('../account/AccountStore.jsx'))

function CheckingSession() {
  return (
    <main className={styles.checking} aria-live="polite">
      <span className={styles.checking__spinner} aria-hidden="true" />
      <span>Checking your session…</span>
    </main>
  )
}

export function RequireAuth() {
  const { user, ready } = useAuth()
  const location = useLocation()
  if (!ready) return <CheckingSession />
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  return <Suspense fallback={<CheckingSession />}><AccountStore key={user.id}><Outlet /></AccountStore></Suspense>
}

export function GuestOnly() {
  const location = useLocation()
  const { user, ready } = useAuth()
  if (!ready) return <CheckingSession />
  if (user) {
    const from = location.state?.from
    const to = from && /^\/dashboard(?:\/|$)/.test(from.pathname)
      ? { pathname: from.pathname, search: from.search, hash: from.hash }
      : new URLSearchParams(location.search).get('next') === 'cards' ? '/dashboard/cards' : '/dashboard'
    return <Navigate to={to} replace />
  }
  return <Outlet />
}
