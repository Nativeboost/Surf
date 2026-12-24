import CardArtwork from '../components/CardArtwork.jsx'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { highlightPlan } from '../components/planHighlight.js'
import { cardOptions, usd } from '../cardPlans.js'
import styles from './DashboardCardsPage.module.css'

const planCopy = {
  virtual: { subtitle: 'For online purchases', features: ['No monthly fee', 'Instant activation', 'Lifetime validity'] },
  wallet: { subtitle: 'For online and in-store payments', features: ['No monthly fee', 'Apple Pay & Google Pay', 'Contactless payments'] },
  physical: { subtitle: 'Metal card for everyday use', features: ['Worldwide delivery', 'ATM withdrawals', 'Premium support'] },
}

export default function CardPlans({ onPreviewBuy, catalog }) {
  const navigate = useNavigate()
  const [quantities, setQuantities] = useState({ virtual: 1, wallet: 1, physical: 1 })
  const [selectedId, setSelectedId] = useState('wallet')
  const plans = cardOptions.map(option => {
    const card = { ...option, ...planCopy[option.id] }
    if (onPreviewBuy || card.id === 'physical') return card
    const product = catalog?.find(item => item.slug === card.slug)
    const price = Number(product?.priceUsd)
    const topUpFee = Number.isInteger(product?.retailBps) ? `${product.retailBps / 100}%` : card.topUpFee
    if (card.slug === 'virtual-card' && product?.flexPilot === true && price === 0)
      return { ...card, topUpFee, priceUsd: 0, flexPilot: true }
    return { ...card, topUpFee, priceUsd: Number.isFinite(price) && price > 0 ? price : null }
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
    navigate('/dashboard/cards?' + new URLSearchParams({ buy: plan.slug, quantity: plan.flexPilot ? '1' : String(quantities[id]) }))
  }

  return (
    <>
      <div className={styles.mobilePlans}>
        <fieldset className={styles.planPicker}>
          <legend className={styles.srOnly}>Choose a card</legend>
          {plans.map(card => (
            <label key={card.id} className={styles.planChoice}>
              <CardArtwork variant={card.id} />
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
          <p>{selected.id === 'wallet' ? 'No monthly fee · Apple Pay & Google Pay' : 'No monthly fees · Online payments'}</p>
          <p>{selected.topUpFee} crypto top-up fee</p>
          <div className={styles.selectionTotal}>
            {selected.flexPilot ? <span>Quantity · 1</span> : <label>Quantity <select value={quantities[selected.id]} onChange={event => setQuantities({...quantities, [selected.id]: Number(event.target.value)})}>
              {Array.from({length: 100}, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select></label>}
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
                <CardArtwork variant={card.id} />
              </div>
              <h2 className={styles.cardOption__title}>{card.title}</h2>
              <p className={styles.cardOption__sub}>{card.subtitle}</p>
              {card.badge ? <span className={styles.cardOption__badge}>{card.badge}</span> : <span className={styles.cardOption__badgeSpacer} />}
              <div className={styles.cardOption__priceRow}>
                <strong>{card.priceUsd === null ? '—' : usd.format(card.priceUsd)}</strong>
                <span>{card.priceNote}</span>
              </div>
              <ul className={styles.cardOption__features}>
                {card.topUpFee && <li>{card.topUpFee} top-up fee</li>}
                {card.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className={styles.cardOption__qtyRow}>
                <span>Quantity</span>
                <div className={styles.qtyControl}>
                  {card.flexPilot ? <span>1</span> : <>
                    <button type="button" onClick={() => updateQty(card.id, -1)} aria-label="Decrease quantity">−</button>
                    <span>{quantities[card.id]}</span>
                    <button type="button" onClick={() => updateQty(card.id, 1)} aria-label="Increase quantity">+</button>
                  </>}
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
