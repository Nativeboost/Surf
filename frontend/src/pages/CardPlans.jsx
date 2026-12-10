import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { highlightPlan } from '../components/planHighlight.js'
import styles from './DashboardCardsPage.module.css'

const cardOptions = [
  {
    id: 'virtual',
    title: 'Virtual Card',
    subtitle: 'For online payments',
    priceNote: 'one-time',
    variant: 'light',
    priceUsd: 49,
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
    priceNote: 'one-time',
    variant: 'purple',
    priceUsd: 59,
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
    priceNote: 'Coming soon',
    variant: 'dark',
    priceUsd: 450,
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

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

export default function CardPlans({ onPreviewBuy, catalog }) {
  const navigate = useNavigate()
  const [quantities, setQuantities] = useState({ virtual: 1, wallet: 1, physical: 1 })
  const [selectedId, setSelectedId] = useState('wallet')
  const plans = cardOptions.map(card => {
    if (onPreviewBuy || card.id === 'physical') return card
    const slug = card.id === 'virtual' ? 'virtual-card' : 'apple-google-pay'
    const product = catalog?.find(item => item.slug === slug)
    const price = Number(product?.priceUsd)
    return { ...card, priceUsd: Number.isFinite(price) && price > 0 ? price : null }
  })
  const available = card => card.id !== 'physical' && card.priceUsd !== null
  const selected = plans.find(card => card.id === selectedId && available(card)) || plans.find(available)
  const updateQty = (id, delta) => {
    setQuantities((prev) => ({ ...prev, [id]: Math.max(1, Math.min(100, prev[id] + delta)) }))
  }

  function buy(id) {
    const plan = plans.find(card => card.id === id)
    if (!plan || !available(plan)) return
    if (onPreviewBuy) return onPreviewBuy(plan, quantities[id])
    const slug = id === 'virtual' ? 'virtual-card' : 'apple-google-pay'
    navigate('/dashboard/cards?' + new URLSearchParams({ buy: slug, quantity: String(quantities[id]) }))
  }

  return (
    <>
      <div className={styles.mobilePlans}>
        <fieldset className={styles.planPicker}>
          <legend className={styles.srOnly}>Choose a card</legend>
          {plans.map(card => (
            <label key={card.id} className={styles.planChoice}>
              <img src={'/images/card-' + card.id + '.webp'} alt="" width="76" height="48" />
              <span>
                <strong>{card.title}</strong>
                <small>{card.subtitle}</small>
                <span className={styles.choicePrice}>{card.priceUsd === null ? '—' : usd.format(card.priceUsd)} <small>{card.priceNote}</small></span>
              </span>
              <input type="radio" name="card-plan" checked={selected?.id === card.id}
                disabled={!available(card)} onChange={() => setSelectedId(card.id)} />
            </label>
          ))}
        </fieldset>
        {!selected && <p role="status">{catalog ? 'No cards are available for purchase.' : 'Loading card prices…'}</p>}
        {selected && <div className={styles.selectionSummary}>
          <strong>{selected.title}</strong>
          <p>{selected.id === 'wallet' ? 'No monthly fees · Tap-to-Pay in stores' : 'No monthly fees · Online payments'}</p>
          <div className={styles.selectionTotal}>
            <label>Quantity <select value={quantities[selected.id]} onChange={event => setQuantities({...quantities, [selected.id]: Number(event.target.value)})}>
              {Array.from({length: 100}, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select></label>
            <strong>{usd.format(selected.priceUsd * quantities[selected.id])}</strong>
          </div>
        </div>}
        <button disabled={!selected} className={styles.continuePlan} type="button" onClick={() => buy(selected.id)}>Continue →</button>
        <small>Physical cards are coming soon.</small>
      </div>
      <div className={styles.cardsGrid}>
          {plans.map((card) => (
            <article
              onPointerMove={highlightPlan}
              key={card.id}
              className={`${styles.cardOption} ${card.variant === 'purple' ? styles['cardOption--featured'] : ''}`}
            >
              <div className={styles.cardPreview}>
                <img src={'/images/card-' + card.id + '.webp'} alt="" width="248" height="156" />
              </div>
              <h2 className={styles.cardOption__title}>{card.title}</h2>
              <p className={styles.cardOption__sub}>{card.subtitle}</p>
              {card.badge ? <span className={styles.cardOption__badge}>{card.badge}</span> : <span className={styles.cardOption__badgeSpacer} />}
              <div className={styles.cardOption__priceRow}>
                <strong>{card.priceUsd === null ? '—' : usd.format(card.priceUsd)}</strong>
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
                disabled={!available(card)}
                onClick={() => buy(card.id)}
              >
                Get a new card
              </button>
            </article>
          ))}
      </div>
    </>
  )
}
