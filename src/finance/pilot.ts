// The email comes from the authenticated account, never the invoice request.
export function pilotPrice(product: { pilotCustomerEmail?: unknown; pilotPriceUsd?: unknown }, email: string) {
  const target = product.pilotCustomerEmail;
  if (typeof target !== 'string' || !email || target.trim().toLowerCase() !== email.toLowerCase()) return null;
  const price = product.pilotPriceUsd;
  return (typeof price === 'string' || typeof price === 'number') &&
    /^\d+(?:\.\d{1,2})?$/.test(String(price)) && Number(price) > 0 && Number(price) <= 21474836.47
    ? price : null;
}
