import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import AccountSecurity from './AccountSecurity.jsx'
import { useAuth } from '../auth/useAuth.js'
import DashboardLayout from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import { useBalancePrivacy, useCardOffer } from './useCardOffer.js'
import styles from './DashboardSettingsPage.module.css'

function AccountDetail({ label, value }) {
  const [message, setMessage] = useState('')
  useEffect(() => {
    if (!message) return
    const reset = setTimeout(() => setMessage(''), 2400)
    return () => clearTimeout(reset)
  }, [message])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setMessage('Copied')
    } catch {
      setMessage('Select the text to copy it.')
    }
  }

  return (
    <div className={styles.detail}>
      <div>
        <small>{label} <span role="status">{message}</span></small>
        <strong>{value}</strong>
      </div>
      <button type="button" onClick={copy} aria-label={label === 'Email' ? 'Copy email' : 'Copy account ID'} title={'Copy ' + label}>
        {message === 'Copied' ? <Icon name="check" size={18} /> :
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="8" y="8" width="12" height="13" rx="2.5" />
            <path d="M15.5 5V4.5A1.5 1.5 0 0 0 14 3H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h.5" />
          </svg>}
      </button>
    </div>
  )
}

function Preference({ icon, title, description, checked, onChange, label = title }) {
  return (
    <label className={styles.row}>
      <span className={styles.symbol}><Icon name={icon} size={20} /></span>
      <span className={styles.rowText}><strong>{title}</strong><small>{description}</small></span>
      <input className={styles.toggle} type="checkbox" aria-label={label} checked={checked}
        onChange={event => onChange(event.target.checked)} />
    </label>
  )
}

function Preferences({ userId }) {
  const [showOffer, setShowOffer] = useCardOffer(userId)
  const [hideBalances, setHideBalances] = useBalancePrivacy(userId)
  return (
    <section className={styles.panel} aria-labelledby="dashboard-preferences">
      <h2 id="dashboard-preferences">Dashboard preferences</h2>
      <Preference icon="eye" title="Hide balances by default" description="Use the eye icon to reveal balances."
        checked={hideBalances} onChange={setHideBalances} />
      <Preference icon="card" title="New card offer" description="Show available offers on mobile Home."
        label="Show the new card offer on mobile Home" checked={showOffer} onChange={setShowOffer} />
      <p className={styles.local}>These preferences apply only in this browser.</p>
    </section>
  )
}

export default function DashboardSettingsPage() {
  const { user } = useAuth()
  return (
    <DashboardLayout>
      <h1 className={styles.title}>Settings</h1>
      <div className={styles.grid} key={user.id}>
        <AccountSecurity />
        <section className={styles.panel} aria-labelledby="account-details">
          <h2 id="account-details">Account details</h2>
          <div className={styles.details}>
            <AccountDetail label="Email" value={user.email} />
            <AccountDetail label="Account ID" value={'surf-account-' + user.id} />
          </div>
        </section>
        <Preferences userId={user.id} />
        <section className={styles.panel} aria-labelledby="help-links">
          <h2 id="help-links">Help &amp; support</h2>
          <Link className={styles.row} to="/dashboard?tour=1">
            <span className={styles.symbol}><Icon name="repeat" size={20} /></span>
            <span className={styles.rowText}><strong>Replay tour</strong></span>
            <Icon name="arrow" size={18} />
          </Link>
          <Link className={styles.row} to="/dashboard/support">
            <span className={styles.symbol}><Icon name="support" size={20} /></span>
            <span className={styles.rowText}><strong>Contact support</strong></span>
            <Icon name="arrow" size={18} />
          </Link>
        </section>
      </div>
    </DashboardLayout>
  )
}
