import { Link } from 'react-router-dom'
import styles from '../pages/DashboardHomePage.module.css'

export default function FirstCardPanel() {
  return (
    <section className={styles.emptyState} aria-labelledby="first-card-title">
      <div className={styles.cardFan} aria-hidden="true">
        {['left','right','front'].map(side => <div key={side} className={styles.fanCard} data-side={side}>
          <span><img src="/images/surf-card-mark.png" alt="" /> Surf Card</span><b>{side === 'front' ? 'Virtual' : 'Business'}</b>
        </div>)}
      </div>
      <h2 id="first-card-title" className={styles.emptyState__title}>Get your first Surf Card</h2>
      <p className={styles.emptyState__text}>Choose a card for everyday payments.</p>
      <Link className={styles.chooseCard} to="/dashboard/cards">Choose your card</Link>
    </section>
  )
}
