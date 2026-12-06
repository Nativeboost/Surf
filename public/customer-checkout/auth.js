'use strict';
const api = 'https://api.surf.cards/api/auth/email-code/';
const requestForm = document.querySelector('#request'),
  verifyForm = document.querySelector('#verify');
const message = document.querySelector('#message'),
  resend = document.querySelector('#resend');
let challenge,
  email,
  available = false,
  timer;
const next =
  new URLSearchParams(location.search).get('next') === 'dashboard'
    ? '/dashboard'
    : '/dashboard/payment-lab';
const pendingKey = 'surf.email-code.pending.v1';
function codeForm() {
  requestForm.hidden = true;
  verifyForm.hidden = false;
  verifyForm.elements.code.focus();
  message.textContent = 'Enter the code sent to ' + email + '.';
}
function restoreCode() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(pendingKey) || 'null');
    if (
      saved &&
      /^[a-f0-9]{48}$/.test(saved.challenge) &&
      Number(saved.expires) > Date.now()
    ) {
      email = saved.email;
      challenge = saved.challenge;
      requestForm.elements.email.value = email;
      codeForm();
    }
  } catch {}
}
async function call(path, data) {
  const response = await fetch(api + path, {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  if (!response.ok)
    throw Error(
      response.status === 429
        ? 'Too many requests. Please wait before trying again.'
        : response.status === 401
          ? 'The code is incorrect or has expired.'
          : 'Email sign-in is unavailable. Try again or use your existing login.',
    );
  return response.json();
}
async function send() {
  const button = requestForm.querySelector('button');
  button.disabled = true;
  resend.disabled = true;
  try {
    email = requestForm.elements.email.value.trim().toLowerCase();
    const result = await call('request', { email });
    challenge = result.challenge;
    sessionStorage.setItem(
      pendingKey,
      JSON.stringify({ email, challenge, expires: Date.now() + 600000 }),
    );
    codeForm();
    verifyForm.elements.code.value = '';
    verifyForm.elements.code.focus();
    message.textContent = 'Enter the code sent to ' + email + '.';
    clearTimeout(timer);
    timer = setTimeout(() => {
      resend.disabled = false;
    }, 60000);
  } catch (e) {
    message.textContent = e.message;
    resend.disabled = false;
  } finally {
    button.disabled = !available;
  }
}
requestForm.onsubmit = (e) => {
  e.preventDefault();
  if (available) send();
};
resend.onclick = send;
document.querySelector('#change').onclick = () => {
  clearTimeout(timer);
  verifyForm.hidden = true;
  requestForm.hidden = false;
  challenge = null;
  sessionStorage.removeItem(pendingKey);
  message.textContent = '';
  requestForm.elements.email.focus();
};
verifyForm.onsubmit = async (e) => {
  e.preventDefault();
  const button = verifyForm.querySelector('button');
  button.disabled = true;
  try {
    const verified = await call('verify', {
      email,
      challenge,
      code: verifyForm.elements.code.value,
    });
    sessionStorage.removeItem(pendingKey);
    const refreshed = await fetch('https://api.surf.cards/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!refreshed.ok)
      throw Error(
        'Your email was verified, but the browser could not restore your session. Allow cookies for Surf Card and request a new code.',
      );
    const session = await refreshed.json();
    const profile = await fetch('https://api.surf.cards/api/users/me', {
      credentials: 'include',
      cache: 'no-store',
      headers: { Authorization: 'Bearer ' + session.jwt },
    });
    if (
      !profile.ok ||
      'surf-account-' + (await profile.json()).id !== verified.customerId
    )
      throw Error(
        'Your account session could not be verified. Please request a new code.',
      );
    location.replace(next);
  } catch (err) {
    message.textContent = err.message;
    button.disabled = false;
  }
};
fetch(api + 'status', { cache: 'no-store' })
  .then((r) => (r.ok ? r.json() : null))
  .then((data) => {
    available = data?.enabled === true;
    requestForm.querySelector('button').disabled = !available;
    message.textContent = available
      ? challenge
        ? 'Enter the code sent to ' + email + '.'
        : ''
      : 'Email codes are not available yet. Use your existing login below.';
  })
  .catch(() => {
    message.textContent =
      'Could not reach the sign-in service. Try again or use your existing login.';
  });

restoreCode();
