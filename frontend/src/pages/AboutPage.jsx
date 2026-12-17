import Navbar from '../components/Navbar.jsx'
import Footer from '../components/Footer.jsx'
import ThingsToKnow from '../components/ThingsToKnow.jsx'
import { FlowSection, ComparisonSection, PricingSection, FeesSection, CTASection } from '../components/HomeSections.jsx'
import styles from './AboutPage.module.css'

export default function AboutPage() {
  return (
    <div className={styles.page}>
      <Navbar />
      <main>
        <section className={styles.intro}>
          <h1>Surf Card makes your life<br className={styles.tabletBreak} /> easier by making<br className={styles.tabletBreak} /> cryptocurrency payments <span>simple and straightforward.</span></h1>
        </section>
        <FlowSection />
        <ComparisonSection />
        <PricingSection />
        <FeesSection />
        <ThingsToKnow />
        <CTASection />
      </main>
      <Footer reviewsHref="/#reviews" />
    </div>
  )
}
