import { highlightPlan } from './planHighlight.js'
import { useEffect, useRef, useState } from 'react'
import Icon from './Icon.jsx'
import styles from './HomeSections.module.css'

function SectionLabel({ children }) {
  return (
    <p className={styles.sectionLabel}>
      <span className={styles.sectionLabel__dot} aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

function CheckMark({ circle = false }) {
  return (
    <span className={circle ? styles.checkCircle : styles.checkMark} aria-hidden="true">
      <Icon name="check" size={circle ? 13 : 15} strokeWidth={2.7} />
    </span>
  )
}

const defaultToasts = [
  { src: '/images/toast-google-ads.png', alt: 'Google Ads payment -$450.00', slot: 'tl' },
  { src: '/images/toast-top-up.png', alt: 'Top up received +5,000 USDT', slot: 'tr' },
  { src: '/images/toast-notion.png', alt: 'Notion payment -$16.00', slot: 'bl' },
  { src: '/images/toast-meta-ads.png', alt: 'Meta Ads payment -$320.00', slot: 'br' },
]

export function HeroVisual({ toasts = defaultToasts, embedded = false }) {
  return (
    <div className={embedded ? styles.hero__compositeEmbedded : styles.hero__composite} aria-hidden="true">
      <img className={styles.hero__worldDots} src="/images/hero-world-dots.png" alt="" />
      <img className={styles.hero__phoneFrame} src="/images/hero-phone-frame.png" alt="" />
      {toasts.map((toast) => (
        <img
          key={toast.slot}
          className={`${styles.hero__toast} ${styles[`hero__toast--${toast.slot}`]}`}
          src={toast.src}
          alt={toast.alt}
        />
      ))}
    </div>
  )
}

function Hero({
  label = 'Crypto cards',
  title = <>Unlock a new level of <span>crypto payments</span></>,
  description = 'Surf Card is the perfect solution for Startups and Enterprise. Top up your virtual card with USDT or USDC and use it to pay for online services, AI tools, subscriptions, and advertising strategies.',
  primaryText = 'Get started',
  primaryHref = '/register',
  secondaryText = 'See how it works',
  secondaryHref = '#how-it-works',
  promises = ['No monthly fees', 'Global acceptance', 'Crypto & Fiat'],
  imageSrc = '/images/hero-composition.png',
  imageAlt = 'Surf Card black payment card next to a phone showing a five thousand dollar account balance',
  toasts = null,
}) {
  return (
    <section className={styles.hero} aria-labelledby="hero-title">
      {toasts ? (
        <HeroVisual toasts={toasts} />
      ) : (
        <img
          className={styles.hero__visual}
          src={imageSrc}
          alt={imageAlt}
        />
      )}
      <div className={styles.hero__content}>
        <SectionLabel>{label}</SectionLabel>
        <h1 className={styles.hero__title} id="hero-title">
          {title}
        </h1>
        <p className={styles.hero__description}>
          {description}
        </p>
        <div className={styles.hero__actions}>
          <a className={styles.hero__primaryButton} href={primaryHref}>{primaryText}</a>
          {secondaryText ? (
            <a className={styles.hero__secondaryLink} href={secondaryHref}>
              {secondaryText} <Icon name="arrow" size={18} />
            </a>
          ) : null}
        </div>
        <ul className={styles.hero__promises} aria-label="Surf Card benefits">
          {promises.map((promise) => (
            <li key={promise}>
              <span className={styles.hero__promiseIcon}><Icon name="check" size={12} strokeWidth={3} /></span>
              {promise}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const featureData = [
  {
    title: 'Marketing & Ads',
    description: <>Separate cards for Google, Meta, TikTok and more.</>,
    iconSrc: '/images/flow-icon-4.png',
    brandsSrc: '/images/biz-brands-ads.png',
    brandNames: 'Google, Meta, TikTok',
  },
  {
    title: 'SaaS & Subscriptions',
    description: <>Manage recurring payments with individual limits.</>,
    iconSrc: '/images/flow-icon-3.png',
    brandsSrc: '/images/biz-brands-saas.png',
    brandNames: 'Notion, Slack, Figma',
  },
  {
    title: 'Gaming & Gambling',
    description: <>Pay for Steam, bet365, PokerStars and other gaming platforms.</>,
    iconSrc: '/images/flow-icon-2.png',
    brandsSrc: '/images/biz-brands-gaming.png',
    brandNames: 'Steam, bet365, PokerStars',
  },
  {
    title: 'AI Tools',
    description: <>Pay for ChatGPT, Claude, Midjourney and other AI services.</>,
    iconSrc: '/images/flow-icon-1.png',
    brandsSrc: '/images/biz-brands-ai.png',
    brandNames: 'ChatGPT, Claude, Midjourney',
  },
]

function FeatureCard({ feature }) {
  return (
    <article className={styles.featureCard}>
      <div className={styles.featureCard__topRow}>
        <img className={styles.featureCard__iconImg} src={feature.iconSrc} alt="" width="56" height="56" />
        <img className={styles.featureCard__brandsImg} src={feature.brandsSrc} alt={feature.brandNames} height="56" />
      </div>
      <div>
        <h3 className={styles.featureCard__title}>{feature.title}</h3>
        <p className={styles.featureCard__description}>{feature.description}</p>
      </div>
    </article>
  )
}

function BusinessSection() {
  return (
    <section className={styles.business} id="built-for-business" aria-labelledby="business-title">
      <div className={styles.business__grid}>
        <article className={styles.business__lead}>
          <SectionLabel>Built for your business</SectionLabel>
          <h2 className={styles.business__title} id="business-title">
            Payment for all corporate <span>services</span> <span>and bills.</span>
          </h2>
          <p className={styles.business__description}>
            Pay for your essential business tools, subscriptions, advertising, travel, cloud services and any global bills — with one card, anywhere in the world.
          </p>
        </article>
        <div className={styles.business__featureGrid}>
          {featureData.map((feature) => <FeatureCard feature={feature} key={feature.title} />)}
        </div>
      </div>
    </section>
  )
}

const flowCards = [
  {
    iconSrc: '/images/corporate-icon-3.png',
    title: 'Anonymous',
    description: <>Get a virtual card without paperwork. Sign up by email and start paying <strong>in minutes.</strong></>,
  },
  {
    iconSrc: '/images/corporate-icon-2.png',
    title: 'Hold Balance',
    description: <>Keep funds in <strong>USDT, USDC or USD</strong> and <strong>spend only</strong> when you need to. Your balance stays in one place.</>,
  },
  {
    iconSrc: '/images/corporate-icon-1.png',
    title: 'Convert Funds',
    description: <><strong>Top up with crypto</strong> and pay in any currency. You can make <strong>small and large top-ups.</strong></>,
  },
]

function FlowSection() {
  return (
    <section className={styles.flow} aria-labelledby="flow-title">
      <div className={styles.flow__intro}>
        <SectionLabel>All in one card</SectionLabel>
        <h2 className={styles.flow__title} id="flow-title">One money flow</h2>
        <p className={styles.flow__description}>
          <strong>Top up with crypto</strong>, hold the balance and spend anywhere.<br />One card. One account. One wallet.
        </p>
        <ul className={styles.flow__benefits} aria-label="Card benefits">
          <li><Icon name="sparkle" size={15} />No KYC</li>
          <li><Icon name="shield" size={15} />No bans</li>
          <li><Icon name="check" size={15} />No monthly fees</li>
        </ul>
      </div>
      <div className={styles.flow__cards}>
        {flowCards.map((card) => (
          <article className={styles.flowCard} key={card.title}>
            <img className={styles.flowCard__iconImg} src={card.iconSrc} alt="" width="56" height="56" aria-hidden="true" />
            <h3 className={styles.flowCard__title}>{card.title}</h3>
            <p className={styles.flowCard__description}>{card.description}</p>
          </article>
        ))}
      </div>
    </section>
  )
}


function ExchangeSection() {
  return (
    <section className={styles.exchange} id="markets" aria-labelledby="exchange-title">
      <div className={styles.exchange__copy}>
        <SectionLabel>Cross-border payments</SectionLabel>
        <h2 className={styles.exchange__title} id="exchange-title">Pay for business <span>across borders</span></h2>
        <p className={styles.exchange__description}><span>Use a virtual crypto card where your merchant accepts it.</span>{' '}<span>Check your billing currency and supported funding network before you start.</span></p>
        <ul className={styles.exchange__currencies} aria-label="Supported currencies">
          {[
            { code: 'USD', icon: '/images/USD.png' },
            { code: 'USDT', icon: '/images/USDT.png' },
            { code: 'USDC', icon: '/images/USDC.png' },
            { code: 'And more', icon: null },
          ].map((c) => (
            <li className={styles.exchange__currency} key={c.code}>
              {c.icon ? <img className={styles.exchange__currencyIcon} src={c.icon} alt="" aria-hidden="true" /> : null}
              <span>{c.code}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.exchange__art} aria-hidden="true">
        <HeroVisual />
      </div>
    </section>
  )
}

const comparisonRows = [
  ['Identity verification', 'No KYC required (instant)', 'Passport and utility bill'],
  ['Monthly maintenance', '$0 (free)', '$2 – $5 monthly'],
  ['Daily spending limit', 'Up to $50,000 / day', '$1,000 – $5,000 / day'],
  ['Digital wallets supported', 'Apple Pay & Google Pay', 'Limited geographically'],
  ['Card issuance', 'Instant (under 2 minutes)', '7–14 business days'],
]

function ComparisonSection() {
  return (
    <section className={styles.comparison} aria-labelledby="comparison-title">
      <SectionLabel>Features</SectionLabel>
      <h2 className={styles.comparison__title} id="comparison-title">Switch to predictability</h2>
      <div className={styles.comparison__tableWrap}>
        <table className={styles.comparison__table}>
          <thead>
            <tr>
              <th scope="col">FEATURE</th>
              <th scope="col">SURF CARD</th>
              <th scope="col">STANDARD CRYPTO CARDS</th>
            </tr>
          </thead>
          <tbody>
            {comparisonRows.map(([feature, surf, standard]) => (
              <tr key={feature}>
                <th scope="row">{feature}</th>
                <td><span className={styles.comparison__positive}><CheckMark circle />{surf}</span></td>
                <td>{standard}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const pricingCards = [
  {
    title: 'Virtual Card',
    description: 'For online payments',
    price: '$49.00',
    suffix: '/ one-time',
    variant: 'virtual',
    includes: ['No monthly fees', 'Accept local payments', 'Lifetime validity', 'Works online worldwide', 'Instant global activation', 'Unlimited products', 'One-time issuance fee'],
  },
  {
    title: 'Apple & Google Pay',
    description: 'For in-store and mobile payments',
    badge: 'Most popular',
    price: '$59.00',
    compare: '$99.00',
    suffix: '/ one-time',
    variant: 'wallet',
    includes: ['No monthly fees', 'Accept local payments', 'Apple Pay & Google Pay', 'Tap-to-Pay in stores', 'Lifetime validity', 'Unlimited products', 'One-time issuance fee'],
  },
  {
    title: 'Physical Crypto Card',
    description: 'Premium metal card for everyday spend',
    price: '$450.00',
    suffix: 'Coming soon',
    variant: 'physical',
    includes: ['No commissions', 'Accept local payments', 'Worldwide delivery included', 'Global ATM cash withdrawals', 'Physical in-store payments', 'One-time issuance fee'],
  },
]

function PricingImage({ variant, title }) {
  if (variant === 'physical') {
    return <img className={styles.pricingCard__physicalImage} src="/images/pricing-physical.png" alt="Black Surf Card physical payment card" />
  }
  const src = variant === 'virtual' ? '/images/pricing-phone-1.png' : '/images/pricing-phone-2.png'
  return <img className={styles.pricingCard__phoneImage} src={src} alt={`${title} mobile wallet preview`} />
}

function PricingCard({ card }) {
  return (
    <article onPointerMove={highlightPlan} className={`${styles.pricingCard} ${styles[`pricingCard--${card.variant}`]}`}>
      <div className={styles.pricingCard__visual}>
        {card.variant !== 'physical' ? <img className={styles.pricingCard__orb} src="/images/pricing-gradient-orb.png" alt="" /> : null}
        <PricingImage variant={card.variant} title={card.title} />
      </div>
      <h3 id={'plan-' + card.variant} className={styles.pricingCard__title}>{card.title}</h3>
      <p className={styles.pricingCard__description}>{card.description}</p>
      {card.badge ? (
        <span className={styles.pricingCard__badge}>{card.badge}</span>
      ) : (
        <span className={styles.pricingCard__badgeSpacer} aria-hidden="true" />
      )}
      <div className={styles.pricingCard__priceRow}>
        <strong className={styles.pricingCard__price}>{card.price}</strong>
        {card.compare ? <del className={styles.pricingCard__compare}>{card.compare}</del> : null}
        <span className={styles.pricingCard__suffix}>{card.suffix}</span>
      </div>
      <a className={styles.pricingCard__button} role="link" aria-describedby={'plan-' + card.variant}
        aria-disabled={card.variant === 'physical' || undefined}
        href={card.variant === 'physical' ? undefined : '/dashboard/cards'}>Get a new card</a>
      <p className={styles.pricingCard__includesTitle}>INCLUDES</p>
      <ul className={styles.pricingCard__includes}>
        {card.includes.map((item) => <li key={item}><CheckMark />{item}</li>)}
      </ul>
    </article>
  )
}

function PricingSection() {
  return (
    <section className={styles.pricing} id="pricing" aria-labelledby="pricing-title">
      <img className={styles.pricing__backdrop} src="/images/pricing-backdrop.png" alt="" />
      <div className={styles.pricing__intro}>
        <SectionLabel>Pricing</SectionLabel>
        <h2 className={styles.pricing__title} id="pricing-title">Choose Your Card</h2>
        <p className={styles.pricing__description}>One-time issuance fee. No hidden costs.</p>
      </div>
      <div className={styles.pricing__cards}>
        {pricingCards.map((card) => <PricingCard card={card} key={card.title} />)}
      </div>
    </section>
  )
}

const feeRows = [
  ['One-time issuance fee', '$49.00', '$99.00  $59.00', '$450.00'],
  ['Monthly maintenance fee', '$0.00', '$0.00', '$0.00'],
  ['Crypto top-up fee', '3%', '3%', '3%'],
  ['Online purchases', '$0.00', '$0.00', '$0.00'],
  ['Card validity', 'Lifetime', 'Lifetime', 'Lifetime'],
  ['Apple Pay & Google Pay', '—', '✓', '✓'],
  ['Global ATM withdrawals', '—', '—', '✓'],
  ['In-store Tap-to-Pay', '—', '✓', '✓'],
]

function FeesSection() {
  return (
    <section className={styles.fees} id="fees" aria-labelledby="fees-title">
      <SectionLabel>Fees</SectionLabel>
      <h2 className={styles.fees__title} id="fees-title">Details and Terms</h2>
      <div className={styles.fees__tableWrap}>
        <table className={styles.fees__table}>
          <thead>
            <tr>
              <th scope="col">FEATURES</th>
              <th scope="col">VIRTUAL CARD</th>
              <th scope="col">APPLE &amp; GOOGLE PAY</th>
              <th scope="col">PHYSICAL CRYPTO CARD</th>
            </tr>
          </thead>
          <tbody>
            {feeRows.map(([feature, virtual, wallet, physical]) => {
              const isFree = feature === 'Monthly maintenance fee' || feature === 'Online purchases'
              const renderCell = (val, isStrike) => {
                if (isStrike) return <><del className={styles.fees__strike}>$99.00</del> $59.00</>
                if (val === '✓') {
                  return (
                    <span className={styles.fees__check} aria-label="Included">
                      <Icon name="check" size={12} strokeWidth={2.5} />
                    </span>
                  )
                }
                if (val === '—') return <span className={styles.fees__dash}>—</span>
                return val
              }
              return (
                <tr key={feature}>
                  <th scope="row">{feature}</th>
                  <td className={isFree ? styles.fees__free : ''}>{renderCell(virtual, false)}</td>
                  <td className={isFree ? styles.fees__free : ''}>{renderCell(wallet, feature === 'One-time issuance fee')}</td>
                  <td className={isFree ? styles.fees__free : ''}>{renderCell(physical, false)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const steps = [
  {
    number: '01', title: 'Create Account',
    description: 'Sign up with just an email. Quick online registration in under 2 minutes.',
    icon: 'card', illustration: 'create-account',
  },
  {
    number: '02', title: 'Top Up Crypto',
    description: 'Send USDT, ETH, BTC to your secure wallet address generated in the dashboard.',
    icon: 'wallet', illustration: 'top-up-crypto',
  },
  {
    number: '03', title: 'Pay Anytime & Anywhere',
    description: 'Your crypto is converted to fiat instantly at checkout. Add to Apple Pay and tap.',
    icon: 'globe', illustration: 'pay-anytime',
  },
]

function StepIllustration({ step }) {
  const frame = useRef(null)
  const video = useRef(null)
  const [visible, setVisible] = useState(false)
  const [enabled, setEnabled] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [useGif, setUseGif] = useState(false)
  const asset = `/images/how-it-works/${step.illustration}`
  const animate = visible && enabled
  const action = enabled ? 'Pause' : 'Play'

  useEffect(() => {
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = event => setEnabled(!event.matches)
    preference.addEventListener('change', onChange)
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(frame.current)
    return () => {
      observer.disconnect()
      preference.removeEventListener('change', onChange)
    }
  }, [])

  useEffect(() => {
    if (!animate || useGif) return
    let current = true
    video.current.play().catch(() => {
      if (current) setUseGif(true)
    })
    return () => { current = false }
  }, [animate, useGif])

  return (
    <button type="button" ref={frame} className={styles.stepCard__widget}
      aria-label={`${action} animation: ${step.title}`} onClick={() => setEnabled(!enabled)}>
      {animate && !useGif ? (
        <video ref={video} src={asset + '.mp4'} poster={asset + '.webp'} width="320" height="108"
          muted loop playsInline aria-hidden="true" onError={() => setUseGif(true)} />
      ) : (
        <img src={asset + (animate ? '.gif' : '.webp')} width="320" height="108" loading="lazy" alt="" />
      )}
      <span className={styles.stepCard__playback} data-paused={!enabled} aria-hidden="true">
        {enabled ? 'Ⅱ' : '▶'}
      </span>
    </button>
  )
}

function StepCard({ step, showArrow }) {
  return (
    <>
      <article className={styles.stepCard}>
        <span className={styles.stepCard__icon}><Icon name={step.icon} size={22} /></span>
        <div className={styles.stepCard__copy}>
          <h3>{step.title}</h3>
          <p>{step.description}</p>
        </div>
        <div className={styles.stepCard__right}>
          <StepIllustration step={step} />
          <span className={styles.stepCard__number}>{step.number}</span>
        </div>
      </article>
      {showArrow ? (
        <div className={styles.steps__connector} aria-hidden="true">
          <span>↓</span>
        </div>
      ) : null}
    </>
  )
}

function StepsSection() {
  return (
    <section className={styles.steps} id="how-it-works" aria-labelledby="steps-title">
      <SectionLabel>How it works</SectionLabel>
      <h2 className={styles.steps__title} id="steps-title">
        Start paying in <span className={styles.steps__number}>3</span> steps
      </h2>
      <ul className={styles.steps__benefits}>
        <li><Icon name="shield" size={15} />No KYC</li>
        <li><Icon name="sparkle" size={15} />Ready in ~2 min</li>
        <li><Icon name="globe" size={15} />Works Worldwide</li>
      </ul>
      <div className={styles.steps__list}>
        {steps.map((step, index) => (
          <StepCard step={step} key={step.number} showArrow={index < steps.length - 1} />
        ))}
      </div>
    </section>
  )
}

const brands = [
  { name: 'B.', mark: 'B.', type: 'billing' },
  { name: 'Netflix', mark: 'N', type: 'netflix' },
  { name: 'bet365', mark: 'bet365', type: 'bet365' },
  { name: 'Gmail', mark: 'M', type: 'gmail' },
  { name: 'Canva', mark: 'Canva', type: 'canva' },
  { name: 'Slack', mark: '✣', type: 'slack' },
  { name: 'Steam', mark: '◉', type: 'steam' },
  { name: 'Telegram', mark: '➤', type: 'telegram' },
  { name: 'Figma', mark: '●', type: 'figma' },
  { name: 'ChatGPT', mark: '◌', type: 'openai' },
  { name: 'Asana', mark: '●', type: 'asana' },
  { name: 'Airbnb', mark: 'A', type: 'airbnb' },
  { name: 'AWS', mark: 'aws', type: 'aws' },
  { name: 'Dropbox', mark: '◆', type: 'dropbox' },
  { name: 'Notion', mark: 'N', type: 'notion' },
  { name: 'Claude', mark: '✳', type: 'claude' },
  { name: 'Atlassian', mark: '◆', type: 'atlassian' },
  { name: 'Wise', mark: '◒', type: 'wise' },
]

function BrandStrip({
  src = '/images/services-arc.png',
  alt = 'Supported services including Netflix, bet365, Gmail, Canva, Slack, Steam, Telegram, Figma, ChatGPT, Airbnb, AWS, Dropbox, Notion, Claude, and Atlassian',
}) {
  return (
    <section className={styles.brandStrip} aria-label="Supported services">
      <img
        className={styles.brandStrip__arc}
        src={src}
        alt={alt}
      />
    </section>
  )
}

const reviews = [
  { name: 'James O.', date: 'Oct 24, 2026', title: 'A business account that gets crypto', copy: 'Opening the account took two days. Separate cards for ad spend work flawlessly.' },
  { name: 'Aylin D.', date: 'Oct 19, 2026', title: 'Great OTC desk', copy: 'Converted a large ticket at a fair rate with no slippage. Very professional team.' },
  { name: 'Tomás R.', date: 'Oct 15, 2026', title: 'Simple and fast', copy: 'Multi-currency balances and instant top-ups. Exactly what our agency needed.' },
  { name: 'Priya S.', date: 'Oct 11, 2026', title: 'Reliable for payroll', copy: 'We pay contractors in 30 countries every month without surprises.' },
  { name: 'Daniel W.', date: 'Oct 7, 2026', title: 'Clear fees, clean dashboard', copy: 'Transparent pricing and a dashboard my finance team actually likes.' },
  { name: 'Leo M.', date: 'Oct 4, 2026', title: 'Made global spending simple', copy: 'Fast cards, clear limits and support that always gets back to us.' },
]

function TrustpilotStars({ count = 5 }) {
  return (
    <span className={styles.trustStars} aria-label={`${count} out of 5 stars`}>
      {Array.from({ length: count }).map((_, index) => (
        <span className={styles.trustStars__box} key={index} aria-hidden="true">★</span>
      ))}
    </span>
  )
}

function ReviewCard({ review }) {
  return (
    <article className={styles.reviewCard}>
      <div className={styles.reviewCard__meta}>
        <div>
          <p className={styles.reviewCard__author}>{review.name}</p>
          <span className={styles.reviewCard__date}>{review.date}</span>
        </div>
        <div className={styles.reviewCard__trustpilot}>
          <span className={styles.reviewCard__trustIcon} aria-hidden="true">★</span>
          <span>Trustpilot</span>
        </div>
      </div>
      <div className={styles.reviewCard__stars}>
        <TrustpilotStars />
      </div>
      <h3 className={styles.reviewCard__title}>{review.title}</h3>
      <p className={styles.reviewCard__copy}>{review.copy}</p>
    </article>
  )
}

function ReviewsSection() {
  return (
    <section className={styles.reviews} aria-labelledby="reviews-title">
      <h2 className={styles.reviews__title} id="reviews-title">Trusted by businesses worldwide</h2>
      <div className={styles.reviews__viewport}>
        <div className={styles.reviews__track}>
          {reviews.slice(0, 5).map((review) => <ReviewCard review={review} key={review.name} />)}
        </div>
      </div>
      <p className={styles.reviews__rating}>
        <strong className={styles.reviews__ratingLabel}>Excellent</strong>
        <TrustpilotStars />
        <span className={styles.reviews__ratingCount}>4.8 out of 5 based on 312 reviews</span>
        <span className={styles.reviews__trustpilot}>
          <span className={styles.reviewCard__trustIcon} aria-hidden="true">★</span> Trustpilot
        </span>
      </p>
    </section>
  )
}

const faqItems = [
  ['What is Surf Card?', <>Surf Card is a payment card you can <strong>top up with crypto</strong> and use for everyday payments.</>],
  ['Which cryptocurrencies are supported?', 'You can top up with USDT, USDC, BTC and ETH. Check the supported networks in your dashboard before sending.'],
  ['Where can I use my card?', 'Use your virtual card online wherever card payments are accepted. Choose Apple & Google Pay to pay in stores with your phone.'],
  ['Are there any monthly fees?', 'No. There’s a one-time fee to issue your card. Crypto top-ups have a separate fee.'],
  ['How long does it take to get my card?', 'You can usually get a virtual card in about two minutes after signing up and topping up.'],
  ['Is it safe to use Surf Card?', 'We verify your email with a one-time code when you log in. If you spot a payment you don’t recognize, you can freeze your card in the dashboard.'],
]

function FAQItem({ question, answer }) {
  const [open, setOpen] = useState(true)
  const answerId = `faq-${question.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  return (
    <div className={styles.faqItem}>
      <h3 className={styles.faqItem__heading}>
        <button
          className={styles.faqItem__toggle}
          type="button"
          aria-expanded={open}
          aria-controls={answerId}
          onClick={() => setOpen((value) => !value)}
        >
          <span>{question}</span>
          <span className={styles.faqItem__indicator}><Icon name={open ? 'minus' : 'plus'} size={15} strokeWidth={2} /></span>
        </button>
      </h3>
      <div className={styles.faqItem__answerWrap} id={answerId} hidden={!open}>
        <p className={styles.faqItem__answer}>{answer}</p>
      </div>
    </div>
  )
}

function FAQSection() {
  return (
    <section className={styles.faq} id="faq" aria-labelledby="faq-title">
      <SectionLabel>FAQ</SectionLabel>
      <h2 className={styles.faq__title} id="faq-title">Frequently Asked Questions</h2>
      <div className={styles.faq__list}>
        {faqItems.map(([question, answer]) => <FAQItem key={question} question={question} answer={answer} />)}
      </div>
    </section>
  )
}

function CTASection() {
  return (
    <section className={styles.cta} aria-label="Get a Surf Card">
      <div className={styles.cta__box}>
        <div className={styles.cta__desktopPanel}>
          <h2 className={styles.cta__desktopTitle}>Ready to get your Surf Card?</h2>
          <div className={styles.cta__actions}>
            <a className={styles.cta__primaryButton} href="/register">Get a Surf Card</a>
            <a className={styles.cta__plansButton} href="/pricing">See plans</a>
          </div>
        </div>
        <div className={styles.cta__mobilePanel}>
          <h2 className={styles.cta__mobileTitle}>Ready to simplify your business payments?</h2>
          <a className={styles.cta__mobileButton} href="/register">Get Cards <Icon name="arrow" size={17} /></a>
        </div>
        <img className={styles.cta__sphere} src="/images/cta-sphere.png" alt="" aria-hidden="true" />
        <img className={styles.cta__cards} src="/images/cta-cards-overlay.png" alt="Surf Card black and blue business cards" />
      </div>
    </section>
  )
}

export { Hero, BusinessSection, FlowSection, ExchangeSection, ComparisonSection, PricingSection, FeesSection, StepsSection, BrandStrip, ReviewsSection, FAQSection, CTASection }
