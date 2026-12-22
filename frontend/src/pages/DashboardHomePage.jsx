import CardArtwork from '../components/CardArtwork.jsx'
import React, { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { businessTopUpBps, virtualTopUpBps } from '../cardPlans.js'
import FirstCardPanel from '../components/FirstCardPanel.jsx'
import DashboardLayout from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import styles from './DashboardHomePage.module.css'
import fundingStyles from './AddMoney.module.css'
import cardStyles from './DashboardCardsPage.module.css'
import AccountView from './account-view.mjs'

const initialCards = [
  { id: '1', retailBps: virtualTopUpBps, name: 'Online purchases', last4: '3721', balanceCents: 21856, theme: 'blue' },
  {
    id: '2', retailBps: businessTopUpBps,
    name: 'Subscriptions',
    last4: '6048',
    balanceCents: 124000,
    theme: 'dark',
    transactions: [
      ['Google Ads', '16 Apr, 10:30', '-$24.00'],
      ['Cloudflare', '15 Apr, 11:30', '-$8.00'],
      ['Notion', '14 Apr, 15:03', '-$12.00'],
    ],
  },
  { id: '3', retailBps: virtualTopUpBps, name: 'Advertising', last4: '8152', balanceCents: 350000, theme: 'blue' },
  { id: '4', retailBps: businessTopUpBps, name: 'Travel', last4: '2963', balanceCents: 89042, theme: 'dark' },
]

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const previewPortfolio = initialCards.map(card => ({
  saleReference: 'preview', cardNumber: Number(card.id), productName: card.name,
  balanceCents: card.balanceCents, retailBps: card.retailBps,
}))
const noNetwork = () => { throw new Error('Design preview only.') }
const previewIdentity = () => ({ user: { id: 'preview' }, withAccessToken: noNetwork })

export default function DashboardHomePage({ fundingPreview = false }) {
  const [isEmpty, setEmpty] = useState(() => sessionStorage.getItem('surf.design.empty') === '1')
  function setIsEmpty(value) {
    sessionStorage.setItem('surf.design.empty', value ? '1' : '0')
    setEmpty(value)
  }
  const [expandedId, setExpandedId] = useState('2')
  const [showRequisite, setShowRequisite] = useState(false)

  if (fundingPreview) return (
    <AccountView CardArtwork={CardArtwork} page="add-money" readOnlyFunding React={React} Link={Link} Shell={DashboardLayout}
      Icon={Icon} H={styles} F={fundingStyles} C={cardStyles} FirstCardPanel={FirstCardPanel}
      useIdentity={previewIdentity} useLocation={useLocation}
      portfolio={{ currentData: { cards: isEmpty ? [] : previewPortfolio } }} />
  )

  return (
    <DashboardLayout>
      <div className={styles.stateSwitch}>
        <button
          type="button"
          className={`${styles.stateBtn} ${!isEmpty ? styles['stateBtn--active'] : ''}`}
          onClick={() => setIsEmpty(false)}
        >
          Populated
        </button>
        <button
          type="button"
          className={`${styles.stateBtn} ${isEmpty ? styles['stateBtn--active'] : ''}`}
          onClick={() => setIsEmpty(true)}
        >
          Empty
        </button>
      </div>

      <section className={styles.balanceCard} aria-label="Total Balance">
        <p className={styles.balanceCard__label}>Total Balance</p>
        <p className={styles.balanceCard__amount}>
          {isEmpty ? '0.00' : '5,848.98'} <span>USD</span>
        </p>
        <p className={styles.balanceCard__sub}>
          {isEmpty ? '0 cards' : '4 cards · Available in crypto ≈ $5,848.98'}
        </p>
        <div className={styles.balanceCard__actions}>
          <Link className={styles.actionCircle} to="/dashboard/cards">
            <span className={styles.actionCircle__icon}><Icon name="card" size={20} /></span>
            <span>Get a card</span>
          </Link>
          <Link className={styles.actionCircle} to="/dashboard/add-money">
            <span className={styles.actionCircle__icon}><Icon name="wallet" size={20} /></span>
            <span>Add money</span>
          </Link>
          <button type="button" className={styles.actionCircle}>
            <span className={styles.actionCircle__icon}><Icon name="repeat" size={20} /></span>
            <span>Activity</span>
          </button>
        </div>
      </section>

      {isEmpty ? (
        <FirstCardPanel />
      ) : (
        <section className={styles.cardsPanel} aria-label="Your cards">
          <h2 className={styles.cardsPanel__title}>Cards</h2>
          <div className={styles.cardsList}>
            {initialCards.map((card) => {
              const isOpen = expandedId === card.id
              return (
                <div className={styles.cardRow} key={card.id}>
                  <button
                    type="button"
                    className={styles.cardRow__header}
                    aria-expanded={isOpen}
                    onClick={() => setExpandedId(isOpen ? null : card.id)}
                  >
                    <div className={styles.cardRow__left}>
                      <span
                        className={`${styles.miniCard} ${
                          card.theme === 'blue' ? styles['miniCard--blue'] : styles['miniCard--dark']
                        }`}
                      >
                        {card.theme === 'blue' ? 'Virtual' : 'Business'}
                      </span>
                      <div>
                        <p className={styles.cardRow__name}>{card.name}</p>
                        <p className={styles.cardRow__meta}>
                          •••• {card.last4} <span className={styles.activeBadge}>• Active</span>
                        </p>
                      </div>
                    </div>
                    <div className={styles.cardRow__right}>
                      <div>
                        <p className={styles.cardRow__balance}>{usd.format(card.balanceCents / 100)}</p>
                        <p className={styles.cardRow__balanceLabel}>Balance</p>
                      </div>
                      <Icon name="chevron" size={18} />
                    </div>
                  </button>

                  {isOpen ? (
                    <div className={styles.cardDetails}>
                      <div className={styles.walletBox}>
                        <p className={styles.walletBox__title}>Add to Wallet</p>
                        <p className={styles.walletBox__links}>
                          <span>Apple Wallet</span> · <span>Google Wallet</span>
                        </p>
                        <p className={styles.walletBox__hint}>
                          Tap Get code, then choose Email in your wallet within 10 minutes.
                        </p>
                        <button type="button" className={styles.walletBox__btn}>
                          Get code
                        </button>
                      </div>

                      <div className={styles.quickActions}>
                        <Link to={`/dashboard/add-money?fund=preview%2F${card.id}`} className={styles.quickBtn}>Top up</Link>
                        <button type="button" className={styles.quickBtn}>Freeze card</button>
                        <button type="button" className={styles.quickBtn}>Activity</button>
                        <button type="button" className={`${styles.quickBtn} ${styles['quickBtn--danger']}`}>
                          Deactivate
                        </button>
                      </div>

                      <div className={styles.requisiteBox}>
                        <div className={styles.requisiteBox__head}>
                          <span>Requisite</span>
                          <button
                            type="button"
                            className={styles.showBtn}
                            onClick={() => setShowRequisite((v) => !v)}
                          >
                            {showRequisite ? 'Hide' : 'Show'}
                          </button>
                        </div>
                        <p className={styles.requisiteBox__label}>CARD NUMBER</p>
                        <p className={styles.requisiteBox__value}>
                          {showRequisite ? `4242 8810 4920 ${card.last4}` : `•••• •••• •••• ${card.last4}`}
                        </p>
                        <div className={styles.requisiteBox__row}>
                          <div>
                            <p className={styles.requisiteBox__label}>VALID UNTIL</p>
                            <p className={styles.requisiteBox__value}>{showRequisite ? '09 / 29' : '•• / ••'}</p>
                          </div>
                          <div>
                            <p className={styles.requisiteBox__label}>CVV</p>
                            <p className={styles.requisiteBox__value}>{showRequisite ? '842' : '•••'}</p>
                          </div>
                        </div>
                      </div>

                      <dl className={styles.termsList}>
                        <div><dt>Top up fee</dt><dd>{card.retailBps / 100}%</dd></div>
                        <div><dt>Card maintenance</dt><dd>$0</dd></div>
                        <div><dt>1 transaction limit</dt><dd>—</dd></div>
                        <div><dt>Daily limit</dt><dd>Up to $50,000</dd></div>
                      </dl>

                      {card.transactions ? (
                        <div className={styles.txSection}>
                          <div className={styles.txSection__head}>
                            <h3>Last transactions</h3>
                            <span>See all</span>
                          </div>
                          {card.transactions.map(([title, date, amount]) => (
                            <div className={styles.txRow} key={title}>
                              <div>
                                <p className={styles.txRow__title}>{title}</p>
                                <p className={styles.txRow__date}>{date}</p>
                              </div>
                              <span className={styles.txRow__amount}>{amount}</span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        </section>
      )}
    </DashboardLayout>
  )
}
