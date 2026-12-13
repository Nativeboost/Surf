import Navbar from '../components/Navbar.jsx'
import Footer from '../components/Footer.jsx'
import {
  Hero,
  BusinessSection,
  FlowSection,
  ExchangeSection,
  ComparisonSection,
  PricingSection,
  FeesSection,
  StepsSection,
  BrandStrip,
  ReviewsSection,
  FAQSection,
  CTASection,
} from '../components/HomeSections.jsx'

export default function HomePage() {
  return (
    <>
      <Navbar />
      <main>
        <Hero secondaryText={null} mobilePromise="Bank-grade security" />
        <BusinessSection />
        <FlowSection />
        <ExchangeSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <StepsSection />
        <BrandStrip mobileSrc="/images/services-mobile-home.webp" />
        <ReviewsSection />
        <FAQSection />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
