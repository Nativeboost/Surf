import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import styles from './CookieNotice.module.css'

const key = 'surf.cookie-choice.v1'
const week = 7 * 24 * 60 * 60 * 1000

function readChoice() {
  try {
    const stored = localStorage.getItem(key)
    if (stored === 'rejected') return stored
    const expires = Number(stored)
    const remaining = expires - Date.now()
    return remaining > 0 && remaining <= week ? expires : null
  } catch {
    return null
  }
}

export default function CookieNotice() {
  const [choice, setChoice] = useState(readChoice)

  useEffect(() => {
    function sync(event) {
      if (!event.key || event.key === key) setChoice(readChoice())
    }
    window.addEventListener('storage', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      window.removeEventListener('storage', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [])

  useEffect(() => {
    if (typeof choice !== 'number') return
    const timeout = setTimeout(() => setChoice(readChoice()), choice - Date.now())
    return () => clearTimeout(timeout)
  }, [choice])

  function save(value) {
    try {
      localStorage.setItem(key, String(value))
    } catch {
      // Private browsing may only allow us to remember this choice in memory.
    }
    setChoice(value)
  }

  if (choice) return null
  return (
    <section className={styles.notice} aria-labelledby="cookie-title">
      <h3 id="cookie-title">This site uses cookies</h3>
      <p>
        Cookies on this site help improve your experience and deliver personalized content.
        Click &quot;Accept all&quot; to consent to the use of these cookies.{' '}
        <Link to="/cookie-policy">Read more</Link>
      </p>
      <div>
        <button type="button" onClick={() => save('rejected')}>Reject all</button>
        <button type="button" onClick={() => save(Date.now() + week)}>Accept all</button>
      </div>
    </section>
  )
}
