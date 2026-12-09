import { useState } from 'react'
import styles from './CardsForIGamingPage.module.css'
import strip from '../components/HomeSections.module.css'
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
  // The desktop and phone artwork each has its own arrangement.
  function crop(x,y,size,w,h) {
    return {left:(x-size/2)/w*100+'%',top:(y-size/2)/h*100+'%',width:size/w*100+'%',height:size/h*100+'%',
      '--size':w/size*100+'% '+h/size*100+'%', '--position':(x-size/2)/(w-size)*100+'% '+(y-size/2)/(h-size)*100+'%'}
  }
  const tiles = phone => gamingLogos.map(([name,x,y],index) => {
    const col=index%4, row=Math.floor(index/4)
    const rect=phone ? crop([58,149,240,331][row===4?col+1:col],[60,149,235,323,410][row],82,390,471) : crop(x,y,60,840,171.5)
    const columns=phone?4:9
    const spread=selected!==null && Math.floor(index/columns)===Math.floor(selected/columns)?Math.sign(index-selected)*4:0
    return <button key={name} type="button" className={styles.tile} aria-label={name} aria-pressed={selected===index}
      data-shift={spread!==0 || undefined} style={{...rect,'--shift':spread+'px'}}
      onClick={()=>setSelected(selected===index?null:index)}><span /></button>
  })
  return <section id="supported-sites" className={strip.brandStrip} aria-label="Gaming platforms"
    onKeyDown={event=>{if(event.key==='Escape')setSelected(null)}}>
    {[false,true].map(phone=><div key={String(phone)} className={strip.brandStrip__arc+' '+(phone?styles.phoneFan:styles.desktopFan)}>
      <img src={phone?'/images/services-mobile-igaming.webp':'/images/services-arc-igaming.png'} width={phone?390:3360} height={phone?471:686} alt="" />
      {tiles(phone)}
    </div>)}
  </section>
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
