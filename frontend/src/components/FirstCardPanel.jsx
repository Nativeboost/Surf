import { Link } from 'react-router-dom'
import CardArtwork from './CardArtwork.jsx'
import styles from '../pages/DashboardHomePage.module.css'

export default function FirstCardPanel() {
  return (
    <section className={styles.emptyState} aria-labelledby="first-card-title">
      <div className={styles.cardFan} aria-hidden="true">
        <CardArtwork variant="physical" preview fanPosition="left" />
        <CardArtwork variant="wallet" preview fanPosition="right" />
        <CardArtwork variant="virtual" preview fanPosition="front" />
      </div>
      <h2 id="first-card-title" className={styles.emptyState__title}>Get your first card</h2>
      <p className={styles.emptyState__text}>Get a card to start paying with Surf Card.</p>
      <Link className={styles.chooseCard} to="/dashboard/cards">Choose your card</Link>
    </section>
  )
}
