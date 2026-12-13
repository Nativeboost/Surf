import { useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth.js'
import styles from './AuthPages.module.css'

function Brand() {
  return (
    <Link to="/" className={styles.brand} aria-label="Surf Card home">
      <img src="/images/surf-card-mark.png" alt="" width="36" height="36" />
      <span>Surf Card</span>
    </Link>
  )
}

function AuthFrame({ title, description, topText, topLink, topHref, children }) {
  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <Brand />
        <div className={styles.topbar__right}>
          <span>{topText}</span>
          <Link to={topHref}>{topLink}</Link>
        </div>
      </header>
      <main className={styles.main}>
        <section className={styles.card} aria-labelledby="auth-title">
          <p className={styles.eyebrow}>SURF CARD ACCOUNT</p>
          <h1 className={styles.title} id="auth-title">{title}</h1>
          {description ? <p className={styles.description}>{description}</p> : null}
          {children}
        </section>
        <p className={styles.securityNote}>Secure access to your Surf Card dashboard.</p>
      </main>
    </div>
  )
}

function Message({ children, tone = 'error' }) {
  if (!children) return null
  return (
    <div className={`${styles.message} ${tone === 'success' ? styles['message--success'] : ''}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </div>
  )
}

function PasswordField({ label = 'Password', value, onChange, autoComplete = 'current-password', minLength = 8 }) {
  const [shown, setShown] = useState(false)
  return (
    <label className={styles.field}>
      <span className={styles.field__label}>{label}</span>
      <span className={styles.passwordWrap}>
        <input
          className={styles.input}
          type={shown ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          minLength={minLength}
          required
        />
        <button
          className={styles.passwordToggle}
          type="button"
          onClick={() => setShown((current) => !current)}
          aria-label={shown ? 'Hide password' : 'Show password'}
        >
          {shown ? 'Hide' : 'Show'}
        </button>
      </span>
    </label>
  )
}

function AuthLoading() {
  return (
    <main className={styles.checking} aria-live="polite">
      <span className={styles.checking__spinner} aria-hidden="true" />
      <span>Checking your session…</span>
    </main>
  )
}

export function LoginPage() {
  const { login, user, ready } = useAuth()
  const location = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const nextPath = location.state?.from?.pathname || '/dashboard'

  if (!ready) return <AuthLoading />
  if (user) return <Navigate to="/dashboard" replace />

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await login(email, password)
      navigate(nextPath, { replace: true })
    } catch (submitError) {
      setError(submitError.message || 'We could not sign you in. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      title="Welcome back"
      description="Log in to your Surf Card account."
      topText="New to Surf Card?"
      topLink="Create account"
      topHref="/register"
    >
      {searchParams.get('reset') === 'success' ? <Message tone="success">Your password has been updated. You can now sign in.</Message> : null}
      <form className={styles.form} onSubmit={handleSubmit}>
        <label className={styles.field}>
          <span className={styles.field__label}>Email</span>
          <input
            className={styles.input}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            autoFocus
            required
          />
        </label>
        <PasswordField value={password} onChange={(event) => setPassword(event.target.value)} />
        <div className={styles.formMeta}>
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
        <Message>{error}</Message>
        <button className={styles.submit} type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Log in'}
        </button>
      </form>
      <p className={styles.bottomNote}>New here? <Link to="/register">Create an account</Link></p>
    </AuthFrame>
  )
}

export function RegisterPage() {
  const { register, user, ready } = useAuth()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmationSent, setConfirmationSent] = useState(false)

  if (!ready) return <AuthLoading />
  if (user) return <Navigate to="/dashboard" replace />

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }
    if (password.length < 8) {
      setError('Use a password with at least 8 characters.')
      return
    }

    setBusy(true)
    try {
      const result = await register(email, password)
      if (result.requiresEmailConfirmation) {
        setConfirmationSent(true)
      } else {
        navigate('/dashboard', { replace: true })
      }
    } catch (submitError) {
      setError(submitError.message || 'We could not create your account. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (confirmationSent) {
    return (
      <AuthFrame
        title="Check your inbox"
        description={`We sent a confirmation link to ${email.trim()}. Follow it to verify your email and finish creating your account.`}
        topText="Already confirmed?"
        topLink="Log in"
        topHref="/login"
      >
        <div className={styles.confirmationIcon} aria-hidden="true">✓</div>
        <p className={styles.resendNote}>If the email does not arrive soon, check your spam folder.</p>
        <Link className={styles.submitLink} to="/login">Go to log in</Link>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      title="Create your account"
      description="Use your work email to get started with Surf Card."
      topText="Already have an account?"
      topLink="Log in"
      topHref="/login"
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <label className={styles.field}>
          <span className={styles.field__label}>Email</span>
          <input
            className={styles.input}
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            autoFocus
            required
          />
        </label>
        <PasswordField label="Create password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
        <PasswordField label="Confirm password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
        <p className={styles.passwordHint}>Use at least 8 characters. A longer unique password is recommended.</p>
        <Message>{error}</Message>
        <button className={styles.submit} type="submit" disabled={busy}>
          {busy ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p className={styles.bottomNote}>Already have an account? <Link to="/login">Log in</Link></p>
    </AuthFrame>
  )
}

export function ForgotPasswordPage() {
  const { forgotPassword, ready, user } = useAuth()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sent, setSent] = useState(false)

  if (!ready) return <AuthLoading />
  if (user) return <Navigate to="/dashboard" replace />

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await forgotPassword(email)
      setSent(true)
    } catch (submitError) {
      setError(submitError.message || 'We could not send the reset email. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      title={sent ? 'Check your inbox' : 'Reset your password'}
      description={sent
        ? 'If an account exists for that email, we have sent a password reset link.'
        : 'Enter the email address you used to create your Surf Card account.'}
      topText="Remembered it?"
      topLink="Log in"
      topHref="/login"
    >
      {sent ? (
        <Link className={styles.submitLink} to="/login">Back to log in</Link>
      ) : (
        <form className={styles.form} onSubmit={handleSubmit}>
          <label className={styles.field}>
            <span className={styles.field__label}>Email</span>
            <input
              className={styles.input}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              autoFocus
              required
            />
          </label>
          <Message>{error}</Message>
          <button className={styles.submit} type="submit" disabled={busy}>
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
    </AuthFrame>
  )
}

export function ResetPasswordPage() {
  const { resetPassword, ready, user } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const code = searchParams.get('code') || ''
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!ready) return <AuthLoading />
  if (user) return <Navigate to="/dashboard" replace />

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (!code) {
      setError('This password reset link is missing its code. Request a new link.')
      return
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }
    if (password.length < 8) {
      setError('Use a password with at least 8 characters.')
      return
    }

    setBusy(true)
    try {
      const result = await resetPassword(code, password)
      navigate(result?.jwt && result?.user ? '/dashboard' : '/login?reset=success', { replace: true })
    } catch (submitError) {
      setError(submitError.message || 'This reset link may have expired. Request a new one.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <AuthFrame
      title="Choose a new password"
      description="Set a new password for your Surf Card account."
      topText="Remembered your password?"
      topLink="Log in"
      topHref="/login"
    >
      <form className={styles.form} onSubmit={handleSubmit}>
        <PasswordField label="New password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" />
        <PasswordField label="Confirm new password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} autoComplete="new-password" />
        <Message>{error}</Message>
        <button className={styles.submit} type="submit" disabled={busy || !code}>
          {busy ? 'Updating…' : 'Update password'}
        </button>
        {!code ? <p className={styles.bottomNote}>Need a new link? <Link to="/forgot-password">Request password reset</Link></p> : null}
      </form>
    </AuthFrame>
  )
}

export function EmailConfirmedPage() {
  return (
    <AuthFrame
      title="Email confirmed"
      description="Your email address has been verified. You can now sign in to your Surf Card account."
      topText="Ready to continue?"
      topLink="Log in"
      topHref="/login"
    >
      <div className={styles.confirmationIcon} aria-hidden="true">✓</div>
      <Link className={styles.submitLink} to="/login">Go to log in</Link>
    </AuthFrame>
  )
}
