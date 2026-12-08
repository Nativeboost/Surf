import Navbar from '../components/Navbar.jsx'
import Footer from '../components/Footer.jsx'
import {
  Hero,
  FlowSection,
  ComparisonSection,
  PricingSection,
  FeesSection,
  StepsSection,
  BrandStrip,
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
          toasts={[
            { src: '/images/toast-bet365.png', alt: 'bet365 Sportsbook payment -$75.00', slot: 'tl' },
            { src: '/images/toast-pokerstars.png', alt: 'PokerStars Online payment -$120.00', slot: 'tr' },
            { src: '/images/toast-steam.png', alt: 'Steam Game purchase -$29.99', slot: 'bl' },
            { src: '/images/toast-prize-payout.png', alt: 'Prize payout Funds received +$240.00', slot: 'br' },
          ]}
        />
        <FlowSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <StepsSection />
        <div id="supported-sites">
          <BrandStrip
            src="/images/services-arc-igaming.png"
            alt="Supported iGaming and entertainment platforms"
          />
        </div>
        <ReviewsSection />
        <FAQSection />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
