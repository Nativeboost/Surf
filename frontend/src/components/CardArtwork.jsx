import styles from './CardArtwork.module.css'

const labels = { virtual: 'Virtual', wallet: 'Business', physical: 'Physical' }

// The card name is already announced by the adjacent plan or account label.
export default function CardArtwork({ variant, className = '' }) {
  return (
    <span className={styles.face + ' ' + className} data-artwork={variant} aria-hidden="true">
      <span className={styles.brand}>
        <img src="/images/surf-card-mark.png" width="24" height="24" alt="" />
        <span><b>Surf</b> Card</span>
      </span>
      <span className={styles.type}>{labels[variant]}</span>
    </span>
  )
}
