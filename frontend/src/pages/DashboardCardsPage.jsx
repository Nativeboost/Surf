import { useState } from 'react'
import { Link } from 'react-router-dom'
import DashboardLayout from '../components/DashboardLayout.jsx'
import styles from './DashboardCardsPage.module.css'

const networks = [
  { id: 'usdt-trc20', asset: 'USDT', network: 'TRC20 · Tron', badge: 'Low fees', color: '#26a17b', symbol: '₮' },
  { id: 'usdt-bep20', asset: 'USDT', network: 'BEP20 · BNB Smart Chain', color: '#26a17b', symbol: '₮' },
  { id: 'usdc-trc20', asset: 'USDC', network: 'TRC20 · Tron', color: '#2775ca', symbol: '$' },
  { id: 'usdc-bep20', asset: 'USDC', network: 'BEP20 · BNB Smart Chain', color: '#2775ca', symbol: '$' },
  { id: 'usdt-erc20', asset: 'USDT', network: 'ERC20 · Ethereum', color: '#26a17b', symbol: '₮' },
  { id: 'usdc-erc20', asset: 'USDC', network: 'ERC20 · Ethereum', color: '#2775ca', symbol: '$' },
  { id: 'usdt-poly', asset: 'USDT', network: 'Polygon', color: '#26a17b', symbol: '₮' },
  { id: 'usdc-poly', asset: 'USDC', network: 'Polygon', color: '#2775ca', symbol: '$' },
  { id: 'usdt-sol', asset: 'USDT', network: 'Solana', color: '#26a17b', symbol: '₮' },
  { id: 'usdc-sol', asset: 'USDC', network: 'Solana', color: '#2775ca', symbol: '$' },
]

const cardOptions = [
  {
    id: 'virtual',
    title: 'Virtual Card',
    subtitle: 'For online payments',
    price: '$49.00',
    priceNote: 'one-time',
    cta: 'Get Virtual Card',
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
    cta: 'Apple & Google Pay',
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
    priceNote: 'Soon',
    cta: 'Order Physical Card',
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

export default function DashboardCardsPage() {
  const [step, setStep] = useState(1)
  const [quantities, setQuantities] = useState({ virtual: 1, wallet: 1, physical: 1 })
  const [selected, setSelected] = useState(null)
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    navigator.clipboard?.writeText('T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb')
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  const updateQty = (id, delta) => {
    setQuantities((prev) => ({ ...prev, [id]: Math.max(1, prev[id] + delta) }))
  }

  return (
    <DashboardLayout>
      <header className={styles.header}>
        <h1 className={styles.title}>
          {step === 1 ? 'Cards' : selected ? 'Payment invoice' : 'Pay with crypto'}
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

      <div className={styles.grid}>
        <aside className={styles.summaryCard}>
          <div className={styles.summaryCard__visual}>
            <img src="/images/pricing-physical.png" alt="Apple & Google Pay virtual card" />
          </div>
          <h2 className={styles.summaryCard__title}>Apple &amp; Google Pay</h2>
          <p className={styles.summaryCard__meta}>Virtual card · 1 card</p>
          <div className={styles.summaryCard__fee}>
            <span>Issuance fee</span>
            <strong>$59.00</strong>
          </div>
          <p className={styles.summaryCard__note}>
            Your card activates automatically once payment is confirmed.
          </p>
          <Link className={styles.backBtn} to="/dashboard">← Back to cards</Link>
        </aside>

        {step === 1 ? (
        <div className={styles.cardsGrid}>
          {cardOptions.map((card) => (
            <article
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
                onClick={() => setStep(2)}
              >
                {card.cta}
              </button>
            </article>
          ))}
        </div>
      ) : !selected ? (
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
              <p className={styles.invoiceAmount}>59.00 {selected.asset}</p>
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
                    <strong>59.00 {selected.asset}</strong>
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
