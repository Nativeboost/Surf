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
  conversions: Conversion[];
};
export const columns = {
  deposits: ['Дата (UTC)', 'TX', 'Актив', 'Сеть', 'Сумма', 'USD', 'Статус', 'Заказ'],
  conversions: [
    'Операция',
    'TX поступления',
    'До комиссии, USD',
    'Комиссия, USD',
    'Итого, USD',
    'Статус',
  ],
  wallets: ['Пул', 'Актив', 'Сеть', 'Публичный адрес', 'Статус', 'Ротация', 'Поступило, USD'],
  transactions: ['Операция', 'Зачисление', 'Продавец', 'Тип', 'USD', 'Статус'],
  reconciliation: [
    'TX',
    'Заказ',
    'Оценка, USD',
    'Комиссии, USD',
    'После обмена, USD',
    'Зачислено, USD',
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
    fees = sum(settled.map((c) => c.feeUsdCents));
  const credited = sum(funded.map((f) => f.amountUsdCents));
  const gross = sum(settled.map((c) => c.grossUsdCents));
  const value = d.valueUsdCents == null ? null : BigInt(d.valueUsdCents);
  const networkFee = BigInt(d.networkFeeUsdCents ?? 0);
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
    (value !== null && gross + networkFee > value);
  const failed =
    ['review', 'rejected'].includes(d.entryStatus) ||
    d.conversions.some(
      (c) => c.entryStatus === 'failed' || c.fundings.some((f) => f.entryStatus === 'failed')
    );
  const matches =
    value !== null &&
    settled.length > 0 &&
    funded.length > 0 &&
    gross + networkFee === value &&
    credited === net;
  const state =
    inconsistent || failed ? 'review' : matches ? 'matched' : value === null ? 'unvalued' : 'pending';
  return {
    net,
    fees: fees + networkFee,
    credited,
    value,
    state,
    converted: settled.length > 0,
    funded: funded.length > 0,
  };
}
