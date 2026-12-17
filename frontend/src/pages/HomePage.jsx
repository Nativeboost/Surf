import ServiceFan from '../components/ServiceFan.jsx'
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
  ReviewsSection,
  FAQSection,
  CTASection,
} from '../components/HomeSections.jsx'

export default function HomePage() {
  return (
    <>
      <Navbar />
      <main data-closing-wave="home">
        <Hero secondaryText={null} mobilePromise="Bank-grade security" />
        <BusinessSection />
        <FlowSection />
        <ExchangeSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <StepsSection />
        <ServiceFan variant="home" />
        <ReviewsSection />
        <FAQSection />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
