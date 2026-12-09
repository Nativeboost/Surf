import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth.js'
import Icon from './Icon.jsx'
import styles from './DashboardLayout.module.css'

const navItems = [
  { label: 'Home', to: '/dashboard', icon: 'list', end: true },
  { label: 'Cards', to: '/dashboard/cards', icon: 'card' },
  { label: 'Add money', to: '/dashboard/add-money', icon: 'wallet' },
  { label: 'Invite friends', to: '/dashboard/support', icon: 'sparkle' },
  { label: 'Support', to: '/dashboard/support', icon: 'shield' },
]

export default function DashboardLayout({ children }) {
  const [show2FA, setShow2FA] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const { logout } = useAuth()
  const navigate = useNavigate()

  const menuButton = useRef(null)
  const sidebar = useRef(null)

  useEffect(() => {
    if (!mobileOpen) return
    sidebar.current?.querySelector('a[aria-current="page"], nav a')?.focus()
    const closeOnEscape = event => {
      if (event.key === 'Escape') {
        setMobileOpen(false)
        menuButton.current?.focus()
      }
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [mobileOpen])

  const handleLogout = async () => {
    if (leaving) return
    setLeaving(true)
    setLogoutError('')
    try {
      await logout()
      navigate('/login', { replace: true })
    } catch {
      setLogoutError('Could not confirm sign-out. Please try again.')
      setLeaving(false)
    }
  }

  return (
    <div className={styles.layout}>
      <aside ref={sidebar} id="dashboard-sidebar" className={`${styles.sidebar} ${mobileOpen ? styles['sidebar--open'] : ''}`}>
        <div className={styles.sidebar__top}>
          <Link className={styles.sidebar__brand} to="/">
            <img src="/images/surf-card-mark.png" alt="" width="34" height="34" />
            <span><strong>Surf</strong> Card</span>
          </Link>
          <nav className={styles.sidebar__nav} aria-label="Dashboard navigation">
            {navItems.map((item) => (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.end}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `${styles.sidebar__link} ${isActive ? styles['sidebar__link--active'] : ''}`
                }
              >
                <Icon name={item.icon} size={18} />
                <span>{item.label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className={styles.sidebar__bottom}>
          {show2FA ? (
            <div className={styles.twoFa}>
              <div className={styles.twoFa__head}>
                <span className={styles.twoFa__title}>
                  <Icon name="shield" size={16} /> Enable 2FA
                </span>
                <button
                  type="button"
                  className={styles.twoFa__close}
                  aria-label="Dismiss 2FA prompt"
                  onClick={() => setShow2FA(false)}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
              <p className={styles.twoFa__text}>
                Protect your Surf Card account with two-factor authentication.
              </p>
              <button type="button" className={styles.twoFa__button}>
                Enable 2FA
              </button>
            </div>
          ) : null}

          {logoutError && <p role="alert">{logoutError}</p>}
          <button className={styles.sidebar__logout} type="button" disabled={leaving} onClick={handleLogout}>
            <Icon name="arrow" size={16} />
            <span>Log out</span>
          </button>
        </div>
      </aside>

      {mobileOpen && <button type="button" className={styles.backdrop} aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
      <div className={styles.mainWrap}>
        <header className={styles.mobileBar}>
          <button
            type="button"
            className={styles.mobileBar__toggle}
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            ref={menuButton}
            aria-controls="dashboard-sidebar"
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((v) => !v)}
          >
            <Icon name={mobileOpen ? 'close' : 'menu'} size={22} />
          </button>
          <Link className={styles.sidebar__brand} to="/">
            <img src="/images/surf-card-mark.png" alt="" width="30" height="30" />
            <span><strong>Surf</strong> Card</span>
          </Link>
          <a className={styles.mobileSupport} href="https://t.me/surf_card" target="_blank" rel="noopener noreferrer" aria-label="Chat with Surf support on Telegram">
            <Icon name="support" size={20} />
          </a>
        </header>
        <main className={styles.content}>{children}</main>
        <nav aria-label="Mobile dashboard" className={styles.bottomNav}>
          {[['Home','/dashboard','home'],['Add money','/dashboard/add-money','wallet'],['Cards','/dashboard/cards','card']].map(([label,to,icon]) => (
            <NavLink key={to} to={to} end><Icon name={icon} size={20}/>{label}</NavLink>
          ))}
        </nav>
      </div>
    </div>
  )
}
