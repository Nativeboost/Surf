import CardArtwork from '../components/CardArtwork.jsx'
import Icon from '../components/Icon.jsx'
import PlanBadge from '../components/PlanBadge.jsx'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { highlightPlan } from '../components/planHighlight.js'
import { cardOptions, usd } from '../cardPlans.js'
import styles from './DashboardCardsPage.module.css'

function PlanBenefits({ card, compact = false }) {
  // The heading and price already describe the wallet and the issuance fee.
  const benefits = card.features.filter(item =>
    item !== card.subtitle && item !== 'One-time issuance fee' && !(compact && item === 'No monthly fees'))
  if (!compact) benefits.unshift(card.topUpFee + ' crypto top-up fee')
  if (card.id === 'wallet') benefits.push('Online purchases')
  return (
    <ul className={styles.cardOption__features}>
      {benefits.map(item => (
        <li key={item}><Icon name="check" size={16} strokeWidth={2.4} />{item}</li>
      ))}
    </ul>
  )
}

function planCaption(card, loading, browseOnly) {
  if (loading) return '—'
  if (card.id === 'physical') return usd.format(card.priceUsd) + ' · Soon'
  if (browseOnly) return card.id === 'wallet' ? '—' : 'Online'
  if (card.liveUnavailable) return 'Unavailable'
  if (card.singleCardOrder && card.priceUsd > 0 && card.compareUsd > card.priceUsd)
    return <><del>${card.compareUsd}</del> {usd.format(card.priceUsd)}</>
  return card.priceUsd === null ? 'List ' + usd.format(card.listPriceUsd) : usd.format(card.priceUsd)
}

function checkoutLabel(card, fallback) {
  if (card.reviewOnly) return 'Continue →'
  return card.id === 'wallet' && card.singleCardOrder && card.priceUsd != null
    ? 'Continue to pay ' + usd.format(card.priceUsd) + ' →'
    : fallback
}

export default function CardPlans({ onPreviewBuy, catalog, purchaseNotice }) {
  const navigate = useNavigate()
  const mobilePlan = useRef(null)
  const [quantities, setQuantities] = useState({ virtual: 1, wallet: 1, physical: 1 })
  const [selectedId, setSelectedId] = useState('wallet')
  const plans = cardOptions.map(option => {
    const card = { ...option, listPriceUsd: option.priceUsd }
    if (onPreviewBuy || card.id === 'physical') return card
    const product = catalog?.find(item => item.slug === card.slug)
    const price = Number(product?.priceUsd)
    const topUpFee = Number.isInteger(product?.retailBps) ? `${product.retailBps / 100}%` : card.topUpFee
    return { ...card, topUpFee, singleCardOrder: product?.singleCardOrder === true,
      reviewOnly: product?.reviewOnly, pendingAccount: product?.pendingAccount,
      liveUnavailable: Boolean(catalog && (!product || product.liveUnavailable)),
      priceUsd: Number.isFinite(price) && price > 0 ? price : null }
  })
  const available = card => card.id !== 'physical' && card.priceUsd !== null
  const canContinue = card => available(card) && !card.pendingAccount && !card.liveUnavailable
  const quantity = card => card.singleCardOrder ? 1 : quantities[card.id]
  // A catalog without an account quote is still useful for comparing plans.
  // Never use the public list price as a payment amount.
  const browseOnly = Boolean(catalog) && !plans.some(available)
  const showPhysical = plans.some(card => card.singleCardOrder && available(card))
  const canView = card => browseOnly || available(card) || (showPhysical && card.id === 'physical')
  const selected = plans.find(card => card.id === selectedId && canView(card)) || plans.find(available)
  const updateQty = (id, delta) => {
    setQuantities((prev) => ({ ...prev, [id]: Math.max(1, Math.min(100, prev[id] + delta)) }))
  }

  function buy(id) {
    const plan = plans.find(card => card.id === id)
    if (!plan || !canContinue(plan)) return
    if (onPreviewBuy) return onPreviewBuy(plan, quantities[id])
    navigate('/dashboard/cards?' + new URLSearchParams({ buy: plan.slug, quantity: String(quantity(plan)) }))
  }

  return (
    <>
      <div ref={mobilePlan} className={styles.mobilePlans}>
        <fieldset className={styles.planPicker}>
          <legend className={styles.srOnly}>Choose a card</legend>
          {plans.map(card => (
            <label key={card.id} className={styles.planChoice}>
              <input type="radio" name="card-plan" checked={selected?.id === card.id}
                disabled={!canView(card)} onChange={() => setSelectedId(card.id)} />
              <span>{card.id === 'physical' ? <>Physical<span className={styles.srOnly}> Crypto Card</span></> : card.title}</span>
              <small>{planCaption(card, !catalog && !onPreviewBuy, browseOnly)}</small>
            </label>
          ))}
        </fieldset>
        {!selected && !catalog && <p role="status">Loading card prices…</p>}
        {selected && <>
          <div className={styles.cardPreview} key={selected.id}>
            <CardArtwork variant={selected.id} preview />
          </div>
          <div className={styles.selectionSummary}>
            <strong aria-live="polite">{selected.id === 'physical' ? 'Premium metal card' : selected.id === 'wallet' ? selected.subtitle : 'Online payments'}</strong>
            <details key={selected.id} onToggle={event => {
              if (event.currentTarget.open) mobilePlan.current?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
            }}>
              <summary>{selected.topUpFee} top-up fee · No monthly fee</summary>
              <PlanBenefits card={selected} compact />
            </details>
          </div>
          {!browseOnly && selected.id === 'physical' && <div className={styles.selectionTotal}>
            <span>Coming soon</span><strong>{usd.format(selected.priceUsd)}</strong>
          </div>}
          {!browseOnly && available(selected) && <div className={styles.selectionTotal}>
            {selected.singleCardOrder ? <span>Quantity · 1</span> : <label>Quantity <select value={quantity(selected)} onChange={event => setQuantities({...quantities, [selected.id]: Number(event.target.value)})}>
              {Array.from({length: 100}, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select></label>}
            <span>One-time fee {selected.id === 'wallet' && selected.singleCardOrder && selected.priceUsd < selected.listPriceUsd && <del>{usd.format(selected.compareUsd)}</del>} <strong>{usd.format(selected.priceUsd * quantity(selected))}</strong></span>
          </div>}
        </>}
        {browseOnly && (purchaseNotice || <p role="status" className={styles.paymentStatus}>New card purchases are unavailable.</p>)}
        {selected?.pendingAccount && purchaseNotice}
        {selected && canContinue(selected) && (
          <button className={styles.continuePlan} type="button" onClick={() => buy(selected.id)}>
            {checkoutLabel(selected, 'Continue →')}
          </button>
        )}
      </div>
      <div className={styles.cardsGrid}>
          {plans.map((card) => (
            <article
              onPointerMove={highlightPlan}
              key={card.id}
              className={styles.cardOption}
              data-plan={card.id}
            >
              <div className={styles.cardPreview}>
                <CardArtwork variant={card.id} preview />
              </div>
              <div className={styles.planHeading}>
                <h2 className={styles.cardOption__title}>{card.title}</h2>
                {card.badge && <PlanBadge className={styles.cardOption__badge}>{card.badge}</PlanBadge>}
              </div>
              <p className={styles.cardOption__sub}>{card.id === 'physical' ? 'Metal card for everyday use' : card.subtitle}</p>
              <div className={styles.cardOption__priceRow}>
                {!catalog && !onPreviewBuy ? <span>—</span> : card.liveUnavailable ? <span>Checkout unavailable</span> : <>
                <strong>{usd.format(card.priceUsd ?? card.listPriceUsd)}</strong>
                {card.priceUsd !== null && card.compareUsd > card.priceUsd && (card.priceUsd === card.listPriceUsd || card.singleCardOrder) &&
                  <del>{usd.format(card.compareUsd)}</del>}
                <span>/ {card.id === 'physical' ? 'Coming soon' : card.priceUsd === null ? 'List price' : 'one-time'}</span>
                </>}
              </div>
              <PlanBenefits card={card} />
              <div className={styles.cardOption__qtyRow}>
                {available(card) && <>
                  <span>Quantity</span>
                  <div className={styles.qtyControl}>
                    {card.singleCardOrder ? <span>1</span> : <>
                      <button type="button" onClick={() => updateQty(card.id, -1)} aria-label="Decrease quantity">−</button>
                      <span>{quantities[card.id]}</span>
                      <button type="button" onClick={() => updateQty(card.id, 1)} aria-label="Increase quantity">+</button>
                    </>}
                  </div>
                </>}
              </div>
              {card.pendingAccount ? purchaseNotice : <button
                type="button"
                className={`${styles.cardOption__btn} ${styles[`cardOption__btn--${card.variant}`]}`}
                disabled={!canContinue(card)}
                onClick={() => buy(card.id)}
              >
                {checkoutLabel(card, 'Get a new card')}
              </button>}
            </article>
          ))}
      </div>
    </>
  )
}
