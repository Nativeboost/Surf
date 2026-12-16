import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import styles from './DashboardTour.module.css'

const memory = new Map()
function read(key) {
  try { return localStorage.getItem(key) || memory.get(key) }
  catch { return memory.get(key) }
}
function remember(key, value) {
  memory.set(key, value)
  try { localStorage.setItem(key, value) } catch { /* session only */ }
}

function positionCoach(dialog, step) {
  const panel = dialog.querySelector('section')
  const ring = dialog.querySelector('i')
  const path = step === 1 ? '/dashboard/cards' : '/dashboard/add-money'
  function place() {
    const targets = document.querySelectorAll('[data-surf-account] a[href="' + path + '"], nav a[href="' + path + '"]')
    const visible = [...targets].filter(el => el.offsetWidth && el.offsetHeight)
    const target = visible.find(el => el.closest('[data-surf-account]') && el.closest('section')) || visible[0]
    const rect = target?.getBoundingClientRect()
    const { clientWidth: w, clientHeight: h } = dialog
    const { offsetWidth: width, offsetHeight: height } = panel
    const below = rect && rect.bottom + height + 32 <= h
    const fits = rect && rect.top >= 4 && rect.bottom <= h - 4 && (below || rect.top >= height + 32)
    ring.hidden = !fits
    dialog.classList.toggle(styles.dim, !fits)
    if (!fits) {
      panel.style.cssText = ''
      return
    }
    Object.assign(ring.style, {
      left: rect.left - 4 + 'px', top: rect.top - 4 + 'px',
      width: rect.width + 8 + 'px', height: rect.height + 8 + 'px'
    })
    panel.style.left = Math.max(12, Math.min(w - width - 12, rect.left + (rect.width - width) / 2)) + 'px'
    panel.style.top = (below ? rect.bottom + 20 : rect.top - height - 20) + 'px'
  }
  const observer = new ResizeObserver(place)
  observer.observe(dialog)
  observer.observe(panel)
  place()
  window.addEventListener('scroll', place, true)
  return () => {
    observer.disconnect()
    window.removeEventListener('scroll', place, true)
  }
}

export default function DashboardTour({ userId, account, testing }) {
  const key = 'surf:tour:v1:' + userId
  const active = Boolean(account.cards.some(card => card.status !== 'frozen') || account.liveCards?.length)
  const fresh = !account.cards.length && !account.liveCards?.length && !account.livePurchases?.length
  const [step, setStep] = useState(() => fresh && !read(key) ? 0 : null)
  const replay = useRef(false)
  const dialog = useRef(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!replay.current && active && read(key) === 'waiting') setStep(2)
  }, [active, key])

  const open = step !== null
  useLayoutEffect(() => {
    if (!open) return
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [open])

  useLayoutEffect(() => {
    if (!step) return
    const node = dialog.current
    node.querySelector('button:last-child')?.focus({ preventScroll: true })
    return positionCoach(node, step)
  }, [step])

  useEffect(() => {
    if (step !== 0) return
    const timer = setTimeout(() => setStep(1), 2000)
    return () => clearTimeout(timer)
  }, [step])

  function finish(next = false) {
    if (next && replay.current) return setStep(2)
    if (!replay.current) remember(key, next ? 'waiting' : 'done')
    replay.current = false
    setStep(null)
    if (next) navigate('/dashboard/cards')
  }

  return <>
    {testing && <button className={styles.test} type="button" onClick={() => {
      replay.current = true
      window.scrollTo({ top: 0, behavior: 'instant' })
      setStep(0)
    }}>↻ Replay tour</button>}
    {open && <dialog ref={dialog} className={styles.tour} aria-labelledby="tour-title"
      onCancel={event => { event.preventDefault(); finish() }}>
      {step === 0 ? <div className={styles.welcome} role="status">
        <svg width="64" height="64" viewBox="0 0 64 64" aria-hidden="true">
          <defs><linearGradient id="surf-wave" x2="0" y2="1">
            <stop stopColor="#00d9ff"/><stop offset="1" stopColor="#503aff"/>
          </linearGradient></defs>
          <g stroke="url(#surf-wave)" fill="none" strokeWidth="3" strokeLinecap="round">
            <circle cx="32" cy="32" r="30"/>
            <path d="M4 39 Q16 50 28 31 Q38 16 50 26 M38 35 Q49 48 61 36"/>
          </g>
        </svg>
        <h2 id="tour-title">We're glad you're here, <span>Surf</span></h2>
        <p>Next, let's set up your card workspace.</p>
        <div className={styles.spinner}/>
      </div> : <>
        <i aria-hidden="true"/>
        <section>
          <strong>Step {step} of 2</strong>
          <h2 id="tour-title">{step === 1 ? 'Choose your first card' : 'Add money to your card'}</h2>
          <p>{step === 1 ? 'Choose a card and complete the payment. Your card activates automatically once payment is confirmed.' : 'Your card is active. Choose Add money to top up with crypto.'}</p>
          <footer>
            {step === 1 && <button type="button" onClick={() => finish()}>Skip</button>}
            <button type="button" onClick={() => finish(step === 1)}>{step === 1 ? 'Next' : 'Got it'}</button>
          </footer>
        </section>
      </>}
    </dialog>}
  </>
}
