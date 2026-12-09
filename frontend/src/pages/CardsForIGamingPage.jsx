import styles from './CardsForIGamingPage.module.css'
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

export default function CardsForIGamingPage() {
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
          <h2 id="gaming-guides">Guides</h2>
          <div>
            <a href="/virtual-card">What is a Surf virtual card?<span aria-hidden="true">↗</span></a>
            <a href="#how-it-works">How to use a Surf Card<span aria-hidden="true">↗</span></a>
            <a href="#supported-sites">Explore gaming platforms<span aria-hidden="true">↗</span></a>
            <a href="#fees">Card fees and limits<span aria-hidden="true">↗</span></a>
          </div>
        </section>
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
