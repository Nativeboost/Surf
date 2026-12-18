# Customer two-factor authentication

Use Settings → Two-factor authentication. The Dashboard menu links to this
panel. Setup requires a signed-in verified local customer, a separate emailed
security code, saving eight one-use recovery codes, and a valid authenticator
code. The QR code is generated locally. Setup expires after ten minutes.
Enabling or disabling protection invalidates all customer sessions.

After email verification an enrolled account gets a five-minute challenge,
without an access token or refresh cookie. A new challenge replaces the
previous one. Only a valid unused TOTP (30-second step, ±1 step drift) or a
single-use recovery code can finish sign-in. Five failures lock verification
for 15 minutes. The password flow directs enrolled users to email login.
Disabling requires the authenticated session, a fresh email code and TOTP or
a recovery code. The old email-only checkout client cannot complete this flow.
Use the current storefront.

Before rollout, confirm email sign-in is enabled, clock sync is working,
and the identity API has a stable random ENCRYPTION_KEY of at least 32 bytes.
Keep this secret in the server secret store and back it up separately. Never
replace it without re-encrypting existing factors. The server encrypts TOTP
seeds with AES-GCM using a per-customer key and hashes recovery codes.
Avoid logging request and response bodies. There is no support bypass if a
customer loses both the authenticator and all recovery codes.

Deploy and verify the new storefront before enabling enrollment on the
identity API. Test the real email sender with an approved internal account.
Do not roll back to email-only authentication while any factors are enabled.
Verify that Strapi preserves server session metadata on refresh after upgrades.
Run npm run build, node tests/customer-checkout.cjs and the frontend release
smoke suite before release.
