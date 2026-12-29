import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { useAuth } from '../auth/useAuth.js'
import Icon from '../components/Icon.jsx'
import styles from './DashboardSettingsPage.module.css'

function ResendCode({ until, busy, onResend }) {
  const remaining = () => Math.max(0, Math.ceil((until - Date.now()) / 1000))
  const [seconds, setSeconds] = useState(remaining)
  useEffect(() => {
    function tick() {
      const left = Math.max(0, Math.ceil((until - Date.now()) / 1000))
      setSeconds(left)
      if (!left) clearInterval(timer)
    }
    const timer = setInterval(tick, 1000)
    tick()
    return () => clearInterval(timer)
  }, [until])
  return <button className={styles.resend} type="button" disabled={busy || seconds > 0} onClick={onResend}>
    Resend code{seconds > 0 && ' in ' + seconds + 's'}
  </button>
}

export default function AccountSecurity() {
  const { user, authenticatedRequest, endSession } = useAuth()
  const [checked, setChecked] = useState(null)
  const enabled = typeof user.twoFactorEnabled === 'boolean' ? user.twoFactorEnabled : checked
  const [challenge, setChallenge] = useState(null)
  const [resendAt, setResendAt] = useState(0)
  const [setup, setSetup] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)

  useEffect(() => {
    if (!setup) return
    const timeout = setTimeout(() => {
      setSetup(null)
      setChallenge(null)
      setError('Setup expired. Start again with a new email code.')
    }, 600000)
    return () => clearTimeout(timeout)
  }, [setup])

  function cancel() {
    setSetup(null)
    setChallenge(null)
    setError('')
  }

  async function request(action, data = {}) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (action === 'status') {
        const profile = await authenticatedRequest('/api/users/me')
        if (profile?.id !== user.id || typeof profile.twoFactorEnabled !== 'boolean')
          throw new Error('We couldn’t confirm your 2FA status. Try again later.')
        setChecked(profile.twoFactorEnabled)
        return
      }
      const result = await authenticatedRequest('/api/auth/two-factor/' + action, {
        method: 'POST', body: action === 'request' ? {} : { ...data, challenge, version: setup?.version },
      })
      if (action === 'request') {
        if (!/^[a-f0-9]{48}$/.test(result?.challenge)) throw new Error('Could not request a security code.')
        setResendAt(Number.isFinite(result.retryAt) ? result.retryAt : Date.now() + 60000)
        setChallenge(result.challenge)
      } else if (action === 'setup') {
        if (!result?.uri || !result.version || !result.secret || !Array.isArray(result.backups) || result.backups.length !== 8)
          throw new Error('Setup is unavailable. Cancel and try again.')
        setSetup(result)
      } else {
        if (result?.enabled !== (action === 'enable')) throw new Error('We couldn’t confirm this change. Check your account again.')
        cancel()
        setDone(true)
      }
    } catch (err) {
      if (action === 'disable') cancel()
      setError(err.status === 429 ? 'Please wait before requesting another code.' :
        err.status === 422 && action === 'disable' ? 'Check both codes. Request a new email code in a minute.' :
        err.status === 422 && action === 'setup' ? 'Check your email code or request a new one.' : err.message)
    } finally {
      setBusy(false)
    }
  }

  function submit(event) {
    event.preventDefault()
    if (done) return endSession()
    if (enabled === null) return request('status')
    const action = !challenge ? 'request' : enabled ? 'disable' : setup ? 'enable' : 'setup'
    return request(action, Object.fromEntries(new FormData(event.currentTarget)))
  }

  const on = done ? !enabled : enabled
  const label = done ? 'Sign in again' : on === null ? 'Check status' :
    !challenge ? enabled ? 'Turn off 2FA' : 'Enable 2FA' :
      enabled ? 'Confirm deactivation' : setup ? 'Confirm and enable' : 'Verify email'
  return (
    <section id="security" aria-labelledby="security-title" className={styles.panel + ' ' + styles.security}
      data-expanded={!!challenge}>
      <div className={styles.heading}>
        <span className={styles.shield}><Icon name="shield" size={25} /></span>
        <h2 id="security-title">Two-factor authentication</h2>
        <span className={styles.status} data-on={on}>{on === null ? 'Unknown' : on ? 'On' : 'Off'}</span>
      </div>
      <form key={done ? 'done' : setup ? 'setup' : challenge || 'request'} onSubmit={submit} aria-busy={busy}>
        {done ? <p role="status">2FA is now {on ? 'on' : 'off'}. All sessions have ended. {on && 'Use a fresh authenticator code when you sign in.'}</p>
          : setup ? <>
            <h3>2. Connect your authenticator</h3>
            <p>Scan this QR code in your authenticator app or enter the setup key on this device.</p>
            <QRCodeSVG value={setup.uri} size={176} marginSize={4} title="Authenticator setup QR code" />
            <details><summary>Show setup key</summary><code>{setup.secret}</code></details>
            <h3>3. Save your recovery codes</h3>
            <p>Keep these in a safe place away from your phone. Each code works once and is only shown here.</p>
            <div className={styles.codes}>{setup.backups.map(value => <code key={value}>{value}</code>)}</div>
            <label className={styles.saved}><input type="checkbox" required /> I saved my recovery codes</label>
          </> : challenge ? <>
            <h3>{enabled ? 'Confirm your identity' : '1. Verify your email'}</h3>
            <p role="status">Enter the six-digit code sent to {user.email}. It expires in 10 minutes.</p>
            <label>Email code<input name="emailCode" required inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" /></label>
            <ResendCode until={resendAt} busy={busy} onResend={() => request('request')} />
          </> : <p>{on === null ? 'Check your current sign-in protection before making changes.' :
            enabled ? 'Sign-in requires an email code and an authenticator or recovery code.' :
              'Add an authenticator app to protect your account. We’ll verify your email first.'}</p>}
        {(setup || (enabled && challenge)) && <label>
          {enabled ? 'Authenticator or recovery code' : 'Authenticator code'}
          <input name="code" required inputMode={enabled ? 'text' : 'numeric'} autoComplete="one-time-code"
            maxLength={enabled ? 16 : 6} pattern={enabled ? '[0-9]{6}|[a-fA-F0-9]{16}' : '[0-9]{6}'} />
        </label>}
        {challenge && <p>Changing 2FA signs you out on all devices.</p>}
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button disabled={busy}>{busy ? 'Please wait…' : label}</button>
          {challenge && <button type="button" disabled={busy} onClick={cancel}>Cancel</button>}
        </div>
      </form>
    </section>
  )
}
