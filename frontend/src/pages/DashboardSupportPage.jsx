import DashboardLayout from '../components/DashboardLayout.jsx'
import Icon from '../components/Icon.jsx'
import styles from './DashboardSupportPage.module.css'

const faqs = [
  ['How to top up my card?', 'On Home, select Add money and choose the asset and network. Use the same network in your sending wallet.', 'wallet'],
  ['How to add a card to Apple Pay?', 'Use your Business card for Apple Pay or Google Pay. Flex is for online payments only. Open it in your dashboard, select Get code, then add it in Apple Wallet or Google Wallet and choose Email to verify.', 'card'],
  ['How to freeze or unfreeze my card?', 'Open your card on Home and choose Freeze card to pause new payments. To resume payments, open the same card and choose Activate card.', 'shield'],
  ['What billing address to enter?', 'Contact Surf Card support to confirm which billing address to enter at checkout.', 'globe'],
]

export default function DashboardSupportPage() {
  return (
    <DashboardLayout>
      <h1 className={styles.title}>Support</h1>

      <div className={styles.contactGrid}>
        <article className={styles.contactCard}>
          <span className={styles.contactCard__icon}><Icon name="mail" size={20} /></span>
          <h2>Email us</h2>
          <p>Email our team for help with your account or card.</p>
          <a href="mailto:support@surf.cards"><strong>support@surf.cards</strong></a>
        </article>

        <article className={styles.contactCard}>
          <span className={styles.contactCard__icon}><Icon name="telegram" size={20} /></span>
          <h2>Telegram</h2>
          <p>Message our support team on Telegram.</p>
          <a href="https://t.me/surf_card" target="_blank" rel="noopener noreferrer"><strong>@surf_card</strong></a>
        </article>

        <article className={styles.contactCard}>
          <span className={styles.contactCard__icon}><Icon name="sparkle" size={20} /></span>
          <h2>Support</h2>
          <p>Need a hand? Start a chat with Surf Card support.</p>
          <a className={styles.supportBtn} href="https://t.me/surf_card" target="_blank" rel="noopener noreferrer">Open Telegram</a>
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
