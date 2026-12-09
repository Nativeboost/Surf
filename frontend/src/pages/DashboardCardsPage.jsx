import { useState } from 'react'
import { Link } from 'react-router-dom'
import DashboardLayout from '../components/DashboardLayout.jsx'
import styles from './DashboardCardsPage.module.css'

import { networks } from './cardNetworks.js'

import CardPlans from './CardPlans.jsx'

export default function DashboardCardsPage({ accountFooter = null, ownedCount = 0 }) {
  const [step, setStep] = useState(1)
  const [selected, setSelected] = useState(null)
  const [selection, setSelection] = useState({ title: 'Apple & Google Pay', priceUsd: 59, id: 'wallet', quantity: 1 })
  const total = (selection.priceUsd * selection.quantity).toFixed(2)
  const [copied, setCopied] = useState(false)

  const onPreviewBuy = import.meta.env.VITE_DESIGN_PREVIEW === true ? (card, quantity) => { setSelection({ ...card, quantity }); setStep(2) } : undefined

  const handleCopy = () => {
    navigator.clipboard?.writeText('T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <DashboardLayout>
      {accountFooter}
      <header className={styles.header}>
        {step === 1 && <Link to={ownedCount ? '#owned-cards' : '/dashboard'} className={styles.myCards}>← My cards</Link>}
        <h1 className={styles.title}>
          {step === 1 ? <><span className={styles.desktopTitle}>Cards</span><span className={styles.mobileTitle}>Get a new card</span></> : selected ? 'Payment invoice' : 'Pay with crypto'}
        </h1>
        <p className={styles.subtitle}>
          {step === 1
            ? 'Choose the card that fits how you pay.'
            : selected
              ? 'Send the exact amount using the selected network.'
              : 'Choose the asset and network you’ll pay with.'}
        </p>
        <p className={styles.steps}>
          <span className={step === 1 ? styles['steps--active'] : ''}>01 Card</span> —{' '}
          <span className={step === 2 && !selected ? styles['steps--active'] : ''}>02 Payment</span> —{' '}
          <span className={selected ? styles['steps--active'] : ''}>03 Done</span>
        </p>
      </header>

      <div className={step === 1 ? undefined : styles.grid}>
        {step !== 1 && <aside className={styles.summaryCard}>
          <div className={styles.summaryCard__visual}>
            <img src={`/images/card-${selection.id}.webp`} alt="" />
          </div>
          <h2 className={styles.summaryCard__title}>{selection.title}</h2>
          <p className={styles.summaryCard__meta}>Quantity · {selection.quantity}</p>
          <div className={styles.summaryCard__fee}>
            <span>Issuance fee</span>
            <strong>${total}</strong>
          </div>
          <p className={styles.summaryCard__note}>
            Your card activates automatically once payment is confirmed.
          </p>
          <button className={styles.backBtn} type="button" onClick={() => { setSelected(null); setStep(1) }}>← Back to cards</button>
        </aside>}

        {(import.meta.env.VITE_DESIGN_PREVIEW !== true || step === 1) ? <CardPlans onPreviewBuy={onPreviewBuy} /> : !selected ? (
          <section className={styles.methodCard} aria-label="Choose payment method">
            <h2 className={styles.methodCard__title}>Choose payment method</h2>
            <p className={styles.methodCard__sub}>Match the asset and network to your sending wallet.</p>
            <div className={styles.networkGrid}>
              {networks.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className={styles.networkBtn}
                  onClick={() => setSelected(item)}
                >
                  <span className={styles.networkBtn__left}>
                    <span className={styles.coinBadge} style={{ background: item.color }}>
                      {item.symbol}
                    </span>
                    <span>
                      <span className={styles.networkBtn__asset}>
                        {item.asset}
                        {item.badge ? <span className={styles.lowFees}>{item.badge}</span> : null}
                      </span>
                      <span className={styles.networkBtn__net}>{item.network}</span>
                    </span>
                  </span>
                  <span className={styles.radioCircle} />
                </button>
              ))}
            </div>
            <p className={styles.infoBanner}>
              Choose the same network in your wallet. Your card is issued after payment confirmation.
            </p>
          </section>
        ) : (
          <div className={styles.invoiceCol}>
            <section className={styles.methodCard}>
              <h2 className={styles.methodCard__title}>Payment method</h2>
              <p className={styles.methodCard__sub}>The asset and network for this invoice.</p>
              <div className={`${styles.networkBtn} ${styles['networkBtn--selected']}`}>
                <span className={styles.networkBtn__left}>
                  <span className={styles.coinBadge} style={{ background: selected.color }}>
                    {selected.symbol}
                  </span>
                  <span>
                    <span className={styles.networkBtn__asset}>
                      {selected.asset}
                      {selected.badge ? <span className={styles.lowFees}>{selected.badge}</span> : null}
                    </span>
                    <span className={styles.networkBtn__net}>{selected.network}</span>
                  </span>
                </span>
                <span className={`${styles.radioCircle} ${styles['radioCircle--active']}`} />
              </div>
              <button
                type="button"
                className={styles.changeMethodBtn}
                onClick={() => setSelected(null)}
              >
                ← Change payment method
              </button>
            </section>

            <section className={styles.methodCard}>
              <p className={styles.invoiceAmount}>{total} {selected.asset}</p>
              <p className={styles.invoiceNet}>{selected.network}</p>
              <div className={styles.invoiceBody}>
                <div className={styles.qrPreview}>
                  <strong>QR preview</strong>
                  <span>Demo</span>
                </div>
                <div className={styles.addressCol}>
                  <p className={styles.addressLabel}>Send to this address</p>
                  <div className={styles.addressBox}>
                    <span>Demo address</span>
                    <button type="button" onClick={handleCopy}>
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                  <div className={styles.invoiceMeta}>
                    <span>Exact amount</span>
                    <strong>{total} {selected.asset}</strong>
                  </div>
                  <div className={styles.invoiceMeta}>
                    <span>Invoice expires in</span>
                    <strong>19h 00m</strong>
                  </div>
                </div>
              </div>
              <div className={styles.warningBox}>
                <strong>Send {selected.asset} on {selected.network} only.</strong>
                <span>If your wallet switches to TRX after scanning, select {selected.asset} before sending.</span>
              </div>
              <div className={styles.waitingBar}>
                Waiting for payment confirmation
              </div>
            </section>
          </div>
        )}
      </div>
    </DashboardLayout>
  )
}
