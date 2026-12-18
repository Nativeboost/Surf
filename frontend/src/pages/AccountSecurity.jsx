import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { useAuth } from '../auth/useAuth.js'
import Icon from '../components/Icon.jsx'
import styles from './DashboardSettingsPage.module.css'

export default function AccountSecurity() {
  const { user, authenticatedRequest, endSession } = useAuth()
  const enabled = user.twoFactorEnabled
  const [challenge, setChallenge] = useState(null)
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

  async function submit(event) {
    event.preventDefault()
    if (busy) return
    if (done) return endSession()
    const data = Object.fromEntries(new FormData(event.currentTarget))
    const action = !challenge ? 'request' : enabled ? 'disable' : setup ? 'enable' : 'setup'
    setBusy(true)
    setError('')
    try {
      const result = await authenticatedRequest('/api/auth/two-factor/' + action, {
        method: 'POST', body: { ...data, challenge, version: setup?.version },
      })
      if (action === 'request') setChallenge(result.challenge)
      else if (action === 'setup') setSetup(result)
      else {
        cancel()
        setDone(true)
      }
    } catch (err) {
      if (action === 'disable') cancel()
      setError(err.status === 429 ? 'Please wait before requesting another code.' :
        err.status === 422 && action === 'disable' ? 'Check both codes. Request a new email code in a minute.' : err.message)
    } finally {
      setBusy(false)
    }
  }

  const on = done ? !enabled : enabled
  return (
    <section id="security" aria-labelledby="security-title" className={styles.security}>
      <div className={styles.heading}>
        <Icon name="shield" size={22} />
        <h2 id="security-title">Two-factor authentication</h2>
        <span data-on={on}>{on ? 'On' : 'Off'}</span>
      </div>
      <form key={done ? 'done' : setup ? 'setup' : challenge || 'request'} onSubmit={submit}>
        {done ? <p role="status">2FA is now {on ? 'on' : 'off'}. All sessions have ended. {on && 'Use a fresh authenticator code when you sign in.'}</p>
          : setup ? <>
            <p>Scan this QR code with Google Authenticator, Microsoft Authenticator or another authenticator app.</p>
            <QRCodeSVG value={setup.uri} size={176} marginSize={4} title="Authenticator setup QR code" />
            <details><summary>Enter a setup key instead</summary><code>{setup.secret}</code></details>
            <h3>Save your recovery codes</h3>
            <p>Store these somewhere safe, away from your phone. Each works once. You won’t see them again.</p>
            <div className={styles.codes}>{setup.backups.map(value => <code key={value}>{value}</code>)}</div>
            <label className={styles.saved}><input type="checkbox" required /> I saved my recovery codes</label>
          </> : challenge ? <>
            <p>Enter the security code sent to {user.email}.</p>
            <label>Email code<input name="emailCode" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" /></label>
          </> : <p>{enabled ? 'Sign-in requires an email code and an authenticator or recovery code.' :
            'Protect your account with an authenticator app. We’ll verify your email first.'}</p>}
        {(setup || (enabled && challenge)) && <label>
          {enabled ? 'Authenticator or recovery code' : 'Authenticator code'}
          <input name="code" required inputMode={enabled ? 'text' : 'numeric'} autoComplete="one-time-code"
            pattern={enabled ? '[0-9]{6}|[a-fA-F0-9]{16}' : '[0-9]{6}'} />
        </label>}
        {challenge && <p>Changing 2FA signs you out on all devices.</p>}
        {error && <p role="alert">{error}</p>}
        <div className={styles.actions}>
          <button disabled={busy}>{busy ? 'Please wait…' : done ? 'Sign in again' : !challenge
            ? enabled ? 'Turn off 2FA' : 'Enable 2FA'
            : enabled ? 'Confirm deactivation' : setup ? 'Confirm and enable' : 'Verify email'}</button>
          {challenge && <button type="button" disabled={busy} onClick={cancel}>Cancel</button>}
        </div>
      </form>
    </section>
  )
}
