import { Link } from 'react-router-dom'
import styles from '../pages/DashboardHomePage.module.css'

export default function FirstCardPanel() {
  return (
    <section className={styles.emptyState} aria-labelledby="first-card-title">
      <picture>
        <source media="(max-width: 767px)" srcSet="/images/card-lineup-mobile.webp" />
        <img className={styles.emptyState__cards} src="/images/card-lineup.webp" alt="" width="490" height="207" />
      </picture>
      <h2 id="first-card-title" className={styles.emptyState__title}>Your cards will appear here</h2>
      <p className={styles.emptyState__text}>Get your first card for online or everyday payments.</p>
      <Link className={styles.chooseCard} to="/dashboard/cards">Choose your card</Link>
    </section>
  )
}
