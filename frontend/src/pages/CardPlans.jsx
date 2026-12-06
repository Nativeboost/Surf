import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { highlightPlan } from '../components/planHighlight.js'
import styles from './DashboardCardsPage.module.css'

const cardOptions = [
  {
    id: 'virtual',
    title: 'Virtual Card',
    subtitle: 'For online payments',
    price: '$49.00',
    priceNote: 'one-time',
    variant: 'light',
    features: [
      'No monthly fees',
      'Accept local payments',
      'Lifetime validity',
      'Works online worldwide',
      'Instant global activation',
      'Unlimited products',
      'One-time issuance fee',
    ],
  },
  {
    id: 'wallet',
    title: 'Apple & Google Pay',
    subtitle: 'For in-store and mobile payments',
    badge: 'Most popular',
    price: '$59.00',
    priceNote: 'one-time',
    variant: 'purple',
    features: [
      'No monthly fees',
      'Accept local payments',
      'Apple Pay & Google Pay',
      'Tap-to-Pay in stores',
      'Lifetime validity',
      'Unlimited products',
      'One-time issuance fee',
    ],
  },
  {
    id: 'physical',
    title: 'Physical Crypto Card',
    subtitle: 'Premium metal card for everyday spend',
    price: '$450.00',
    priceNote: 'Coming soon',
    variant: 'dark',
    features: [
      'No commissions',
      'Accept local payments',
      'Worldwide delivery included',
      'Global ATM cash withdrawals',
      'Physical in-store payments',
      'One-time issuance fee',
    ],
  },
]

export default function CardPlans({ onPreviewBuy }) {
  const navigate = useNavigate()
  const [quantities, setQuantities] = useState({ virtual: 1, wallet: 1, physical: 1 })
  const updateQty = (id, delta) => {
    setQuantities((prev) => ({ ...prev, [id]: Math.max(1, Math.min(100, prev[id] + delta)) }))
  }

  function buy(id) {
    if (onPreviewBuy) return onPreviewBuy()
    const slug = id === 'virtual' ? 'virtual-card' : 'apple-google-pay'
    navigate('/dashboard/cards?' + new URLSearchParams({ buy: slug, quantity: String(quantities[id]) }))
  }

  return (
        <div className={styles.cardsGrid}>
          {cardOptions.map((card) => (
            <article
              onPointerMove={highlightPlan}
              key={card.id}
              className={`${styles.cardOption} ${card.variant === 'purple' ? styles['cardOption--featured'] : ''}`}
            >
              <div className={`${styles.cardPreview} ${card.id === 'virtual' ? styles['cardPreview--blue'] : styles['cardPreview--dark']}`}>
                <span className={styles.cardPreview__brand}>Surf Card</span>
                <span className={styles.cardPreview__visa}>VISA</span>
              </div>
              <h2 className={styles.cardOption__title}>{card.title}</h2>
              <p className={styles.cardOption__sub}>{card.subtitle}</p>
              {card.badge ? <span className={styles.cardOption__badge}>{card.badge}</span> : <span className={styles.cardOption__badgeSpacer} />}
              <div className={styles.cardOption__priceRow}>
                <strong>{card.price}</strong>
                <span>{card.priceNote}</span>
              </div>
              <ul className={styles.cardOption__features}>
                {card.features.map((f) => (
                  <li key={f}>✓ {f}</li>
                ))}
              </ul>
              <div className={styles.cardOption__qtyRow}>
                <span>Quantity</span>
                <div className={styles.qtyControl}>
                  <button type="button" onClick={() => updateQty(card.id, -1)} aria-label="Decrease quantity">−</button>
                  <span>{quantities[card.id]}</span>
                  <button type="button" onClick={() => updateQty(card.id, 1)} aria-label="Increase quantity">+</button>
                </div>
              </div>
              <button
                type="button"
                className={`${styles.cardOption__btn} ${styles[`cardOption__btn--${card.variant}`]}`}
                disabled={card.id === 'physical'}
                onClick={() => buy(card.id)}
              >
                Get a new card
              </button>
            </article>
          ))}
        </div>
  )
}
