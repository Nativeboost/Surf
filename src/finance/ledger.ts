import { isTopUp, quoteTopUp, tariffs, usdtCents, type PaymentPurpose } from './top-up';
export type Transaction = {
  reference: string;
  merchant?: string;
  amountUsdCents: string;
  kind: string;
  entryStatus: string;
};
export type Funding = {
  reference: string;
  amountUsdCents: string;
  entryStatus: string;
  transactions: Transaction[];
};
export type Conversion = {
  reference: string;
  grossUsdCents: string;
  feeUsdCents: string;
  netUsdCents: string;
  entryStatus: string;
  fundings: Funding[];
};
export type Pool = {
  documentId: string;
  poolRef: string;
  network: string;
  asset: string;
  publicAddress?: string;
  active: boolean;
  rotationEnabled: boolean;
};
export type Deposit = {
  id: number;
  createdAt: string;
  detectedAt?: string;
  txHash: string;
  asset: string;
  network: string;
  toAddress: string;
  amount: string;
  networkFeeUsdCents?: string | null;
  valueUsdCents?: string | null;
  entryStatus: string;
  order?: { orderRef: string };
  paymentAddress?: { treasuryWallet?: { poolRef: string } };
  paymentPurpose?: PaymentPurpose | null;
  topUpFeeBps?: number | null;
  conversions: Conversion[];
};
export const columns = {
  deposits: ['Дата (UTC)', 'TX', 'Актив', 'Сеть', 'Сумма', 'USD', 'Назначение', 'Статус', 'Заказ'],
  conversions: [
    'TX',
    'Продукт',
    'Поступление, USD',
    'Тариф, %',
    'Комиссия клиента, USD',
    'На карту по тарифу, USD',
    'Себестоимость, USD',
    'Всего провайдеру, USD',
    'Доля Surf, USD',
    'Зачислено, USD',
    'Результат',
  ],
  wallets: ['Пул', 'Актив', 'Сеть', 'Публичный адрес', 'Статус', 'Ротация', 'Поступило, USD'],
  transactions: ['Операция', 'Зачисление', 'Продавец', 'Тип', 'USD', 'Статус'],
  reconciliation: [
    'TX',
    'Заказ',
    'Назначение',
    'Оценка, USD',
    'Расход сети, USD',
    'На карту по тарифу, USD',
    'Зачислено по журналу, USD',
    'Результат',
  ],
};
export type Section = keyof typeof columns;
export type Row = { cells: string[]; status: string; search?: string };
export const usd = (n: bigint) => (n / 100n).toString() + '.' + (n % 100n).toString().padStart(2, '0');
const sum = (items: string[]) => items.reduce((total, item) => total + BigInt(item), 0n);

export function inspect(d: Deposit) {
  const settled = d.conversions.filter((c) => c.entryStatus === 'settled');
  const funded = d.conversions.flatMap((c) => c.fundings.filter((f) => f.entryStatus === 'credited'));
  const net = sum(settled.map((c) => c.netUsdCents)),
    grossSettledFees = sum(settled.map((c) => c.feeUsdCents));
  const credited = sum(funded.map((f) => f.amountUsdCents));
  const gross = sum(settled.map((c) => c.grossUsdCents));
  const recordedValue = d.valueUsdCents == null ? null : BigInt(d.valueUsdCents);
  const topUp = isTopUp(d.paymentPurpose);
  const nominal = d.asset === 'USDT' ? usdtCents(d.amount) : null;
  const value = topUp ? nominal : (recordedValue ?? (d.paymentPurpose === 'card_purchase' ? nominal : null));
  const networkFee = BigInt(d.networkFeeUsdCents ?? 0);
  const quote =
    isTopUp(d.paymentPurpose) &&
    d.asset === 'USDT' &&
    value !== null &&
    d.topUpFeeBps != null &&
    Number.isInteger(d.topUpFeeBps) &&
    d.topUpFeeBps >= tariffs[d.paymentPurpose].costBps &&
    d.topUpFeeBps <= 9999
      ? quoteTopUp(value, d.topUpFeeBps, tariffs[d.paymentPurpose].costBps)
      : null;
  const inconsistent =
    (d.entryStatus !== 'confirmed' && (settled.length > 0 || funded.length > 0)) ||
    settled.some((c) => BigInt(c.grossUsdCents) !== BigInt(c.netUsdCents) + BigInt(c.feeUsdCents)) ||
    d.conversions.some((c) => {
      const paid = c.fundings.filter((f) => f.entryStatus === 'credited');
      return (
        paid.length > 0 &&
        (c.entryStatus !== 'settled' || sum(paid.map((f) => f.amountUsdCents)) > BigInt(c.netUsdCents))
      );
    }) ||
    (value !== null && gross > value) ||
    (topUp && (d.asset !== 'USDT' || (recordedValue !== null && recordedValue !== value))) ||
    (topUp && value !== null && !quote) ||
    (quote !== null &&
      (credited > quote.card ||
        (gross === value && (net !== quote.card || grossSettledFees !== quote.fee)))) ||
    (d.paymentPurpose === 'card_purchase' && (settled.length > 0 || funded.length > 0));
  const failed =
    ['review', 'rejected'].includes(d.entryStatus) ||
    d.conversions.some(
      (c) => c.entryStatus === 'failed' || c.fundings.some((f) => f.entryStatus === 'failed')
    );
  const matches =
    value !== null && settled.length > 0 && funded.length > 0 && gross === value && credited === net;
  const state =
    inconsistent || failed
      ? 'review'
      : !d.paymentPurpose
        ? 'unclassified'
        : value === null
          ? 'unvalued'
          : d.entryStatus === 'confirmed' && (d.paymentPurpose === 'card_purchase' || matches)
            ? 'matched'
            : 'pending';
  return {
    net,
    networkFee,
    quote,
    credited,
    value,
    state,
    converted: settled.length > 0,
    funded: funded.length > 0,
  };
}
