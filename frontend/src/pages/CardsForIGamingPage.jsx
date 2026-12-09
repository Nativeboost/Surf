import { useState } from 'react'
import styles from './CardsForIGamingPage.module.css'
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

// Logo centers in the 840px-wide design export, before scaling for Retina.
const gamingLogos = [
  ['PlayStation',148,73], ['Twitch',214,60], ['Riot Games',284,49],
  ['bet365',352,38], ['PokerStars',422,31], ['Steam',492,38],
  ['Epic Games',565,45], ['Discord',632,52], ['Roblox',698,64],
  ['Nintendo',138,130], ['EA',211,126], ['Battle.net',283,112],
  ['FACEIT',352,105], ['Ubisoft',422,100], ['Rockstar Games',492,103],
  ['Unity',565,110], ['Telegram',632,119], ['X',701,130],
]

function GamingFan() {
  const [selected, setSelected] = useState(null)
  return (
    <section id="supported-sites" className={styles.fan} aria-label="Gaming platforms"
      onKeyDown={event => { if (event.key === 'Escape') setSelected(null) }}>
      {gamingLogos.map(([name, x, y], index) => {
        const column = index % 9 - 4
        const offset = selected === null || Math.floor(index / 9) !== Math.floor(selected / 9)
          ? 0 : Math.sign(index - selected) * 8
        return (
          <button key={name} type="button" aria-label={name} aria-pressed={selected === index}
            className={styles.tile} onClick={() => setSelected(selected === index ? null : index)}
            style={{ '--arc': Math.abs(column) ** 1.6 * 2 + 'px', '--angle': column * 1.6 + 'deg',
              '--spread': offset + 'px', '--logo-x': (23 - x) + 'px', '--logo-y': (23 - y) + 'px' }}>
            <span aria-hidden="true" className={styles.logo} />
          </button>
        )
      })}
    </section>
  )
}

export default function CardsForIGamingPage() {
  return (
    <>
      <Navbar />
      <main>
        <Hero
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
        <GamingFan />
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
