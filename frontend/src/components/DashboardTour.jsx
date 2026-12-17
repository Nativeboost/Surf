import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import styles from './DashboardTour.module.css'

const memory = new Map()
function read(key) {
  try { return localStorage.getItem(key) || memory.get(key) }
  catch { return memory.get(key) }
}
export function hasTourProgress(userId) {
  return Boolean(read('surf:tour:v1:' + userId))
}
function remember(key, value) {
  memory.set(key, value)
  try { localStorage.setItem(key, value) } catch { /* session only */ }
}

function positionCoach(dialog, step) {
  const panel = dialog.querySelector('section')
  const ring = dialog.querySelector('i')
  const path = step === 1 ? '/dashboard/cards' : '/dashboard/add-money'
  const selector = '[data-surf-account] section a[href="' + path + '"]'
  let primary, frame, previous
  function place() {
    if (!primary?.isConnected) primary = document.querySelector(selector)
    const target = primary?.offsetWidth ? primary :
      [...document.querySelectorAll('nav a[href="' + path + '"]')].find(el => el.offsetWidth && el.offsetHeight)
    const rect = target?.getBoundingClientRect()
    const { clientWidth: w, clientHeight: h } = dialog
    const { offsetWidth: width, offsetHeight: height } = panel
    if (previous && previous.w === w && previous.h === h &&
        previous.width === width && previous.height === height &&
        previous.rect?.x === rect?.x && previous.rect?.y === rect?.y &&
        previous.rect?.width === rect?.width && previous.rect?.height === rect?.height) return
    previous = { rect, w, h, width, height }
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
  // A snap/maximize can move the action after the last viewport resize.
  // Follow its actual position only while a coach mark is visible.
  function follow() {
    place()
    frame = requestAnimationFrame(follow)
  }
  follow()
  return () => cancelAnimationFrame(frame)
}

export default function DashboardTour({ userId, account, testing }) {
  const key = 'surf:tour:v1:' + userId
  // Add money currently accepts only portfolio cards, not issuer-only records.
  const active = Boolean(account.cards.some(card => card.status !== 'frozen'))
  const fresh = !account.balanceCents && !account.cards.length && !account.liveCards?.length && !account.livePurchases?.length
  const [step, setStep] = useState(() => fresh && !read(key) ? 0 : null)
  const replay = useRef(false)
  const dialog = useRef(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!replay.current && active && read(key) === 'waiting') setStep(2)
  }, [active, key])

  const [leaving, setLeaving] = useState(false)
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

  useLayoutEffect(() => {
    if (step !== 0) return
    const timer = setTimeout(() => {
      setLeaving(true)
      setStep(1)
    }, 840)
    return () => clearTimeout(timer)
  }, [step])

  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => setLeaving(false), 160)
    return () => clearTimeout(timer)
  }, [leaving])

  function finish(next = false) {
    setLeaving(false)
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
      {(step === 0 || leaving) && <div className={styles.welcome} data-leaving={leaving} aria-hidden={leaving} role="status">
        <img src="/images/surf-card-mark.png" width="64" height="64" decoding="sync" alt="" />
        <h2 id={leaving ? undefined : "tour-title"}>We're glad you're here, <span>Surf</span></h2>
        <p>Next, let's set up your card workspace.</p>
        <div className={styles.spinner}/>
      </div>}
      {step !== 0 && <>
        <i aria-hidden="true"/>
        <section>
          <strong>Step {step} of 2</strong>
          <h2 id="tour-title">{step === 1 ? 'Choose your first card' : 'Add money to your card'}</h2>
          <p>{step === 1 ? 'Your card activates automatically after payment confirmation.' : 'Your card is active. Choose Add money to top up with crypto.'}</p>
          <footer>
            {step === 1 && <button type="button" onClick={() => finish()}>Skip</button>}
            <button type="button" onClick={() => finish(step === 1)}>{step === 1 ? 'Next' : 'Got it'}</button>
          </footer>
        </section>
      </>}
    </dialog>}
  </>
}
