import { useEffect } from 'react'
import styles from './CardsForIGamingPage.module.css'
import GuidesSection from '../components/GuidesSection.jsx'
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
  useEffect(() => {
    // On direct visits the browser can resolve the fragment before React mounts.
    if (window.location.hash === '#gaming-guides') {
      document.getElementById('gaming-guides')?.scrollIntoView({ behavior: 'instant' })
    }
  }, [])

  return (
    <>
      <Navbar />
      <main data-closing-wave="igaming">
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
        <GuidesSection id="gaming-guides" />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
