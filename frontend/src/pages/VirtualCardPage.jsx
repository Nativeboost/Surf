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

export default function VirtualCardPage() {
  return (
    <>
      <Navbar />
      <main data-closing-wave="virtual">
        <Hero
          product
          label="VIRTUAL CARDS"
          title="Flex+ for"
          joiner=""
          accent="online payments"
          description="Get your Flex+ virtual card in minutes. Top it up with USDT, USDC or BTC and pay online anywhere in the world."
          primaryText="Get Flex+"
          primaryHref="/register"
          secondaryText={null}
          promises={['Faster payouts', 'Bank-grade security', 'Crypto & Fiat']}
          toasts={[
            { src: '/images/toast-google-ads.png', alt: 'Google Ads payment -$450.00', slot: 'tl' },
            { src: '/images/toast-top-up.png', alt: 'Top up received +5,000 USDT', slot: 'tr' },
            { src: '/images/toast-notion.png', alt: 'Notion payment -$16.00', slot: 'bl' },
            { src: '/images/toast-meta-ads.png', alt: 'Meta Ads payment -$320.00', slot: 'br' },
          ]}
        />
        <FlowSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <StepsSection />
        <ServiceFan variant="virtual" id="supported-services" />
        <ReviewsSection />
        <FAQSection />
        <GuidesSection />
        <CTASection />
      </main>
      <Footer />
    </>
  )
}
