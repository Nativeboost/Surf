import useNearbyArtwork from './useNearbyArtwork.js'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { cardOptions, usd, businessTopUpFee, virtualTopUpFee, physicalTopUpFee } from '../cardPlans.js'
import { enableMotion } from './homeMotion.js'
import Icon from './Icon.jsx'
import styles from './HomeSections.module.css'

const ExchangeArtwork = lazy(() => import('./ExchangeArtwork.jsx'))

function useSectionMotion(effect) {
  const sectionRef = useRef(null)
  useEffect(() => {
    const section = sectionRef.current
    if (!section || !window.ResizeObserver || !window.matchMedia) return
    const motion = enableMotion(section, effect)
    return () => motion.destroy()
  }, [effect])
  return sectionRef
}

function SectionLabel({ children }) {
  return (
    <p className={styles.sectionLabel}>
      <span className={styles.sectionLabel__dot} aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

function AuroraIntro({ children }) {
  return (
    <div className={styles.auroraIntro}>
      <div className={styles.aurora} aria-hidden="true" />
      {children}
    </div>
  )
}

function CheckMark({ circle = false }) {
  return (
    <span className={circle ? styles.checkCircle : styles.checkMark} aria-hidden="true">
      <Icon name="check" size={circle ? 13 : 15} strokeWidth={2.7} />
    </span>
  )
}

const heroSizes = '(max-width: 767px) min(90vw, 520px), (max-width: 1024px) 50vw, (max-width: 1280px) 55vw, 820px'
const dots = '/images/fast/hero-world-dots-600.webp 600w, /images/fast/hero-world-dots-900.webp 900w, /images/fast/hero-world-dots-1570.webp 1570w'
const defaultToasts = [
  { src: '/images/toast-google-ads.png', alt: 'Google Ads payment -$450.00', slot: 'tl' },
  { src: '/images/toast-top-up.png', alt: 'Top up received +5,000 USDT', slot: 'tr' },
  { src: '/images/toast-notion.png', alt: 'Notion payment -$16.00', slot: 'bl' },
  { src: '/images/toast-meta-ads.png', alt: 'Meta Ads payment -$320.00', slot: 'br' },
]

export function HeroVisual({ toasts = defaultToasts, embedded = false }) {
  return (
    <div className={embedded ? styles.hero__compositeEmbedded : styles.hero__composite} aria-hidden="true">
      <img className={styles.hero__worldDots} fetchPriority={embedded ? 'auto' : 'high'} srcSet={embedded ? undefined : dots} sizes={heroSizes} src={embedded ? '/images/hero-world-dots.png' : '/images/fast/hero-world-dots-900.webp'} alt="" />
      <img className={styles.hero__phoneFrame} srcSet={embedded ? undefined : '/images/fast/hero-phone-frame-480.webp 480w, /images/fast/hero-phone-frame-768.webp 768w, /images/fast/hero-phone-frame-1193.webp 1193w'} sizes="(max-width: 767px) 67vw, (max-width: 1024px) 39vw, 585px" src={embedded ? '/images/hero-phone-frame.png' : '/images/fast/hero-phone-frame-768.webp'} alt="" />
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
  title = 'Unlock a new level',
  joiner = 'of',
  accent = 'crypto payments',
  description = 'Surf Card is the perfect solution for Startups and Enterprise. Top up your virtual card with USDT or USDC and use it to pay for online services, AI tools, subscriptions, and advertising strategies.',
  primaryText = 'Get started',
  primaryHref = '/register',
  secondaryText = 'See how it works',
  secondaryHref = '#how-it-works',
  promises = ['No monthly fees', 'Global acceptance', 'Crypto & Fiat'],
  mobilePromise,
  mobileImageSrc,
  product = false,
  className = '',
  imageSrc = '/images/fast/hero-composition-900.webp',
  imageAlt = 'Surf Card black payment card next to a phone showing a five thousand dollar account balance',
  toasts = null,
}) {
  return (
    <section className={`${styles.hero} ${product ? styles.productHero : ''} ${className}`} aria-labelledby="hero-title">
      {toasts ? (
        <HeroVisual toasts={toasts} />
      ) : mobileImageSrc ? (
        <picture className={styles.hero__visual}>
          <source media="(max-width: 767px)" srcSet={mobileImageSrc} />
          <img fetchPriority="high" src={imageSrc} alt={imageAlt} width="785" height="462" />
        </picture>
      ) : (
        <img
          className={styles.hero__visual}
          fetchPriority="high"
          width="1536" height="1024"
          sizes={heroSizes}
          srcSet="/images/fast/hero-composition-600.webp 600w, /images/fast/hero-composition-900.webp 900w, /images/fast/hero-composition-1536.webp 1536w"
          src={imageSrc}
          alt={imageAlt}
        />
      )}
      <div className={styles.hero__content}>
        <div className={styles.hero__copy}>
          <SectionLabel>{label}</SectionLabel>
          <h1 className={styles.hero__title} id="hero-title">
            {title}{' '}<span className={styles.hero__phrase}>{joiner && <span className={styles.hero__joiner}>{joiner} </span>}{accent}</span>
          </h1>
          <p className={styles.hero__description}>{description}</p>
        </div>
        <div className={styles.hero__actions}>
          <a className={styles.hero__primaryButton} href={primaryHref}>{primaryText}</a>
          {secondaryText ? (
            <a className={styles.hero__secondaryLink} href={secondaryHref}>
              {secondaryText} <Icon name="arrow" size={18} />
            </a>
          ) : null}
        </div>
        <ul className={styles.hero__promises} aria-label="Surf Card benefits">
          {(mobilePromise ? [...promises, mobilePromise] : promises).map((promise) => (
            <li key={promise} className={promise === mobilePromise ? styles.hero__mobilePromise : undefined}>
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
    iconSrc: '/images/icons/campaign.svg',
    brandsSrc: '/images/biz-brands-ads.png',
    brandNames: 'Google, Meta, TikTok',
  },
  {
    title: 'SaaS & Subscriptions',
    description: <>Manage recurring payments with individual limits.</>,
    iconSrc: '/images/icons/recurring.svg',
    brandsSrc: '/images/biz-brands-saas.png',
    brandNames: 'Notion, Slack, Figma',
  },
  {
    title: 'Gaming & Gambling',
    description: <>Pay for Steam, bet365, PokerStars and other gaming platforms.</>,
    iconSrc: '/images/icons/gamepad.svg',
    brandsSrc: '/images/biz-brands-gaming.png',
    brandNames: 'Steam, bet365, PokerStars',
  },
  {
    title: 'AI Tools',
    description: <>Pay for ChatGPT, Claude, Midjourney and other AI services.</>,
    iconSrc: '/images/icons/ai-tools.svg',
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
      <div className={styles.featureCard__copy}>
        <h3 className={styles.featureCard__title}>{feature.title}</h3>
        <p className={styles.featureCard__description}>{feature.description}</p>
      </div>
    </article>
  )
}

function BusinessSection() {
  const sectionRef = useSectionMotion('center')
  return (
    <section ref={sectionRef} className={styles.business} id="built-for-business" aria-labelledby="business-title">
      <div className={styles.business__grid}>
        <article className={styles.business__lead}>
          <SectionLabel>Global infrastructure</SectionLabel>
          <h2 className={styles.business__title} id="business-title">
            Payment for all corporate <span>services</span> <span>and bills.</span>
          </h2>
          <p className={styles.business__description}>
            Pay for your essential business tools, subscriptions, advertising, travel, cloud services and any global bills with one card, anywhere in the world.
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
    iconSrc: '/images/icons/privacy.svg',
    title: 'Anonymous',
    description: 'Get a virtual card without paperwork. Sign up by email and start paying in minutes.',
  },
  {
    iconSrc: '/images/icons/wallet.svg',
    title: 'Hold Balance',
    description: 'Keep funds in USDT, USDC or USD and spend only when you need to. Your balance stays in one place.',
  },
  {
    iconSrc: '/images/icons/exchange.svg',
    title: 'Convert Funds',
    description: 'Top up with crypto and pay in any currency. You can make small and large top-ups.',
  },
]

function FlowSection() {
  return (
    <section className={styles.flow} aria-labelledby="flow-title">
      <AuroraIntro>
        <SectionLabel>All in one card</SectionLabel>
        <h2 className={styles.flow__title} id="flow-title">One money flow</h2>
        <p className={styles.flow__description}>
          Top up with crypto, hold your card balance and spend anywhere.
          <br />One card. One account. One wallet.
        </p>
        <ul className={styles.flow__benefits} aria-label="Card benefits">
          <li><Icon name="sparkle" size={15} />No paperwork</li>
          <li><Icon name="shield" size={15} />No bans</li>
          <li><Icon name="check" size={15} />No monthly fees</li>
        </ul>
      </AuroraIntro>
      <div className={styles.flow__cards}>
        {flowCards.map((card) => (
          <article className={styles.flowCard} key={card.title}>
            <img loading="lazy" decoding="async" className={styles.flowCard__iconImg} src={card.iconSrc} alt="" width="56" height="56" aria-hidden="true" />
            <h3 className={styles.flowCard__title}>{card.title}</h3>
            <p className={styles.flowCard__description}>{card.description}</p>
          </article>
        ))}
      </div>
    </section>
  )
}


function ExchangeSection() {
  const [artRef, nearby] = useNearbyArtwork()
  return (
    <section className={styles.exchange} id="markets" aria-labelledby="exchange-title">
      <div className={styles.exchange__copy}>
        <SectionLabel>Cross-border payments</SectionLabel>
        <h2 className={styles.exchange__title} id="exchange-title">Pay for business <span>across borders</span></h2>
        <p className={styles.exchange__description}><span>Check your billing currency and supported funding network before you start.</span>{' '}<span>Use a virtual crypto card where your merchant accepts it.</span></p>
        <ul className={styles.exchange__currencies} aria-label="Supported currencies">
          {[
            { code: 'USD', icon: '/images/USD.svg' },
            { code: 'USDT', icon: '/images/USDT.svg' },
            { code: 'USDC', icon: '/images/USDC.svg' },
          ].map((c) => (
            <li className={styles.exchange__currency} key={c.code}>
              {c.icon ? <img loading="lazy" decoding="async" className={styles.exchange__currencyIcon} src={c.icon} alt="" aria-hidden="true" /> : null}
              <span>{c.code}</span>
            </li>
          ))}
        </ul>
      </div>
      <div ref={artRef} className={styles.exchange__art} aria-hidden="true">
        <div className={styles.exchangeScene}>
          <img className={styles.hero__worldDots} srcSet={nearby ? dots : undefined} sizes={heroSizes} src={nearby ? '/images/fast/hero-world-dots-900.webp' : undefined} alt="" />
          <svg viewBox="0 0 947 557" className={styles.exchangeLayers} focusable="false">
            <ellipse cx="474" cy="278" rx="318" ry="158" fill="none" stroke="#9aaef8" strokeWidth="2" opacity=".6" />
            <ellipse cx="474" cy="278" rx="242" ry="117" fill="none" stroke="#ad96f8" opacity=".6" />
          </svg>
          {nearby && (
            <Suspense fallback={null}>
              <ExchangeArtwork className={styles.exchangeLayers} />
            </Suspense>
          )}
        </div>
      </div>
    </section>
  )
}

const comparisonRows = [
  ['shield', 'Identity verification', 'No paperwork', 'Passport and utility bill'],
  ['calendar', 'Monthly maintenance', '$0 (free)', '$5–$50 monthly'],
  ['gauge', 'Daily spending limit', 'Up to $50,000', '$1,000 – $5,000'],
  ['wallet', 'Digital wallets supported', 'Apple Pay & Google Pay', 'Limited geographically'],
  ['issueCard', 'Card issuance', 'Under 2 minutes', '7–14 business days'],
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
              <th scope="col">Feature</th>
              <th scope="col">Surf Card</th>
              <th scope="col">Standard crypto cards</th>
            </tr>
          </thead>
          <tbody>
            {comparisonRows.map(([icon, feature, surf, standard]) => (
              <tr key={feature}>
                <th scope="row">
                  <Icon className={styles.comparison__icon} name={icon} size={19} />
                  {feature}
                </th>
                <td><span className={styles.comparison__positive}><CheckMark circle />{surf}</span></td>
                <td><TableLabel>{standard}</TableLabel></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function PricingImage({ variant, title }) {
  if (variant === 'physical') {
    return <img loading="lazy" decoding="async" className={styles.pricingCard__physicalImage} src="/images/surf-business.svg" width="1579" height="996" alt="Black Surf Card Business with a silver chip and Crypto &amp; Fiat lettering" />
  }
  const src = variant === 'virtual' ? '/images/pricing-phone-1.png' : '/images/pricing-phone-2.png'
  return <img loading="lazy" decoding="async" className={styles.pricingCard__phoneImage} src={src} alt={`${title} card preview`} />
}

function PricingCard({ card }) {
  return (
    <article data-plan={card.id} className={`${styles.pricingCard} ${styles[`pricingCard--${card.id}`] ?? ''}`}>
      <div className={styles.pricingCard__visual}>
        {card.id !== 'physical' ? <img loading="lazy" decoding="async" className={styles.pricingCard__orb} src="/images/fast/pricing-gradient-orb-456.webp" alt="" /> : null}
        <PricingImage variant={card.id} title={card.title} />
      </div>
      <div className={styles.planHeading}>
        <h3 id={'plan-' + card.id} className={styles.pricingCard__title}>{card.title}</h3>
        {card.badge && (
          <span className={styles.pricingCard__badge}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M14 3C14 10.6 16.4 13 24 13C16.4 13 14 15.4 14 23C14 15.4 11.6 13 4 13C11.6 13 14 10.6 14 3Z" />
              <path d="M5 .3C5 3.87 6.13 5 9.7 5C6.13 5 5 6.13 5 9.7C5 6.13 3.87 5 .3 5C3.87 5 5 3.87 5 .3Z" />
            </svg>
            {card.badge}
          </span>
        )}
      </div>
      <p className={styles.pricingCard__description}>{card.subtitle}</p>
      <div className={styles.pricingCard__priceRow}>
        <strong className={styles.pricingCard__price}>{usd.format(card.priceUsd)}</strong>
        {card.compareUsd ? <del className={styles.pricingCard__compare}>{usd.format(card.compareUsd)}</del> : null}
        <span className={styles.pricingCard__suffix}>{card.priceNote}</span>
      </div>
      <a className={styles.pricingCard__button} role="link" aria-describedby={'plan-' + card.id}
        aria-disabled={card.id === 'physical' || undefined}
        href={card.id === 'physical' ? undefined : '/dashboard/cards'}>Get a new card</a>
      <p className={styles.pricingCard__includesTitle}>INCLUDES</p>
      <ul className={styles.pricingCard__includes}>
        {card.topUpFee && <li><CheckMark />{card.topUpFee} crypto top-up fee</li>}
        {card.features.map((item) => <li key={item}><CheckMark />{item}</li>)}
      </ul>
    </article>
  )
}

function PricingSection({ standalone = false }) {
  const sectionRef = useSectionMotion('plan-wave')
  const Heading = standalone ? 'h1' : 'h2'
  return (
    <section ref={sectionRef} className={styles.pricing} id="pricing" aria-labelledby="pricing-title">
      <img className={styles.pricing__backdrop} loading={standalone ? 'eager' : 'lazy'} fetchPriority={standalone ? 'high' : 'low'} sizes="100vw" srcSet="/images/fast/pricing-backdrop-1080.webp 1080w, /images/fast/pricing-backdrop-1920.webp 1920w, /images/fast/pricing-backdrop-3360.webp 3360w" src="/images/fast/pricing-backdrop-1920.webp" alt="" />
      <div className={styles.pricing__intro}>
        <SectionLabel>Pricing</SectionLabel>
        <Heading className={styles.pricing__title} id="pricing-title">Choose Your Card</Heading>
        <p className={styles.pricing__description}>One-time issuance fee. No hidden costs.</p>
      </div>
      <div className={styles.pricing__cards}>
        {cardOptions.map((card) => <PricingCard card={card} key={card.id} />)}
      </div>
    </section>
  )
}

const compactLabels = {
  'PHYSICAL CRYPTO CARD': 'PHYSICAL CARD',
  'Passport and utility bill': 'Passport & utility bill',
  'One-time issuance fee': 'Issuance fee',
  'Monthly maintenance fee': 'Monthly fee',
  'Apple Pay & Google Pay': 'Apple & Google Pay',
  'Global ATM withdrawals': 'ATM withdrawals',
  'In-store Tap-to-Pay': 'Tap-to-Pay',
}

function TableLabel({ children }) {
  const short = compactLabels[children]
  if (!short) return children
  return <>
    <span className={styles.fullLabel}>{children}</span>
    <span className={styles.shortLabel}>{short}</span>
  </>
}

const feeRows = [
  ['One-time issuance fee', '$49.00', '$59.00', '$450.00'],
  ['Monthly maintenance fee', '$0.00', '$0.00', '$0.00'],
  ['Crypto top-up fee', virtualTopUpFee, businessTopUpFee, physicalTopUpFee],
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
              {cardOptions.map(card => <th key={card.id} scope="col"><TableLabel>{card.title.toUpperCase()}</TableLabel></th>)}
            </tr>
          </thead>
          <tbody>
            {feeRows.map(([feature, virtual, wallet, physical]) => {
              const isFree = feature === 'Monthly maintenance fee' || feature === 'Online purchases'
              const renderCell = (val, isStrike) => {
                if (isStrike) return <><del className={styles.fees__strike}>$99.00</del> {val}</>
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
                  <th scope="row"><TableLabel>{feature}</TableLabel></th>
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
    description: 'Pay online with Flex+ or use Business to tap in stores with Apple Pay or Google Pay.',
    icon: 'globe', illustration: 'pay-anytime',
  },
]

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
          <img
            loading="lazy" decoding="async" className={styles.stepCard__widget}
            src={`/images/how-it-works/${step.illustration}.gif`}
            width="320"
            height="108"
            alt=""
          />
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
      <AuroraIntro>
        <SectionLabel>How it works</SectionLabel>
        <h2 className={styles.steps__title} id="steps-title">
          Start paying in <span className={styles.steps__number}>3</span> steps
        </h2>
        <ul className={styles.steps__benefits}>
          <li><Icon name="shield" size={15} />No KYC</li>
          <li><Icon name="sparkle" size={15} />Ready in ~2 min</li>
          <li><Icon name="globe" size={15} />Works Worldwide</li>
        </ul>
      </AuroraIntro>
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

// Restore only after the Trustpilot content has been reviewed.
function ReviewsSection() {
  if (import.meta.env.VITE_SHOW_TRUSTPILOT !== 'true') return null
  return (
    <section className={styles.reviews} id="reviews" aria-labelledby="reviews-title">
      <h2 className={styles.reviews__title} id="reviews-title">Trusted by businesses worldwide</h2>
      <div className={styles.reviews__viewport} role="region" aria-label="Customer reviews" tabIndex={0}>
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
  ['Where can I use my card?', 'Use Flex+ for online purchases. To pay in stores with Apple Pay or Google Pay, choose Business.'],
  ['Are there any monthly fees?', `No. You pay once to get your card. Crypto top-ups cost ${virtualTopUpFee} on Flex+ and ${businessTopUpFee} on Business.`],
  ['How long does it take to get my card?', 'You can usually get a virtual card in about two minutes after signing up and topping up.'],
  ['Is it safe to use Surf Card?', 'We verify your email with a one-time code when you log in. If you spot a payment you don’t recognize, you can freeze your card in the dashboard.'],
]

function FAQItem({ question, answer }) {
  const [open, setOpen] = useState(false)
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
  const [artRef, nearby] = useNearbyArtwork()
  return (
    <section ref={artRef} data-pending={!nearby || undefined} className={styles.cta} aria-label="Get a Surf Card">
      <div className={styles.cta__box}>
        <div className={styles.cta__panel}>
          <h2 className={styles.cta__title}>Ready to get your Surf Card?</h2>
          <div className={styles.cta__actions}>
            <a className={styles.cta__primaryButton} href="/register">Get a Surf Card</a>
            <a className={styles.cta__plansButton} href="/pricing">See plans</a>
          </div>
        </div>

      </div>
    </section>
  )
}

export { Hero, BusinessSection, FlowSection, ExchangeSection, ComparisonSection, PricingSection, FeesSection, StepsSection, ReviewsSection, FAQSection, CTASection }
