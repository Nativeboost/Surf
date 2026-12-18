import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from './useAuth.js'
import { Component, lazy, Suspense, useState, useEffect } from 'react'
import styles from '../pages/AuthPages.module.css'

const AccountStore = lazy(() => import('../account/AccountStore.jsx'))

// A tab opened before a deployment may reference retired chunk URLs.
// Offer a fresh document without automatically resubmitting any operation.
function Recovery() {
  return (
    <main className={styles.checking} role="alert">
      <p>We couldn’t open your dashboard.</p>
      <button type="button" onClick={() => window.location.reload()}>Reload dashboard</button>
    </main>
  )
}

class DashboardBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    return this.state.failed ? <Recovery /> : this.props.children
  }
}

function CheckingSession() {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 12000)
    return () => clearTimeout(timer)
  }, [])
  return (
    <main className={styles.checking} aria-live="polite">
      <span className={styles.checking__spinner} aria-hidden="true" />
      <span>Checking your session…</span>
      {slow && <button type="button" onClick={() => window.location.reload()}>Reload dashboard</button>}
    </main>
  )
}

export function RequireAuth() {
  const { user, ready, restoreFailed } = useAuth()
  const location = useLocation()
  if (!ready) return <CheckingSession />
  if (!user && restoreFailed) return <Recovery />
  if (!user) return <Navigate to="/login" replace state={{ from: location }} />
  return (
    <DashboardBoundary key={user.id}>
      <Suspense fallback={<CheckingSession />}>
        <AccountStore><Outlet /></AccountStore>
      </Suspense>
    </DashboardBoundary>
  )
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
