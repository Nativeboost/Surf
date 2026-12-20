import styles from './WelcomePanel.module.css'

function PaymentPreview() {
  return (
    <div aria-hidden="true" className={styles.preview}>
      <div className={styles.phone}>
        <div className={styles.bar}>
          13:13
          <svg width="43" height="10" viewBox="0 0 43 10" fill="currentColor">
            <path d="M0 9V6h2v3zm3 0V4h2v5zm3 0V2h2v7zm3 0V0h2v9zm6-6a9 9 0 0 1 12 0l-1.5 1.5a7 7 0 0 0-9 0zm2.4 2.5a5 5 0 0 1 7.2 0l-1.4 1.4a3 3 0 0 0-4.4 0zM20 8a1.5 1.5 0 0 1 2 0l-1 1.2z"/>
            <rect x="30" y="1" width="11" height="7" rx="2"/>
            <rect x="42" y="3" width="1" height="3" rx=".5"/>
          </svg>
        </div>
        <div className={styles.apps}>
          {['spotify', 'netflix', 'amazon', 'appstore', 'tether'].map(name =>
            <img key={name} alt="" src={'/images/welcome/' + name + '.png'} />)}
        </div>
      </div>
      <div className={styles.notice}>
        <img src="/images/surf-card-mark.png" alt="" />
        <div><b>Surf Card</b><br/>Payment successful</div>
        <small>now</small>
      </div>
    </div>
  )
}

export default function WelcomePanel({ onClose, onWatch, onSkip, returning }) {
  return (
    <div className={styles.panel}>
      <button type="button" className={styles.close} aria-label="Close welcome" onClick={onClose}>
        <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M3 3l10 10M13 3L3 13"/>
        </svg>
      </button>
      <img className={styles.popper} src="/images/welcome/party-popper.png" alt="" />
      <h2 id="tour-title">Welcome to <span>Surf Card</span></h2>
      <p>{returning ? 'Explore your dashboard.' : 'Get started in five steps.'}</p>
      <PaymentPreview />
      <button type="button" className={styles.issue} onClick={onWatch}>
        Start tour
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M2 9h14m-6-6 6 6-6 6"/>
        </svg>
      </button>
      <button type="button" className={styles.explore} onClick={onSkip}>Skip tour</button>
    </div>
  )
}
