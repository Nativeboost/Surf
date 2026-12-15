import { useEffect, useRef } from 'react'
import { enableMotion } from '../components/homeMotion.js'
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
  const main = useRef(null)

  useEffect(() => {
    const root = main.current
    if (!window.ResizeObserver || !window.matchMedia) return
    const services = enableMotion(root.querySelector('#built-for-business'), 'center')
    const pricing = enableMotion(root.querySelector('#pricing'), 'plan-wave')
    return () => {
      services.destroy()
      pricing.destroy()
    }
  }, [])

  return (
    <>
      <Navbar />
      <main ref={main}>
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
