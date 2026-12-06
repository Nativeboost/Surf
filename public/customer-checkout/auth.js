'use strict';
const api = 'https://api.surf.cards/api/auth/email-code/';
const requestForm = document.getElementById('request');
const verifyForm = document.getElementById('verify');
const dialog = document.querySelector('.dialog');
const emailInput = document.getElementById('email');
const codeInput = document.getElementById('code');
const codeActions = document.getElementById('code-actions');
const emailOptions = document.getElementById('email-options');
const sendButton = requestForm.querySelector('button');
const loginButton = verifyForm.querySelector('button');
const change = document.getElementById('change');
const resend = document.getElementById('resend');
const message = document.getElementById('message');
const slots = [...document.querySelectorAll('.slots span')];
const params = new URLSearchParams(location.search);
const signup = params.get('intent') === 'signup';
const destinations = new Map([['dashboard', '/dashboard'], ['cards', '/dashboard/cards'], ['lab', '/dashboard/payment-lab']]);
const nextTarget = destinations.has(params.get('next')) ? params.get('next') : 'dashboard';
const next = destinations.get(nextTarget);
const pendingKey = signup ? 'surf.email-code.signup.v1' : 'surf.email-code.pending.v1';
const emailTitle = signup ? 'Create your Surf Card account' : 'Log in to Surf Card';
const submitLabel = signup ? 'Create account' : 'Log in';
const switchIntent = document.getElementById('switch-intent');
switchIntent.textContent = signup ? 'Already have an account? Log in' : 'New here? Sign up';
switchIntent.href = signup ? '/dashboard/email-code?next=' + nextTarget : '/register?next=' + nextTarget;
document.getElementById('password-login').hidden = signup;
let pending;
let busy = false;
let enabled = false;
let timer;

function notice(text = '', error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
}
function remember(value) {
  pending = value;
  try {
    if (value) sessionStorage.setItem(pendingKey, JSON.stringify(value));
    else sessionStorage.removeItem(pendingKey);
  } catch { /* The current tab can complete sign-in without storage. */ }
}
function controls() {
  clearTimeout(timer);
  sendButton.disabled = !enabled || busy;
  loginButton.disabled = busy || !pending || pending.expires <= Date.now();
  change.disabled = busy;
  const delay = (pending?.retryAt || 0) - Date.now();
  resend.disabled = busy || delay > 0;
  resend.hidden = delay > 0;
  const untilExpiry = (pending?.expires || 0) - Date.now();
  const wake = [delay, untilExpiry].filter(ms => ms > 0);
  if (wake.length) timer = setTimeout(controls, Math.min(...wake) + 25);
  if (!busy && pending && untilExpiry <= 0 && !verifyForm.hidden) {
    notice('This code has expired. Select Resend code to get a new one.', true);
  }
}
function setBusy(value, form) {
  busy = value;
  requestForm.setAttribute('aria-busy', String(value && form === requestForm));
  verifyForm.setAttribute('aria-busy', String(value && form === verifyForm));
  sendButton.textContent = value && form === requestForm ? 'Sending…' : 'Continue';
  loginButton.textContent = value && form === verifyForm ? (signup ? 'Creating account…' : 'Logging in…') : submitLabel;
  controls();
}
function paintCode() {
  const digits = codeInput.value;
  const active = Math.min(codeInput.selectionStart ?? digits.length, 5);
  slots.forEach((slot, i) => {
    slot.textContent = digits[i] || '';
    slot.classList.toggle('current', active === i);
  });
}
codeInput.addEventListener('input', () => {
  const clean = codeInput.value.replace(/\D/g, '').slice(0, 6);
  if (codeInput.value !== clean) codeInput.value = clean;
  codeInput.removeAttribute('aria-invalid');
  notice();
  paintCode();
});
for (const event of ['focus', 'select', 'keyup']) codeInput.addEventListener(event, paintCode);
codeInput.addEventListener('click', (e) => {
  if (!e.detail || !codeInput.value.length) return;
  const index = slots.findIndex(s => e.clientX <= s.getBoundingClientRect().right);
  const caret = Math.min(index < 0 ? 6 : index, codeInput.value.length);
  codeInput.setSelectionRange(caret, caret);
  paintCode();
});
codeInput.addEventListener('paste', (e) => {
  const text = e.clipboardData?.getData('text') || '';
  const digits = text.replace(/[\s-]+/g, '');
  if (!/^\d{6}$/.test(digits)) return;
  e.preventDefault();
  codeInput.value = digits;
  codeInput.dispatchEvent(new Event('input'));
});
function step(verify) {
  requestForm.hidden = verify;
  emailOptions.hidden = verify;
  verifyForm.hidden = !verify;
  codeActions.hidden = !verify;
  dialog.classList.toggle('code-step', verify);
  const title = verify ? (signup ? 'Verify your email' : 'Enter the code') : emailTitle;
  document.title = title;
  document.getElementById('heading').textContent = title;
  loginButton.textContent = submitLabel;
  document.getElementById('hint').textContent = verify
    ? 'Enter the 6-digit code from your email.'
    : (signup ? 'We’ll email you a code to create your account.' : 'We’ll send a one-time code to your email.');
  notice();
  codeInput.value = '';
  codeInput.removeAttribute('aria-invalid');
  (verify ? codeInput : emailInput).focus({ preventScroll: true });
  paintCode();
  controls();
}
async function call(action, data) {
  const response = await fetch(api + action, {
    method: 'POST', credentials: 'include', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json().catch(() => ({}));
  if (response.ok) return result;
  const reasons = {
    incorrect_code: 'These digits do not match. Check your email and try again.',
    request_new_code: 'This code has expired or has already been used. Select Resend code.',
    registration_unavailable: 'Your email was verified. Registration is temporarily paused.',
    account_unavailable: 'Your email was verified. Use your original sign-in method or contact Surf support.',
  };
  const err = new Error(reasons[result.code] || (response.status === 429
    ? 'Too many requests. Please wait before trying again.'
    : 'Sign-in is temporarily unavailable. Please try again.'));
  err.reason = result.code;
  throw err;
}

async function send() {
  if (busy || !enabled) return;
  const form = requestForm.hidden ? verifyForm : requestForm;
  const email = emailInput.value.trim().toLowerCase();
  setBusy(true, requestForm);
  notice('Sending your sign-in code…');
  try {
    const result = await call('request', { email });
    remember({ email, challenge: result.challenge, expires: result.expiresAt, retryAt: result.retryAt });
    step(true);
    if (result.sent === false) notice('Use the code already sent to ' + email + '.');
  } catch (err) {
    notice(err.message || 'Email is unavailable. Please try again.', true);
    if (form === requestForm) emailInput.focus();
  } finally { setBusy(false); }
}
requestForm.addEventListener('submit', e => { e.preventDefault(); send(); });
resend.addEventListener('click', send);
change.addEventListener('click', () => { if (!busy) { remember(null); step(false); } });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !busy) location.assign('/');
});

verifyForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || !pending || !verifyForm.reportValidity()) return;
  setBusy(true, verifyForm);
  notice('Verifying your code…');
  try {
    const verified = await call('verify', { email: pending.email, challenge: pending.challenge, code: codeInput.value });
    notice('Opening your dashboard…');
    const refreshed = await fetch('https://api.surf.cards/api/auth/refresh', {
      method: 'POST', credentials: 'include', cache: 'no-store',
      headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    if (!refreshed.ok) throw Error('Your email was verified, but your session could not be restored. Allow cookies for Surf Card and request a new code.');
    const session = await refreshed.json();
    const profile = await fetch('https://api.surf.cards/api/users/me', {
      credentials: 'include', cache: 'no-store', headers: { Authorization: 'Bearer ' + session.jwt },
    });
    if (!profile.ok || 'surf-account-' + (await profile.json()).id !== verified.customerId) {
      throw Error('Your account session could not be verified. Request a new code.');
    }
    remember(null);
    location.replace(next);
  } catch (err) {
    setBusy(false);
    notice(err.message, true);
    if (err.reason === 'incorrect_code') {
      codeInput.setAttribute('aria-invalid', 'true');
      codeInput.focus();
      codeInput.select();
    }
    if (err.reason === 'request_new_code') {
      pending.retryAt = 0;
      resend.disabled = false;
      resend.hidden = false;
      resend.focus();
    }
  }
});
try {
  const saved = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
  if (saved && /^[a-f0-9]{48}$/.test(saved.challenge) && saved.expires > Date.now()) {
    pending = saved;
    emailInput.value = saved.email;
  }
} catch {}
step(Boolean(pending));
fetch(api + 'status', { cache: 'no-store' })
  .then(r => r.ok ? r.json() : Promise.reject())
  .then(data => {
    enabled = data.enabled === true && (!signup || data.emailSignup === true);
    controls();
    if (!enabled) notice(signup ? 'Registration is temporarily unavailable. Please try again later.' : 'Email sign-in is unavailable. Use your existing password or try again later.', true);
  }).catch(() => notice('Could not reach Surf Card. Reload this page to try again.', true));
