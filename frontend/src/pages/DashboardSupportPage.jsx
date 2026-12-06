import DashboardLayout from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import styles from './DashboardSupportPage.module.css'

const faqs = [
  ['How to top up my card?', 'On Home, select Add money and choose the asset and network. Use the same network in your sending wallet.', 'wallet'],
  ['How to add a card to Apple Pay?', 'For Apple Pay or Google Pay, use the Apple & Google Pay card. Open it in your dashboard, select Get code, then add it in Apple Wallet or Google Wallet and choose Email to verify.', 'card'],
  ['How to freeze or unfreeze my card?', 'Open your card on Home and choose Freeze card to pause new payments. To resume payments, open the same card and choose Unfreeze card.', 'shield'],
  ['What billing address to enter?', 'Contact Surf Card support to confirm which billing address to enter at checkout.', 'globe'],
]

export default function DashboardSupportPage() {
  return (
    <DashboardLayout>
      <h1 className={styles.title}>Support</h1>

      <div className={styles.contactGrid}>
        <article className={styles.contactCard}>
          <span className={styles.contactCard__icon}><Icon name="list" size={20} /></span>
          <h2>Email us</h2>
          <p>Email us for general queries, including marketing and partnership opportunities.</p>
          <span className={styles.contactCard__label}>Sales</span>
          <strong>hello@surfbank.co</strong>
        </article>

        <article className={styles.contactCard}>
          <span className={styles.contactCard__icon}><Icon name="globe" size={20} /></span>
          <h2>Call us</h2>
          <p>Call us to speak to a member of our team. We are always happy to help.</p>
          <span className={styles.contactCard__label}>Office</span>
          <strong>+1 006 920 70 88</strong>
        </article>

        <article className={styles.contactCard}>
          <span className={styles.contactCard__icon}><Icon name="sparkle" size={20} /></span>
          <h2>Support</h2>
          <p>Check our helpful resources, FAQs and sales tools.</p>
          <button type="button" className={styles.supportBtn}>Support center</button>
        </article>
      </div>

      <section className={styles.faqSection} aria-labelledby="support-faq-title">
        <h2 className={styles.faqSection__title} id="support-faq-title">Frequently asked questions</h2>
        <div className={styles.faqGrid}>
          {faqs.map(([q, a, icon]) => (
            <article className={styles.faqCard} key={q}>
              <span className={styles.faqCard__icon}><Icon name={icon} size={18} /></span>
              <div>
                <h3>{q}</h3>
                <p>{a}</p>
              </div>
            </article>
          ))}
        </div>
      </section>
    </DashboardLayout>
  )
}
