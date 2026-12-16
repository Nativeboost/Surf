import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from './Icon.jsx'
import styles from './Navbar.module.css'

const caseLinks = [
  ['Cards for iGaming', 'Fund betting and gaming accounts', 'game', '/cards-for-igaming'],
  ['Card for AI Tools', 'ChatGPT, Claude and Midjourney', 'sparkle', '/cards-for-ai-tools'],
  ['Cards for Ads', 'Google, Meta and TikTok ad spend', 'megaphone', '/cards-for-ads'],
  ['Cards for SaaS', 'Software and cloud services', 'cloud', '/cards-for-saas'],
  ['Cards for Subscriptions', 'Recurring payments with limits', 'repeat', '/cards-for-subscriptions'],
]

function Brand({ compact = false }) {
  return (
    <Link className={styles.navbar__brand} to="/" aria-label="Surf Card home">
      <img src="/images/surf-card-mark.png" alt="" width="36" height="36" />
      <span><strong>Surf</strong> Card</span>
    </Link>
  )
}

function MegaMenu({ onNavigate }) {
  return (
    <div className={styles.navbar__megaMenu} id="product-menu">
      <div className={styles.navbar__megaColumn}>
        <p className={styles.navbar__megaHeading}>CARDS</p>
        <Link className={styles.navbar__megaItem} to="/virtual-card" onClick={onNavigate}>
          <span className={styles.navbar__megaIcon}><Icon name="card" size={20} /></span>
          <span className={styles.navbar__megaCopy}>
            <span className={styles.navbar__megaTitle}>Virtual card</span>
            <span className={styles.navbar__megaDescription}>Instant card for online payments</span>
          </span>
        </Link>
        <a className={`${styles.navbar__megaItem} ${styles['navbar__megaItem--disabled']}`} href="#pricing" onClick={onNavigate}>
          <span className={styles.navbar__megaIcon}><Icon name="card" size={20} /></span>
          <span className={styles.navbar__megaCopy}>
            <span className={styles.navbar__megaTitle}>Physical Card (soon)</span>
            <span className={styles.navbar__megaDescription}>Premium metal card for in-store spend</span>
          </span>
        </a>
      </div>
      <div className={styles.navbar__megaColumn}>
        <p className={styles.navbar__megaHeading}>USE CASES</p>
        {caseLinks.map(([title, description, icon, to]) => (
          <Link className={styles.navbar__megaItem} to={to} onClick={onNavigate} key={title}>
            <span className={styles.navbar__megaIcon}><Icon name={icon} size={20} /></span>
            <span className={styles.navbar__megaCopy}>
              <span className={styles.navbar__megaTitle}>{title}</span>
              <span className={styles.navbar__megaDescription}>{description}</span>
            </span>
          </Link>
        ))}
      </div>
    </div>
  )
}

export default function Navbar({ variant = 'default', showAbout = false }) {
  const [productOpen, setProductOpen] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const rootRef = useRef(null)

  useEffect(() => {
    function onKeyDown(event) {
      if (event.key === 'Escape') {
        setProductOpen(false)
        setMobileOpen(false)
      }
    }
    function onPointerDown(event) {
      if (rootRef.current && !rootRef.current.contains(event.target)) {
        setProductOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [])

  const closeMenus = () => {
    setProductOpen(false)
    setMobileOpen(false)
  }

  return (
    <header className={`${styles.navbar} ${variant === 'white' ? styles['navbar--white'] : ''}`} ref={rootRef}>
      <div className={styles.navbar__inner}>
        <Brand />
        <nav className={styles.navbar__desktopNav} aria-label="Main navigation">
          <button
            className={`${styles.navbar__link} ${styles.navbar__productButton}`}
            type="button"
            aria-expanded={productOpen}
            aria-controls="product-menu"
            onClick={() => setProductOpen((open) => !open)}
            onMouseEnter={() => setProductOpen(true)}
          >
            Product <Icon name="chevron" size={14} />
          </button>
          <Link className={styles.navbar__link} to="/pricing">Pricing</Link>
          <a className={styles.navbar__link} href="/#markets">Markets</a>
          {showAbout && <Link className={styles.navbar__link} to="/about-us">About Us</Link>}
          <a className={styles.navbar__link} href="#faq">FAQ</a>
          <a className={styles.navbar__link} href="/blog">Blog</a>
        </nav>
        <div className={styles.navbar__actions}>
          <Link className={styles.navbar__login} to="/login" aria-label="Log in">Log in</Link>
          <Link className={styles.navbar__signup} to="/register">Sign up</Link>
        </div>
        <button
          className={styles.navbar__toggle}
          type="button"
          aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={mobileOpen}
          aria-controls="mobile-navigation"
          onClick={() => setMobileOpen((open) => !open)}
        >
          <Icon name={mobileOpen ? 'close' : 'menu'} size={24} />
        </button>
        {productOpen ? (
          <div
            className={`${styles.navbar__desktopMenuWrap} ${styles['navbar__desktopMenuWrap--open']}`}
            onMouseLeave={() => setProductOpen(false)}
          >
            <MegaMenu onNavigate={closeMenus} />
          </div>
        ) : null}
      </div>

      <div className={`${styles.navbar__scrim} ${mobileOpen ? styles['navbar__scrim--open'] : ''}`} onClick={closeMenus} aria-hidden="true" />
      <nav
        className={`${styles.navbar__mobileMenu} ${mobileOpen ? styles['navbar__mobileMenu--open'] : ''}`}
        id="mobile-navigation"
        aria-label="Mobile navigation"
        aria-hidden={!mobileOpen}
        inert={!mobileOpen}
      >
        <div className={styles.navbar__mobileHead}>
          <Brand />
          <button className={styles.navbar__mobileClose} type="button" onClick={closeMenus} aria-label="Close menu">
            <Icon name="close" size={22} />
          </button>
        </div>
        <div className={styles.navbar__mobileMainLinks}>
          <Link to="/pricing" onClick={closeMenus}>Pricing</Link>
          <a href="/blog" onClick={closeMenus}>Blog</a>
          <a href="#faq" onClick={closeMenus}>FAQ</a>
        </div>
        <div className={styles.navbar__mobileProduct}>
          <p className={styles.navbar__mobileProductTitle}>Product</p>
          <p className={styles.navbar__mobileGroup}>CARDS</p>
          <Link to="/virtual-card" onClick={closeMenus}>Virtual card</Link>
          <a className={styles.navbar__mobileDisabled} href="#pricing" onClick={closeMenus}>Physical Card (soon)</a>
          <p className={styles.navbar__mobileGroup}>USE CASES</p>
          {caseLinks.map(([title, , , to]) => <Link to={to} onClick={closeMenus} key={title}>{title}</Link>)}
        </div>
      </nav>
    </header>
  )
}
