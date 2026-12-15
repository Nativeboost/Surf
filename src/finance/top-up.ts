// The versioned purpose is stored on the receipt so later tariffs can be added without repricing it.
export const paymentLabels = {
  card_purchase: 'Оплата карты',
  virtual_top_up_v1: 'Top up · Virtual Card',
  apple_google_top_up_v1: 'Top up · Apple & Google Pay',
} as const;
export type PaymentPurpose = keyof typeof paymentLabels;

// Retail price for new virtual card top-ups. Issuer costs stay product-specific.
export const DEFAULT_TOP_UP_BPS = 350;
export const DEFAULT_TOP_UP_PERCENT = DEFAULT_TOP_UP_BPS / 100;

export const tariffs = {
  virtual_top_up_v1: { slug: 'virtual-card', product: 'virtual', costBps: 150 },
  apple_google_top_up_v1: { slug: 'apple-google-pay', product: 'apple_google_pay', costBps: 200 },
} as const;

export function isTopUp(purpose?: PaymentPurpose | null): purpose is keyof typeof tariffs {
  return purpose === 'virtual_top_up_v1' || purpose === 'apple_google_top_up_v1';
}

// Round the customer fee and supplier cost half-up once per receipt. The residual belongs to Surf.
export function quoteTopUp(gross: bigint, retailBps: number, providerBps: number) {
  if (
    gross < 0n ||
    !Number.isInteger(retailBps) ||
    !Number.isInteger(providerBps) ||
    providerBps < 0 ||
    retailBps < providerBps ||
    retailBps > 9999
  )
    throw new RangeError('Invalid top-up tariff');
  const charge = (bps: number) => (gross * BigInt(bps) + 5000n) / 10000n;
  const fee = charge(retailBps);
  const cost = charge(providerBps);
  const card = gross - fee;
  return { gross, fee, cost, card, margin: fee - cost, issuer: card + cost };
}

export function usdtCents(amount: string) {
  const text = String(amount);
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const [whole, fraction = ''] = text.split('.');
  return (
    BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, '0').slice(0, 2)) +
    (Number(fraction[2] ?? 0) >= 5 ? 1n : 0n)
  );
}
