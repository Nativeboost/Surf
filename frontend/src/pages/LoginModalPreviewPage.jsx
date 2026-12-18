import { useState, useEffect, useRef } from 'react'
import { flushSync } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth/useAuth.js'
import { HeroVisual } from '../components/HomeSections.jsx'
import HomePage from './HomePage.jsx'
import styles from './LoginModalPreviewPage.module.css'

export default function LoginModalPreviewPage({ step = 'email', intent }) {
  const navigate = useNavigate()
  const { requestEmailCode, confirmEmailCode } = useAuth()
  const location = useLocation()
  const active = Boolean(intent)
  const signup = intent === 'register'
  const storageKey = signup ? 'surf.email-code.signup.v1' : 'surf.email-code.pending.v1'
  const design = import.meta.env.VITE_DESIGN_PREVIEW === true
  const [pending, setPending] = useState(() => {
    if (!active || design) return null
    try {
      const saved = JSON.parse(sessionStorage.getItem(storageKey))
      if (saved?.expires > Date.now() && /^[a-f0-9]{48}$/.test(saved.challenge) && typeof saved.email === 'string') return saved
    } catch { /* Storage is optional for sign-in. */ }
    return null
  })
  const [email, setEmail] = useState(pending?.email || '')
  const [code, setCode] = useState('')
  const [backup, setBackup] = useState(false)
  const second = Boolean(pending?.second)
  const validCode = second && backup ? /^[0-9a-f]{16}$/i.test(code) : /^\d{6}$/.test(code)
  const codeInput = useRef(null)
  const [error, setError] = useState('')
  const overlay = useRef(null)
  useEffect(() => {
    const viewport = window.visualViewport
    if (!viewport) return
    const sync = () => {
      overlay.current?.style.setProperty('--visible-width', viewport.width + 'px')
      overlay.current?.style.setProperty('--visible-left', viewport.offsetLeft + 'px')
      overlay.current?.style.setProperty('--visible-height', viewport.height + 'px')
      overlay.current?.style.setProperty('--visible-top', viewport.offsetTop + 'px')
    }
    sync()
    viewport.addEventListener('resize',sync)
    viewport.addEventListener('scroll',sync)
    return () => { viewport.removeEventListener('resize',sync); viewport.removeEventListener('scroll',sync) }
  }, [])
  const submitting = useRef(false)
  const [action, setAction] = useState(null)
  const busy = action !== null
  const sending = action === 'send'
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!pending) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [pending])
  const expired = pending && Number(pending.expires) <= now
  const cooldown = Math.max(0, Math.ceil(((pending?.retryAt || 0) - now) / 1000))
  function remember(value) {
    setPending(value)
    if (design) return
    try {
      if (value && !value.second) sessionStorage.setItem(storageKey, JSON.stringify(value))
      else sessionStorage.removeItem(storageKey)
    } catch { /* The in-memory challenge still works. */ }
  }
  async function sendCode(address) {
    // iOS needs the editable field focused in the original tap, before any network wait.
    // Keep this same input mounted on success, including a code AutoFill entered early.
    flushSync(() => {
      setAction('send')
      setCode('')
    })
    codeInput.current?.focus({ preventScroll: true })
    const result = await requestEmailCode(address)
    if (!result?.challenge) throw new Error('Could not request an email code. Please try again.')
    setNow(Date.now())
    remember({ email: address, challenge: result.challenge, expires: result.expiresAt || Date.now() + 600000,
      retryAt: result.retryAt || 0, ...(design ? { previewCode: result.previewCode } : {}) })
  }
  const codeStep = sending || Boolean(pending) || step === 'code'
  const title = second ? 'Two-factor authentication' : codeStep ? 'Enter the code' : signup ? 'Create your Surf Card account' : 'Log in to Surf Card'

  async function pasteCode() {
    const field = codeInput.current
    if (!field || !pending || busy || expired) return
    field.focus({ preventScroll: true })
    try {
      const value = await navigator.clipboard.readText()
      if (field !== codeInput.current || submitting.current || pending.expires <= Date.now()) return
      const digits = value.trim().replace(/[\s-]/g, '')
      if (!/^[0-9]{6}$/.test(digits)) {
        setError('Copy just the six digits from your email.')
        return
      }
      setCode(digits)
      setError('')
    } catch {
      setError('Touch and hold the code field, then choose Paste.')
    }
  }

  function changeCode(event) {
    // A keyboard suggestion may insert all six digits after a partial entry.
    const inserted = event.nativeEvent.data?.replace(/[\s-]/g, '')
    const digits = /^[0-9]{6}$/.test(inserted ?? '')
      ? inserted
      : event.target.value.replace(/[\s-]/g, '')
    if (/^[0-9]{0,6}$/.test(digits)) {
      setCode(digits)
      setError('')
    } else if (event.nativeEvent.inputType !== 'insertText' || event.nativeEvent.data?.length !== 1) {
      setCode('')
      setError('Enter the six digits from your email.')
    }
  }

  async function submit(event, resend = false) {
    event.preventDefault()
    if (!active || submitting.current || (resend && cooldown > 0)) return
    if (codeStep && !resend && (!pending || pending.expires <= Date.now() || !validCode)) return
    submitting.current = true
    setError('')
    try {
      if (codeStep && !resend) {
        setAction('verify')
        const result = await confirmEmailCode(pending.email, pending.challenge, code, second)
        if (result?.secondFactor) {
          setCode('')
          setBackup(false)
          remember({email:pending.email,challenge:result.challenge,expires:result.expiresAt,second:true})
          return
        }
        remember(null)
      } else await sendCode(pending?.email ?? email.trim().toLowerCase())
    } catch (err) {
      setError(err.message)
      if (err.payload?.code === 'request_new_code' && pending) {
        remember(second ? null : { ...pending, expires: Date.now(), retryAt: 0 })
      }
      if (second) setCode('')
    } finally {
      submitting.current = false
      setAction(null)
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.background} aria-hidden="true" inert><HomePage /></div>
      <div ref={overlay} className={styles.overlay}>
        <section className={styles.modal} role="dialog" aria-modal="true" aria-labelledby="modal-auth-title"
          onKeyDown={event => {
            if (event.key === 'Escape') navigate('/')
          }}>
          <div className={styles.formSide}>
            <Link className={styles.brand} to="/" aria-label="Surf Card home">
              <img src="/images/surf-card-mark.png" alt="" width="30" height="30" /><span><strong>Surf</strong> Card</span>
            </Link>
            <form key={second ? 'factor' : codeStep ? 'code' : 'email'} onSubmit={event => submit(event)}
              className={[styles.formContent, codeStep && styles.formContentCode].filter(Boolean).join(' ')}>
              <h1 className={styles.title} id="modal-auth-title">{title}</h1>
              <p className={styles.description} aria-live="polite">{sending
                ? <>Sending a 6-digit code to <strong>{pending?.email ?? email.trim()}</strong>…</>
                : second ? (backup ? 'Enter one of your unused recovery codes.' : 'Enter the six digits from your authenticator app.')
                : pending ? <>Enter the 6-digit code sent to <strong>{pending.email}</strong>.</>
                : codeStep ? 'Enter the 6-digit code from your email.' : 'We’ll send a one-time code to your email.'}</p>
              {second ? <>
                <label className={styles.label} htmlFor="second-code">{backup ? 'Recovery code' : 'Authenticator code'}</label>
                <input className={styles.input} id="second-code" autoFocus autoComplete="one-time-code" required
                  inputMode={backup ? 'text' : 'numeric'} value={code} readOnly={busy}
                  onChange={event => {setCode(event.target.value.replace(/[\s-]/g, '')); setError('')}} />
              </> : codeStep ? <>
                <div className={styles.codeLabel}>
                  <label className={styles.label} htmlFor="modal-code">Verification code</label>
                  {active && pending && !expired && <button type="button" className={styles.pasteCode}
                    disabled={busy} onClick={pasteCode}>Paste code</button>}
                </div>
                <div className={styles.codeFields}>
                  {Array.from({ length: 6 }, (_, index) =>
                    <span key={index} aria-hidden="true" data-current={index === Math.min(code.length, 5)} className={styles.codeInput}>{code[index] || '–'}</span>)}
                  <input ref={codeInput} id="modal-code" name="verification-code" type="text"
                    className={styles.codeEntry} autoFocus={active && !sending} readOnly={!active}
                    inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}"
                    autoCapitalize="none" spellCheck={false} enterKeyHint="done" required
                    onPaste={event => {
                      const digits = event.clipboardData.getData('text').replace(/[\s-]/g, '')
                      if (!/^[0-9]{6}$/.test(digits)) return
                      event.preventDefault()
                      setCode(digits)
                      setError('')
                    }}
                    value={code} onChange={changeCode} />
                </div>
              </> : <>
                <label className={styles.label} htmlFor="modal-email">Email</label>
                <input id="modal-email" className={styles.input} autoFocus={active} type="email" autoComplete="email"
                  required placeholder="you@example.com" value={email} readOnly={!active || busy}
                  onChange={event => setEmail(event.target.value)} />
              </>}
              {expired && !sending && !error && <p role="status" className={styles.description}>This code has expired. Request a new code.</p>}
              {error && <p role="alert" className={styles.description}>{error}</p>}
              <button type="submit" className={styles.primaryButton} aria-busy={busy} disabled={!active || busy || (codeStep && (!validCode || expired))}>
                {codeStep ? (signup ? 'Create account' : 'Log in') : 'Continue'}
              </button>
              {second && !expired && <button type="button" className={styles.changeEmail} disabled={busy}
                onClick={() => {setBackup(!backup); setCode(''); setError('')}}>
                {backup ? 'Use authenticator app' : 'Use a recovery code'}
              </button>}
              {active && codeStep && !second && <button className={styles.changeEmail} type="button" disabled={busy || cooldown > 0}
                onClick={event => submit(event, true)}>{cooldown ? `Resend in ${cooldown}s` : 'Resend code'}</button>}
              {codeStep ? (active
                ? <button className={styles.changeEmail} type="button" disabled={busy}
                    onClick={() => {remember(null); setCode(''); setError('')}}>{second ? 'Start over' : 'Change email'}</button>
                : <Link className={styles.changeEmail} to="/login-modal-preview">Change email</Link>)
                : <>
                  <button className={styles.googleButton} type="button" disabled>
                    <svg className={styles.googleMark} width="19" height="19" viewBox="0 0 24 24" aria-hidden="true">
                      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.74 3.27-8.09Z"/>
                      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.99.66-2.25 1.05-3.71 1.05-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23Z"/>
                      <path fill="#FBBC05" d="M5.84 14.1a6.65 6.65 0 0 1 0-4.2V7.06H2.15a11 11 0 0 0 0 9.88Z"/>
                      <path fill="#EA4335" d="M12 5.37c1.62 0 3.06.56 4.2 1.64l3.15-3.15A10.58 10.58 0 0 0 12 1a11 11 0 0 0-9.85 6.06L5.84 9.9C6.71 7.3 9.14 5.37 12 5.37Z"/>
                    </svg>Google
                  </button>
                  <p className={styles.terms}>By continuing, you agree to our <Link to="/terms-and-conditions">Terms of Service</Link> and{' '}
                    <Link to="/privacy-policy">Privacy Policy</Link>.</p>
                </>}
              {active && !codeStep && !design && <p className={styles.terms}>
                <Link to={{pathname: signup ? '/login' : '/register', search: new URLSearchParams(location.search).get('next') === 'cards' ? '?next=cards' : ''}} state={location.state}>
                  {signup ? 'Already have an account? Log in' : 'New here? Sign up'}
                </Link>
              </p>}
              {active && import.meta.env.VITE_DESIGN_PREVIEW === true && (
                <small className={styles.previewNote}>{pending ? 'Preview code: ' + pending.previewCode : 'Design preview · No email will be sent.'}</small>
              )}
            </form>
          </div>
          <div className={styles.visual} aria-hidden="true"><HeroVisual embedded /></div>
          <Link className={styles.closeMark} to="/" aria-label="Close dialog">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none">
              <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </Link>
        </section>
      </div>
    </div>
  )
}
