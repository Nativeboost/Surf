import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import Icon from './Icon.jsx'
import styles from './Navbar.module.css'

const caseLinks = [
  ['Cards for iGaming', 'Fund betting and gaming accounts', 'game', '/cards-for-igaming'],
  ['Card for AI Tools', 'ChatGPT, Claude and Midjourney', 'ai', '/cards-for-ai-tools'],
  ['Cards for Ads', 'Google, Meta and TikTok ad spend', 'ads', '/cards-for-ads'],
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

const cardLinks = [
  ['Virtual card', 'Instant card for online payments', 'card', '/virtual-card'],
  ['Physical Card (soon)', 'Premium metal card for in-store spend', 'card2', null],
]

// Original 20 × 20 paths from Figma, menu-icon components 390:981–999.
const menuPaths = {
  "card": "M18.3376 8.33315V16.6665C18.3376 17.1267 17.9645 17.4998 17.5042 17.4998H2.50423C2.044 17.4998 1.6709 17.1267 1.6709 16.6665V8.33315H18.3376ZM18.3376 6.66648H1.6709V3.33315C1.6709 2.87291 2.044 2.49982 2.50423 2.49982H17.5042C17.9645 2.49982 18.3376 2.87291 18.3376 3.33315V6.66648ZM12.5042 13.3332V14.9998H15.8376V13.3332H12.5042Z",
  "card2": "M18.3376 9.16649V16.6665C18.3376 17.1267 17.9645 17.4998 17.5042 17.4998H2.50423C2.044 17.4998 1.6709 17.1267 1.6709 16.6665V9.16649H18.3376ZM18.3376 5.83315H1.6709V3.33315C1.6709 2.87291 2.044 2.49982 2.50423 2.49982H17.5042C17.9645 2.49982 18.3376 2.87291 18.3376 3.33315V5.83315Z",
  "game": "M14.1663 3.33331C16.9278 3.33331 19.1663 5.57189 19.1663 8.33331V11.6666C19.1663 14.4281 16.9278 16.6666 14.1663 16.6666H5.83301C3.07158 16.6666 0.833008 14.4281 0.833008 11.6666V8.33331C0.833008 5.57189 3.07158 3.33331 5.83301 3.33331H14.1663ZM8.33301 7.49998H6.66634V9.16665H4.99967V10.8333H6.66551L6.66634 12.5H8.33301L8.33217 10.8333H9.99967V9.16665H8.33301V7.49998ZM14.9997 10.8333H13.333V12.5H14.9997V10.8333ZM13.333 7.49998H11.6663V9.16665H13.333V7.49998Z",
  "ai": "M11.6663 3.69794C12.7882 3.69794 13.6976 2.78851 13.6976 1.66669H14.6351C14.6351 2.78851 15.5445 3.69794 16.6663 3.69794V4.63544C15.5445 4.63544 14.6351 5.54486 14.6351 6.66669H13.6976C13.6976 5.54486 12.7882 4.63544 11.6663 4.63544V3.69794ZM0.833008 9.16669C3.59443 9.16669 5.83301 6.92811 5.83301 4.16669H7.49967C7.49967 6.92811 9.73826 9.16669 12.4997 9.16669V10.8334C9.73826 10.8334 7.49967 13.0719 7.49967 15.8334H5.83301C5.83301 13.0719 3.59443 10.8334 0.833008 10.8334V9.16669ZM14.3747 11.6667C14.3747 13.1624 13.1621 14.375 11.6663 14.375V15.625C13.1621 15.625 14.3747 16.8376 14.3747 18.3334H15.6247C15.6247 16.8376 16.8373 15.625 18.333 15.625V14.375C16.8373 14.375 15.6247 13.1624 15.6247 11.6667H14.3747Z",
  "ads": "M17.5 8.38583V3.33333C17.5 2.8731 17.1269 2.5 16.6667 2.5H15.8333C14.1845 4.14887 11.0856 5.07273 9.16667 5.51067V14.4893C11.0856 14.9272 14.1845 15.8512 15.8333 17.5H16.6667C17.1269 17.5 17.5 17.1269 17.5 16.6667V11.6142C18.2188 11.4292 18.75 10.7766 18.75 10C18.75 9.22342 18.2188 8.57083 17.5 8.38583ZM4.16667 5.83333C3.24619 5.83333 2.5 6.57952 2.5 7.5V12.5C2.5 13.4205 3.24619 14.1667 4.16667 14.1667H5L5.83333 18.3333H7.5V5.83333H4.16667Z",
  "cloud": "M14.1663 5.83335C11.3084 5.83335 8.87042 7.63172 7.92246 10.1586L9.48342 10.7439C10.1944 8.84877 12.0228 7.50002 14.1663 7.50002C14.7483 7.50002 15.3069 7.59942 15.8263 7.78216C17.7718 8.46669 19.1663 10.3205 19.1663 12.5C19.1663 15.2614 16.9278 17.5 14.1663 17.5H5.83301C3.07158 17.5 0.833008 15.2614 0.833008 12.5C0.833008 10.3205 2.22756 8.46669 4.17304 7.78216C4.16859 7.68868 4.16634 7.59461 4.16634 7.50002C4.16634 4.27836 6.77802 1.66669 9.99967 1.66669C12.7013 1.66669 14.9741 3.50335 15.6373 5.99618C15.1641 5.8896 14.6718 5.83335 14.1663 5.83335Z",
  "repeat": "M4.99967 3.33331H17.4997C17.9599 3.33331 18.333 3.70641 18.333 4.16665V9.99998H16.6663V4.99998H4.99967V7.49998L0.833008 4.16665L4.99967 0.833313V3.33331ZM14.9997 16.6666H2.49967C2.03944 16.6666 1.66634 16.2936 1.66634 15.8333V9.99998H3.33301V15H14.9997V12.5L19.1663 15.8333L14.9997 19.1666V16.6666Z"
}

function ProductGroup({ heading, links, onNavigate }) {
  return (
    <div className={styles.navbar__megaColumn}>
      <p className={styles.navbar__megaHeading}>{heading}</p>
      {links.map(([title, description, icon, to]) => {
        const content = (
          <>
            <span className={styles.navbar__megaIcon}>
              <svg width="20" height="20" viewBox="0 0 20 20" fill="#14141c" aria-hidden="true">
                <path d={menuPaths[icon]} />
              </svg>
            </span>
            <span className={styles.navbar__megaCopy}>
              <span className={styles.navbar__megaTitle}>{title}</span>
              <span className={styles.navbar__megaDescription}>{description}</span>
            </span>
          </>
        )
        return to ? (
          <Link className={styles.navbar__megaItem} to={to} onClick={onNavigate} key={title}>{content}</Link>
        ) : (
          <span key={title} className={`${styles.navbar__megaItem} ${styles['navbar__megaItem--disabled']}`} aria-disabled="true">{content}</span>
        )
      })}
    </div>
  )
}

function ProductGroups({ onNavigate }) {
  return (
    <>
      <ProductGroup heading="CARDS" links={cardLinks} onNavigate={onNavigate} />
      <ProductGroup heading="USE CASES" links={caseLinks} onNavigate={onNavigate} />
    </>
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
            <div className={styles.navbar__megaMenu} id="product-menu">
              <ProductGroups onNavigate={closeMenus} />
            </div>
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
          <ProductGroups onNavigate={closeMenus} />
        </div>
      </nav>
    </header>
  )
}
