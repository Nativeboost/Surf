import { useEffect } from 'react'
import styles from './CardsForIGamingPage.module.css'
import Icon from '../components/Icon.jsx'
import ServiceFan from '../components/ServiceFan.jsx'
import Navbar from '../components/Navbar.jsx'
import Footer from '../components/Footer.jsx'
import {
  Hero,
  FlowSection,
  ComparisonSection,
  PricingSection,
  FeesSection,
  StepsSection,
  ReviewsSection,
  FAQSection,
  CTASection,
} from '../components/HomeSections.jsx'

// Keep links on the published site even when the landing page is previewed.
const guides = [
  { title: 'About Us', href: 'https://surf.cards/about-us' },
  { title: 'How to add a card to Google Wallet', href: 'https://surf.cards/blog/how-to-add-a-card-to-google-wallet/' },
  {
    title: 'The crypto security race is changing. Surf\u00a0Card should keep up.',
    href: 'https://surf.cards/blog/crypto-security-the-weak-link-is-not-always-the-chain/',
  },
  { title: 'How to add a card to Apple Wallet', href: 'https://surf.cards/blog/how-to-add-a-card-to-apple-wallet/' },
]

export default function CardsForIGamingPage() {
  useEffect(() => {
    // On direct visits the browser can resolve the fragment before React mounts.
    if (window.location.hash === '#gaming-guides') {
      document.getElementById('gaming-guides')?.scrollIntoView({ behavior: 'instant' })
    }
  }, [])

  return (
    <>
      <Navbar />
      <main>
        <Hero
          product
          className={styles.hero}
          label="CARDS FOR IGAMING"
          title="Crypto card"
          joiner="for"
          accent="iGaming"
          description="Fund sportsbooks, poker rooms and gaming platforms with USDT, BTC or ETH. Your crypto turns into fiat at checkout, with no bank in between."
          primaryText="Get started"
          primaryHref="/register"
          secondaryText="See supported sites"
          secondaryHref="#supported-sites"
          promises={['No KYC', 'Bank-grade security', 'Crypto & Fiat']}
          imageSrc="/images/igaming-hero-desktop.webp"
          mobileImageSrc="/images/igaming-hero-mobile.webp"
          imageAlt="Surf Card wallet with bet365, PokerStars, Steam and prize payout notifications"
        />
        <FlowSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <StepsSection />
        <ServiceFan variant="igaming" id="supported-sites" />
        <ReviewsSection />
        <FAQSection />
        <section className={styles.guides} aria-labelledby="gaming-guides">
          <h2 id="gaming-guides">Guides &amp; News</h2>
          <div>
            {guides.map(({ title, href }) => (
              <a key={href} href={href}>
                <span>{title}</span>
                <Icon name="arrow" className={styles.guideArrow} size={18} />
              </a>
            ))}
          </div>
        </section>
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
