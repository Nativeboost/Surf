import { Link } from 'react-router-dom'
import HomePage from './HomePage.jsx'
import styles from './LoginModalPreviewPage.module.css'

function Brand() {
  return (
    <Link className={styles.brand} to="/" aria-label="Surf Card home">
      <img src="/images/surf-card-mark.png" alt="" width="30" height="30" />
      <span>Surf Card</span>
    </Link>
  )
}

function CloseMark() {
  return (
    <span className={styles.closeMark} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none">
        <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </span>
  )
}

function EmailStep() {
  return (
    <div className={styles.formContent}>
      <h1 className={styles.title} id="preview-email-title">Log in to Surf Card</h1>
      <p className={styles.description}>We’ll send a one-time code to your email.</p>
      <label className={styles.label} htmlFor="preview-email">Email</label>
      <input
        className={styles.input}
        id="preview-email"
        type="email"
        value=""
        placeholder="you@example.com"
        readOnly
        aria-readonly="true"
      />
      <button className={styles.primaryButton} type="button" disabled>Continue</button>
      <button className={styles.googleButton} type="button" disabled>
        <span className={styles.googleMark} aria-hidden="true">G</span>
        <span>Google</span>
      </button>
      <p className={styles.terms}>
        By continuing, you agree to our <Link to="/terms-and-conditions">Terms of Service</Link> and{' '}
        <Link to="/privacy-policy">Privacy Policy</Link>.
      </p>
    </div>
  )
}

function CodeStep() {
  return (
    <div className={`${styles.formContent} ${styles.formContentCode}`}>
      <h1 className={styles.title} id="preview-code-title">Enter the code</h1>
      <p className={styles.description}>Enter the 6-digit code from your email.</p>
      <span className={styles.label}>Verification code</span>
      <div className={styles.codeFields} role="group" aria-label="Six digit verification code preview">
        {Array.from({ length: 6 }, (_, index) => (
          <input
            className={styles.codeInput}
            key={index}
            aria-label={`Digit ${index + 1}`}
            value=""
            placeholder="–"
            readOnly
            aria-readonly="true"
          />
        ))}
      </div>
      <button className={styles.primaryButton} type="button" disabled>Log in</button>
      <Link className={styles.changeEmail} to="/login-modal-preview">Change email</Link>
    </div>
  )
}

export default function LoginModalPreviewPage({ step = 'email' }) {
  const codeStep = step === 'code'

  return (
    <div className={styles.page}>
      <div className={styles.background} aria-hidden="true" inert>
        <HomePage />
      </div>
      <div className={styles.overlay}>
        <section
          className={styles.modal}
          role="dialog"
          aria-modal="true"
          aria-labelledby={codeStep ? 'preview-code-title' : 'preview-email-title'}
        >
          <div className={styles.formSide}>
            <Brand />
            {codeStep ? <CodeStep /> : <EmailStep />}
          </div>
          <div className={styles.visual} aria-hidden="true">
            <img src="/images/login-modal-illustration.jpeg" alt="" />
          </div>
          <CloseMark />
        </section>
      </div>
    </div>
  )
}
