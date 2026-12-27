import { createHash } from 'node:crypto';

// An operator may explicitly select the existing Live pair for one Business
// invitation. The mask only identifies the key. Signed IZIPAY requests still
// authenticate it. Never return actual credentials or the private pins here.
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const shared = 'IZIPAY_FLEX_PILOT';
const dedicated = 'IZIPAY_FLEX_ISSUE';

export function businessKeyStatus() {
  const pin = process.env.SURF_IZIPAY_BUSINESS_KEY_PIN;
  const parts = /^v1:([0-9a-f]{64}):([0-9a-f]{64})$/.exec(pin ?? '');
  const token = process.env.IZIPAY_FLEX_PILOT_KEY ?? '';
  const secret = process.env.IZIPAY_FLEX_PILOT_SIGNING_SECRET ?? '';
  const subject = process.env.SURF_BUSINESS_PILOT_SUBJECT ?? '';
  const email = process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() ?? '';
  const keyMaskMatches = !!parts && /^izpk_live_[A-Za-z0-9_-]{16,}$/.test(token) &&
    digest(token.slice(0,18) + '...' + token.slice(-4)) === parts[1];
  const keyOwnerMatches = !!parts && /^surf-account-[1-9]\d*$/.test(subject) &&
    /^[^@\s]+@[^@\s]+$/.test(email) && digest(subject + '\n' + email) === parts[2];
  const businessKeyBound = keyMaskMatches && keyOwnerMatches && /^izps_\S+$/.test(secret) &&
    process.env.IZIPAY_FLEX_ISSUE_KEY === undefined &&
    process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET === undefined;
  return { keyMaskMatches, keyOwnerMatches, businessKeyBound };
}

export function paidKeySource() {
  if (process.env.SURF_IZIPAY_BUSINESS_KEY_PIN !== undefined)
    return businessKeyStatus().businessKeyBound ? shared : null;
  return /^izpk_live_\S+$/.test(process.env.IZIPAY_FLEX_ISSUE_KEY ?? '') &&
    process.env.IZIPAY_FLEX_ISSUE_SIGNING_SECRET?.trim() ? dedicated : null;
}

// Also enforce scope on stored orders, background jobs and card reads.
// Changing a pin cannot confer access to another owner's existing orders.
export function paidKeyAllows(product: unknown, subject: unknown, email: unknown) {
  if (process.env.SURF_IZIPAY_BUSINESS_KEY_PIN === undefined) return true;
  return product === 'apple-google-pay' && subject === process.env.SURF_BUSINESS_PILOT_SUBJECT &&
    email === process.env.SURF_BUSINESS_PILOT_EMAIL?.toLowerCase() && paidKeySource() === shared;
}
