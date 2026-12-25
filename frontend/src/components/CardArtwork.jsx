import styles from './CardArtwork.module.css'

const labels = { virtual: 'Flex+', wallet: 'Business', physical: 'Physical' }

// The adjacent plan or account label already announces the card.
export default function CardArtwork({ variant, className = '', last4, network, preview = false, showBalance = false, fanPosition }) {
  const digits = preview ? '2026' : /^[0-9]{4}$/.test(last4) ? last4 : '••••'
  const mastercard = preview || String(network).toLowerCase() === 'mastercard'
  const showCardSymbols = preview || variant !== 'virtual'
  return (
    <span className={styles.face + ' ' + className} data-artwork={variant} data-fan={fanPosition} aria-hidden="true">
      <span className={styles.brand}>
        <img src="/images/surf-card-mark.png" width="24" height="24" alt="" />
        <span><b>Surf</b> Card</span>
      </span>
      {showCardSymbols && !showBalance && (
        <svg className={styles.chip} viewBox="0 0 48 36" fill="none" focusable="false">
          <path d="M0 11h15l4-4V0m10 0v7l4 4h15M0 24h15l4 4v8m10 0v-8l4-4h15M15 11v13m18-13v13M0 17.5h15m18 0h15" />
        </svg>
      )}
      {showCardSymbols && (
        <svg className={styles.contactless} viewBox="0 0 24 28" fill="none" stroke="currentColor"
          strokeWidth="2.3" strokeLinecap="round" focusable="false">
          <path d="M3 10q2.5 4 0 8M8 7.5q4 6.5 0 13M13 5q5.5 9 0 18M18 2.5q7 11.5 0 23" />
        </svg>
      )}
      {fanPosition !== 'right' && <span className={styles.number}>•••• •••• •••• {digits}</span>}
      {mastercard && (
        <svg className={styles.mastercard} data-network="mastercard" viewBox="0 0 48 30" focusable="false">
          <circle cx="15" cy="15" r="15" fill="#eb001b" />
          <circle cx="33" cy="15" r="15" fill="#f79e1b" />
          <path d="M24 3a15 15 0 0 1 0 24a15 15 0 0 1 0-24Z" fill="#ff5f00" />
        </svg>
      )}
      <span className={styles.type}>{labels[variant]}</span>
    </span>
  )
}
