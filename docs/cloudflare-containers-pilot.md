# Cloudflare Containers pilot for Surf Strapi

Workers Builds tracks `feature/surf-wallet-mvp` in `Nativeboost/Surf`. The build root is `/cloudflare` and the deploy command is `npm run deploy`. The target is `surf-strapi-cms` with the custom domain `cms.surf.cards`. Check the latest Cloudflare deployment and authenticated `/admin` response for live status.

## Current baseline
- `Nativeboost/Surf` contains Strapi 5.64.0 and 5 early content-type schemas.
- The existing Compose-based deployment is in `compose.yaml`.
- This optional Cloudflare pilot lives in `cloudflare/worker.ts` + `wrangler.jsonc` and uses the same Strapi `Dockerfile`.
- Worker dependencies are locked separately in `cloudflare/package-lock.json`. Run `npm ci --prefix cloudflare` and `npm run check --prefix cloudflare` on a Docker-enabled host.

## Decision
Cloudflare D1 is not a supported Strapi database driver. Use an **external managed PostgreSQL database** with SSL and backup, ideally geographically close to the Strapi Container. Container disk is ephemeral and must not store the database.

Use R2 with an appropriate Strapi-compatible upload provider for media; the repository's existing local upload storage is **not persistent** on Containers. This is a prerequisite for production asset uploads.

A Cloudflare Container may go idle and stop. Strapi's internal cron or recurring blockchain monitoring should **not** be used for guaranteed payment processing here. Implement scheduled/reconciled payment monitoring in a separate always-scheduled Worker/queue, with idempotency and external database transaction handling. The CMS itself must never hold wallet seed phrases or private keys.

## Launch checklist
1. Verify `surf.cards` Cloudflare zone has **Active** status (presence in dashboard alone is insufficient).
2. Provision independent managed PostgreSQL and configure `DATABASE_URL` with TLS, backups and credentials from a secret manager.
3. Integrate Strapi upload provider with R2 before storing real media files.
4. Verify that the PR image and Worker checks pass.
5. Configure **Cloudflare Access self-hosted application** for `cms.surf.cards/*`, deny by default, allow named admins only and require MFA.
6. Add HTTPS custom domain to the Worker *after* Access verification; `workers_dev=false` is set deliberately. Confirm no bypass paths, preview domains, or DNS records expose the service.
7. Set secrets **in Cloudflare**, not in source control. Required: `DATABASE_URL`, `APP_KEYS`, `ADMIN_JWT_SECRET`, `API_TOKEN_SALT`, `TRANSFER_TOKEN_SALT`, `JWT_SECRET`, `ENCRYPTION_KEY`. Different random values; rotate any leaked credentials.
8. Build and deploy from reviewed branch, observe logs, check `/admin`, initialize a separate Strapi admin account, and test five collections.
9. Verify restart persistence (PostgreSQL), media durability (R2), DB recovery, and permissions preventing public access to financial models.
10. Keep live crypto-payment monitoring and card activation **disabled** until wallet key custody, monitoring, financial event ingestion and issuer API are independently verified.

## Risk notes
- The current Dockerfile installs `pg@8.16.3` temporarily after `npm ci`; move it into locked dependencies before production.
- The staging Worker seeds the three sandbox products. Verify their document IDs before and after a deployed container restart.
- Cloudflare Access is mandatory. Do not treat the presence of `Cf-Access-Jwt-Assertion` header by itself as proof of authentication; enforce Access at the edge.
- Cloudflare Container is not a substitute for a durable background worker.
- Pushes to the selected branch trigger a build. The app uses the Neon database `surf_strapi` and encrypted Worker runtime secrets. The apex and `www` continue to serve the separate Pages project.

## Documentation
- https://developers.cloudflare.com/containers/get-started/
- https://developers.cloudflare.com/containers/configuration/wrangler/
- https://developers.cloudflare.com/containers/examples/env-vars-and-secrets/
- https://developers.cloudflare.com/containers/concepts/architecture/
- https://docs.strapi.io/cms/configurations/database
