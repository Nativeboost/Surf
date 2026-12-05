# Surf Card — Cloudflare / Strapi deployment plan

Status: **prepared in GitHub, not deployed**. No Cloudflare account API is connected. No DNS or Access policies were changed.

## Findings (5 Dec 2026)
- The [Nativeboost/Surf](https://github.com/Nativeboost/Surf) repository contains a Strapi 5.64.0 TypeScript backend, **not the Surf Card React frontend**. No Cloudflare Workers/Pages production deployment manifests appear in its main directory.
- Public historic DNS data suggested `vercel-dns.com` for `surf.cards` and `surf.financial` in September 2026. Current authoritative DNS, current host origin and Cloudflare zone status **remain unverified**.
- Treat `cms.surf.cards` as a **proposed hostname**, not a live DNS record.

## Proposed separation

| Hostname | Role | Cloudflare policy |
|---|---|---|
| `surf.cards` | Existing frontend (leave untouched) | Existing site policy |
| `cms.surf.cards` | Strapi administration and staging Content Manager | Cloudflare Access, allow named staff identities only |
| `hooks.surf.cards` | Future incoming Tatum notifications (not yet built) | Separate route; verify HMAC/signature and on-chain data server-side |
| `api.surf.cards` | Future customer API (not yet built) | Separate origin/policy; authenticated per-user |

Do **not** simply bypass Access on `cms.surf.cards/api/`; this risks exposing generic Strapi content APIs. Tatum webhooks are not ready and should not yet be published.

## Prerequisites
1. In Cloudflare, establish who operates authoritative DNS for `surf.cards`. If it is not Cloudflare, do not migrate nameservers without auditing all A/AAAA/CNAME/MX/TXT and mail records. A Cloudflare account does not imply the `surf.cards` DNS zone is already active there.
2. Provision a VPS or managed container host with Docker Compose and a persistent disk. Strapi runs as Node.js app; Cloudflare Workers/Pages are **not** a drop-in host for the current Strapi Docker application.
3. Back up and rotate any exposed account credentials. Generate secrets in the hosting environment; never send them through chat, logs, PRs or issue comments.
4. Choose a managed PostgreSQL instance or retain the Compose PostgreSQL 16 volume with daily encrypted offsite backups.

## Secure setup with a remotely managed Tunnel
1. Create a Cloudflare **Access self-hosted application** for `cms.surf.cards`. Add an Allow policy for specific staff identities and enforce MFA. Verify deny-by-default. Restrict access to all paths on the hostname, not only `/admin`, until custom routes are isolated.
2. In Cloudflare Zero Trust, create a remotely managed Tunnel named `surf-strapi-staging`. Add public hostname `cms.surf.cards` with service URL `http://strapi:1337`. If the zone is Cloudflare-managed, Cloudflare can create the DNS route; otherwise follow the DNS zone prerequisites before publishing.
3. On the Docker host copy `.env.example` to `.env`, generate all independent Strapi secrets and DB credentials, set `PUBLIC_URL=https://cms.surf.cards` and `TRUST_PROXY=true`.
4. Add `CF_TUNNEL_TOKEN` only to the host's secret store or untracked `.env`, never commit it to GitHub.
5. On the host run:
   ```bash
   docker compose -f compose.yaml -f compose.cloudflare.yaml config >/dev/null
   docker compose -f compose.yaml -f compose.cloudflare.yaml up -d --build
   docker compose -f compose.yaml -f compose.cloudflare.yaml ps
   ```
6. Access `https://cms.surf.cards/admin` after the Tunnel reports healthy and Access identity verification is enforced. Initial Strapi Super Admin must be created here; GitHub account credentials are unrelated.
7. Verify TLS, Strapi session cookies, host/proxy headers, admin sign-in/out, role permissions, no public database port, backup/restore, health/restart, and request logs.

## Acceptance criteria
- `cms.surf.cards` redirects unauthenticated staff to Cloudflare Access, never directly to Strapi.
- Authorized staff can open Strapi admin under HTTPS and see five Content Manager collections.
- Access to payment addresses, orders and webhook events is restricted to approved admin roles. No public CRUD API is exposed.
- `surf.cards` frontend retains its existing DNS and deployment unchanged.
- PostgreSQL and media survive app container restart; restore is tested.
- Tatum webhook and real crypto payment handling **remain disabled** until the dedicated payment-verification module and security controls are implemented.

## Official documentation
- Cloudflare Tunnel: https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/
- Cloudflare Access for self-hosted apps: https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/
- Cloudflare published application routing: https://developers.cloudflare.com/tunnel/concepts/routing/
- Strapi deployment: https://docs.strapi.io/cms/deployment
