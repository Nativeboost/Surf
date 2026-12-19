// Keep only display-safe fields. Customer references are issuer IDs, never
// account links. Do not derive a suffix from a full PAN or store a raw payload.
type Fields = Record<string, unknown>;
function decimal(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const s = String(value);
  return /^(0|[1-9]\d{0,11})(\.\d{1,8})?$/.test(s) ? s : null;
}
function currency(value: unknown) {
  if (typeof value !== 'string') return null;
  const unit = value.toUpperCase();
  if (['USDTTRC20', 'USDTERC20', 'USDTBEP20'].includes(unit)) return 'USDT';
  return /^[A-Z]{3,6}$/.test(unit) ? unit : null;
}
export function displayFields(fields?: Fields) {
  const {
    amount,
    currency: unit,
    fee,
    feeCurrency,
    customer,
    last4,
    status,
  } = fields ?? {};
  const code = currency(unit);
  const feeCode = currency(feeCurrency);
  return {
    amount: code ? decimal(amount) : null,
    currency: code,
    fee: feeCode ? decimal(fee) : null,
    feeCurrency: feeCode,
    customer:
      typeof customer === 'string' &&
      /^(cust|cus|client|customer)_[a-zA-Z0-9_-]{1,32}$/.test(customer) &&
      !/\d{12}/.test(customer)
        ? customer
        : null,
    last4: typeof last4 === 'string' && /^\d{4}$/.test(last4) ? last4 : null,
    status:
      typeof status === 'string' &&
      ['pending', 'success', 'failed', 'reversed'].includes(status)
        ? status
        : null,
  };
}

export function noticeFields(type: string, data: Fields) {
  const payment = type === 'payment.confirmed' && data.amount_paid != null;
  const usd = !payment && data.amount_usd != null;
  const unit = payment ? data.pay_currency : usd ? 'USD' : data.currency;
  const fields = displayFields({
    amount: payment ? data.amount_paid : usd ? data.amount_usd : data.amount,
    currency: unit,
    fee: data.fee_usd ?? data.fee,
    feeCurrency:
      data.fee_usd != null ? 'USD' : (data.fee_currency ?? data.currency),
    customer: data.customer_id,
    last4: data.last4,
    status: type === 'card.transaction' ? data.status : null,
  });
  return Object.values(fields).some((v) => v !== null)
    ? { journal: fields }
    : {};
}
