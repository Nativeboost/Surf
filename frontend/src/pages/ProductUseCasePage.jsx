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

const defaultToasts = [
  { src: '/images/toast-google-ads.png', alt: 'Google Ads payment -$450.00', slot: 'tl' },
  { src: '/images/toast-top-up.png', alt: 'Top up received +5,000 USDT', slot: 'tr' },
  { src: '/images/toast-notion.png', alt: 'Notion payment -$16.00', slot: 'bl' },
  { src: '/images/toast-meta-ads.png', alt: 'Meta Ads payment -$320.00', slot: 'br' },
]

export default function ProductUseCasePage({ label, accent, description, secondaryText, arcSrc, mobileArcSrc, toasts = defaultToasts }) {
  return (
    <>
      <Navbar />
      <main>
        <Hero
          label={label}
          title="Crypto card"
          joiner="for"
          accent={accent}
          description={description}
          primaryText="Get started"
          primaryHref="/register"
          secondaryText={secondaryText}
          secondaryHref="#supported-services"
          promises={['No KYC', 'Bank-grade security', 'Crypto & Fiat']}
          toasts={toasts}
        />
        <FlowSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <StepsSection />
        <div id="supported-services">
          <BrandStrip src={arcSrc} mobileSrc={mobileArcSrc} alt={`Supported services for ${accent}`} />
        </div>
        <ReviewsSection />
        <FAQSection key={label} />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
