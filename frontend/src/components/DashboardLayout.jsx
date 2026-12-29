import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useMatch, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth.js'
import Icon from './Icon.jsx'
import styles from './DashboardLayout.module.css'

const home = { label: 'Home', to: '/dashboard', icon: 'home', end: true }
const cards = { label: 'Cards', to: '/dashboard/cards', icon: 'card' }
const addMoney = { label: 'Add money', to: '/dashboard/add-money', icon: 'wallet' }
const mobileNavItems = [home, cards, addMoney]
const navItems = [
  { ...home, icon: 'list' }, cards, addMoney,
  { label: 'Support', to: '/dashboard/support', icon: 'shield' },
  { label: 'Settings', to: '/dashboard/settings', icon: 'settings' },
]

export default function DashboardLayout({ children }) {
  const [show2FA, setShow2FA] = useState(true)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const { logout, user } = useAuth()
  const navigate = useNavigate()
  const inSupport = useMatch('/dashboard/support/*')
  const inSettings = useMatch('/dashboard/settings/*')

  const menuButton = useRef(null)
  const sidebar = useRef(null)

  function closeMenu() {
    setMobileOpen(false)
    menuButton.current?.focus({ preventScroll: true })
  }

  useEffect(() => {
    if (!mobileOpen) return
    const panel = sidebar.current
    const firstLink = panel.querySelector('nav a[aria-current="page"]') || panel.querySelector('nav a')
    const focusFrame = requestAnimationFrame(() => firstLink?.focus({ preventScroll: true }))
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const closeOnEscape = event => {
      if (event.key === 'Escape') closeMenu()
    }
    const desktop = window.matchMedia('(min-width: 1025px)')
    const closeOnResize = event => { if (event.matches) setMobileOpen(false) }
    document.addEventListener('keydown', closeOnEscape)
    desktop.addEventListener('change', closeOnResize)
    if (desktop.matches) setMobileOpen(false)
    window.addEventListener('popstate', closeMenu)
    return () => {
      cancelAnimationFrame(focusFrame)
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', closeOnEscape)
      desktop.removeEventListener('change', closeOnResize)
      window.removeEventListener('popstate', closeMenu)
    }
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
      <aside ref={sidebar} id="dashboard-sidebar" aria-label="Account menu" className={`${styles.sidebar} ${mobileOpen ? styles['sidebar--open'] : ''}`}>
        <div className={styles.sidebar__top}>
          <div className={styles.sheetHeading}>Menu</div>
          <Link className={styles.sidebar__brand} to="/">
            <img src="/images/surf-card-mark.png" alt="" width="34" height="34" />
            <span><strong>Surf</strong> Card</span>
          </Link>
          {user?.email && (
            <div className={styles.identity}>
              <span aria-hidden="true" className={styles.avatar}>{user.email.slice(0, 1).toUpperCase()}</span>
              <span className={styles.email} title={user.email}>{user.email}</span>
            </div>
          )}
          <nav className={styles.sidebar__nav} aria-label="Dashboard navigation">
            {navItems.map((item) => (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.end}
                onClick={() => { if (mobileOpen) closeMenu() }}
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
          {user?.twoFactorEnabled !== false ? (
            <Link className={styles.twoFa__title} to="/dashboard/settings#security" onClick={closeMenu}>
              <Icon name="shield" size={16} /> {user?.twoFactorEnabled === true ? '2FA enabled' : 'Security settings'}
            </Link>
          ) : show2FA && !inSettings ? (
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
              <button type="button" className={styles.twoFa__button} onClick={() => { closeMenu(); navigate('/dashboard/settings#security') }}>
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

      {mobileOpen && <button type="button" tabIndex={-1} className={styles.backdrop} aria-label="Close navigation" onClick={closeMenu} />}
      <div className={styles.mainWrap}>
        <header className={styles.mobileBar} inert={mobileOpen}>
          <Link className={styles.sidebar__brand} to="/">
            <img src="/images/surf-card-mark.png" alt="" width="30" height="30" />
            <span><strong>Surf</strong> Card</span>
          </Link>
          <a className={styles.mobileSupport} href="https://t.me/surf_card" target="_blank" rel="noopener noreferrer" aria-label="Chat with Surf support on Telegram">
            <Icon name="support" size={20} />
          </a>
        </header>
        <main className={styles.content} inert={mobileOpen}>{children}</main>
        <nav aria-label="Mobile dashboard" className={styles.bottomNav} data-open={mobileOpen}>
          {mobileNavItems.map(({ label, to, icon, end }) => (
            <NavLink className={styles.tab} key={to} to={to} end={end} onClick={() => setMobileOpen(false)}>
              <span className={styles.tabIcon}><Icon name={icon} size={22} /></span>
              {label}
            </NavLink>
          ))}
          <button
            className={styles.tab}
            type="button"
            ref={menuButton}
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            aria-controls="dashboard-sidebar"
            aria-expanded={mobileOpen}
            data-selected={Boolean(inSupport || inSettings) || mobileOpen}
            onClick={() => setMobileOpen(open => !open)}
          >
            <span className={styles.tabIcon}><Icon name={mobileOpen ? 'close' : 'menu'} size={22} /></span>
            Menu
          </button>
        </nav>
      </div>
    </div>
  )
}
