// Public prices are also used in design previews. Checkout always uses the account catalog.
export const virtualTopUpBps = 300
export const businessTopUpBps = 350
export const businessTopUpFee = `${businessTopUpBps / 100}%`
export const virtualTopUpFee = `${virtualTopUpBps / 100}%`

export const physicalTopUpFee = '3.5%'

export const cardOptions = [
  {
    id: 'virtual',
    slug: 'virtual-card',
    title: 'Flex+',
    subtitle: 'For online payments',
    topUpFee: virtualTopUpFee,
    priceNote: '/ one-time',
    variant: 'light',
    priceUsd: 49.90,
    features: [
      'No monthly fees',
      'Accept local payments',
      'Lifetime validity',
      'Works online worldwide',
      'Instant global activation',
      'Unlimited products',
      'One-time issuance fee',
    ],
  },
  {
    id: 'wallet',
    slug: 'apple-google-pay',
    title: 'Business',
    subtitle: 'Apple Pay & Google Pay',
    badge: 'Most popular',
    topUpFee: businessTopUpFee,
    priceNote: '/ one-time',
    variant: 'purple',
    priceUsd: 59,
    compareUsd: 99,
    features: [
      'No monthly fees',
      'Accept local payments',
      'Apple Pay & Google Pay',
      'Tap-to-Pay in stores',
      'Lifetime validity',
      'Unlimited products',
      'One-time issuance fee',
    ],
  },
  {
    id: 'physical',
    topUpFee: physicalTopUpFee,
    title: 'Physical Crypto Card',
    subtitle: 'Premium metal card for everyday spend',
    priceNote: '/ Coming soon',
    variant: 'dark',
    priceUsd: 450,
    features: [
      'No monthly fees',
      'Accept local payments',
      'Worldwide delivery included',
      'Global ATM cash withdrawals',
      'Physical in-store payments',
      'Premium support',
      'One-time issuance fee',
    ],
  },
]

export const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
