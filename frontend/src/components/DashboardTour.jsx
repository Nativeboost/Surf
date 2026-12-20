import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { portfolioApi } from '../account/portfolioApi.js'
import WelcomePanel from './WelcomePanel.jsx'
import styles from './DashboardTour.module.css'

const dashboardSteps = [
  ['[data-tour="balance"]', 'Welcome to Surf Card', 'See your total balance across cards here. Each card has its own balance below.'],
  ['[data-tour="actions"] a[href="/dashboard/cards"]', 'Choose a card', 'Compare Flex+ and Business, check fees and choose a card that fits how you pay.'],
  ['[data-tour="actions"] a[href="/dashboard/add-money"]', 'Add money', 'Choose a card and enter an amount to see the fee and how much will reach your card.'],
  ['[data-tour="actions"] button', 'Track activity', 'See your top-ups here. For one card’s history, expand that card and choose Activity.'],
  ['nav a[href="/dashboard/settings"], nav button[aria-label="Open menu"]', 'Protect your account', 'Open Settings to enable two-factor authentication. On mobile, find Settings in Menu.'],
]

// Issuer-only accounts have no sandbox balance or activity controls.
const issuedSteps = [
  ['nav a[href="/dashboard"]', 'Welcome to Surf Card', 'Home shows your issued cards and their current status.'],
  ['[data-tour="issued"] h3', 'Find your card', 'Use the card name and last four digits to identify your card. Keep your full details private.'],
  ['nav a[href="/dashboard/cards"]', ...dashboardSteps[1].slice(1)],
  ['nav a[href="/dashboard/add-money"]', 'Add money', 'Check which cards are eligible for top-ups here.'],
  dashboardSteps[4],
]

function positionCoach(dialog, selector) {
  const panel = dialog.querySelector('section')
  const ring = dialog.querySelector('i')
  let frame, previous
  function place() {
    const target = [...document.querySelectorAll(selector)].find(el =>
      el.offsetWidth && el.offsetHeight && !el.closest('[inert]') && getComputedStyle(el).visibility === 'visible')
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
      delete panel.dataset.side
      panel.style.cssText = ''
      return
    }
    Object.assign(ring.style, {
      left: rect.left - 4 + 'px', top: rect.top - 4 + 'px',
      width: rect.width + 8 + 'px', height: rect.height + 8 + 'px'
    })
    const left = Math.max(12, Math.min(w - width - 12, rect.left + (rect.width - width) / 2))
    panel.style.left = left + 'px'
    panel.dataset.side = below ? 'bottom' : 'top'
    panel.style.setProperty('--tip', Math.min(width - 22, Math.max(22, rect.left + rect.width/2 - left)) + 'px')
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

const seen = new Set()
const storageKey = id => 'surf:tour:guided:v1:' + id
export function hasTourProgress(id) {
  try { return seen.has(id) || localStorage.getItem(storageKey(id)) === 'done' }
  catch { return seen.has(id) }
}

export default function DashboardTour({ userId, account, running }) {
  const [claim] = portfolioApi.useClaimTourMutation()
  const pending = useRef(null)
  const [step, setStep] = useState(0)
  const dialog = useRef(null)
  const navigate = useNavigate()
  const ownsCards = Boolean(account.cards.length || account.liveCards?.length || account.livePurchases?.length)
  const steps = !account.cards.length && account.liveCards?.length ? issuedSteps : dashboardSteps
  const open = running || step === -1

  useEffect(() => {
    if (hasTourProgress(userId)) return
    let current = true
    // The server arbitrates between browsers. Share one claim across StrictMode effects.
    pending.current ??= claim()
    pending.current.then(({ data }) => {
      if (!current || typeof data?.show !== 'boolean') return
      seen.add(userId)
      try { localStorage.setItem(storageKey(userId), 'done') } catch { /* storage disabled */ }
      if (data.show && !running) setStep(-1)
    })
    return () => { current = false }
  }, [claim, userId, running])

  useLayoutEffect(() => {
    if (!open) return
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [open])

  useLayoutEffect(() => {
    if (!running) return
    const node = dialog.current
    if (step === 0) window.scrollTo({ top: 0, behavior: 'instant' })
    node.querySelector('footer button:last-child')?.focus({ preventScroll:true })
    return positionCoach(node, steps[step][0])
  }, [running, step, steps])

  function start() {
    navigate('/dashboard?tour=1')
  }

  function close() {
    setStep(0)
    if (running) navigate('/dashboard', { replace:true })
  }

  return <>
    {!open && <button className={styles.launch} type="button" onClick={start}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
        <circle cx="8" cy="8" r="6.7" fill="none" stroke="currentColor" strokeWidth="1.4"/>
        <path d="M6 4.8v6.4L11 8z" fill="currentColor"/>
      </svg>Tour
    </button>}
    {open && <dialog ref={dialog} className={styles.tour} data-welcome={!running} aria-labelledby="tour-title"
      aria-describedby={running ? 'tour-copy' : undefined} onCancel={event => { event.preventDefault(); close() }}>
      {!running ? <WelcomePanel returning={ownsCards} onClose={close} onSkip={close} onWatch={start} /> : <>
        <i aria-hidden="true"/>
        <section>
          <button type="button" aria-label="Close tour" className={styles.close} onClick={close}>×</button>
          <strong>Surf Card　/　0{step + 1} of 0{steps.length}</strong>
          <h2 id="tour-title" aria-live="polite">{steps[step][1]}</h2>
          <p id="tour-copy">{steps[step][2]}</p>
          <footer>
            <span className={styles.dots} aria-hidden="true">{steps.map(([key], index) =>
              <span key={key} data-current={step === index} />)}</span>
            {step > 0 && <button type="button" onClick={() => setStep(step - 1)}>Back</button>}
            <button type="button" onClick={() => step === steps.length - 1 ? close() : setStep(step + 1)}>
              {step === steps.length - 1 ? 'Done' : 'Next'}
            </button>
          </footer>
        </section>
      </>}
    </dialog>}
  </>
}
