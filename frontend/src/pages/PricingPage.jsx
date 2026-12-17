import Navbar from '../components/Navbar.jsx'
import Footer from '../components/Footer.jsx'
import { PricingSection, FeesSection, CTASection } from '../components/HomeSections.jsx'
import ThingsToKnow from '../components/ThingsToKnow.jsx'

export default function PricingPage() {
  return (
    <>
      <Navbar variant="white" />
      <main>
        <PricingSection standalone />
        <FeesSection />
        <ThingsToKnow />
        <CTASection />
      </main>
      <Footer reviewsHref="/#reviews" />
    </>
  )
}
