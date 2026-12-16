import Icon from './Icon.jsx'
import styles from './GuidesSection.module.css'

const guides = [
  { title: 'How to top up your account', href: '/blog/how-to-top-up-your-account/' },
  { title: 'How to add a card to Google Wallet', href: 'https://surf.cards/blog/how-to-add-a-card-to-google-wallet/' },
  {
    title: 'The crypto security race is changing',
    href: 'https://surf.cards/blog/crypto-security-the-weak-link-is-not-always-the-chain/',
  },
  { title: 'How to add a card to Apple Wallet', href: 'https://surf.cards/blog/how-to-add-a-card-to-apple-wallet/' },
]

export default function GuidesSection({ id = 'product-guides' }) {
  return (
    <section className={styles.guides} aria-labelledby={id}>
      <h2 id={id}>Guides &amp; News</h2>
      <div>
        {guides.map(({ title, href }) => (
          <a key={href} href={href}>
            <span>{title}</span>
            <Icon name="arrow" className={styles.guideArrow} size={18} />
          </a>
        ))}
      </div>
    </section>
  )
}
