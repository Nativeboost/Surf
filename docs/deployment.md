# Surf Card Strapi — staging deployment

This is a **first-launch configuration**, not a production-hardened financial backend. Do not accept real crypto deposits or store wallet private keys here.

## What is already in the repository
- Strapi 5.64.0 / TypeScript.
- Five initial Content Manager schemas: Card Product, Card Order, Payment Address, Crypto Payment, Webhook Event.
- Docker Compose stack: Strapi + PostgreSQL 16, with persistent DB and media volumes.
- GitHub Actions Strapi build check.

## Start on a host with Docker Compose v2
1. Install Docker Engine and Compose v2. Allow outbound HTTPS for npm/Docker image downloads.
2. Clone this branch and enter the repository.
3. `cp .env.example .env`
4. Replace **all** example secrets and the PostgreSQL password. Generate secrets using `openssl rand -hex 32` or equivalent; use two independent APP_KEYS separated by a comma. Do not commit .env.
5. Confirm `DATABASE_CLIENT=postgres`, `DATABASE_HOST=postgres`, and `DATABASE_PASSWORD` match the values for the PostgreSQL container.
6. `docker compose config` to validate environment interpolation (do not share its output—it may contain secrets).
7. `docker compose up -d --build`
8. `docker compose ps` and `docker compose logs --tail=100 strapi`
9. Open `http://localhost:1337/admin` **on the server itself**. For remote access use an SSH tunnel: `ssh -L 1337:127.0.0.1:1337 user@server`, then open `http://localhost:1337/admin` on your computer.
10. Create a new Strapi super-admin from the initial setup screen. **GitHub login credentials cannot be used as Strapi admin credentials.**

## Public launch
- Run Strapi behind a properly configured HTTPS reverse proxy (Caddy/Nginx/Cloudflare Tunnel, with access controls).
- Set `PUBLIC_URL` to the real HTTPS origin, then **rebuild** Strapi to ensure admin assets use the correct URL.
- Keep port 1337 and PostgreSQL inaccessible to the public.
- Enable backups for PostgreSQL and `strapi_uploads`; test a restore.
- Configure admin RBAC, email, monitoring, secret management, rate limits, firewall, a domain, and deployment CI/CD.
- Public Users & Permissions endpoints must not expose card orders, deposit addresses, or crypto transactions.
- All financial mutations must go through authenticated services, not generic Content API CRUD.
- Configure Tatum only after network/event support and webhook verification are validated.

## PostgreSQL driver note
The original repository includes SQLite, but no `pg` package in its lockfile. The staging Dockerfile **temporarily installs pinned** `pg@8.16.3` after `npm ci`; this must be replaced by a committed `package.json`/`package-lock.json` update and tested build before production.

## Troubleshooting
- DB startup: `docker compose logs postgres` and `docker compose ps`.
- Strapi startup: `docker compose logs strapi`.
- After code changes: `docker compose up -d --build`.
- Do not run destructive commands such as `docker compose down -v` unless you intentionally want to delete the database/media volumes.

## Known remaining work
The branch is not yet deployed or end-to-end tested. Database uniqueness constraints (network+address and blockchain transfer identifiers), exact token atomic amounts, immutable financial events, Tatum integrations, wallet generation, frontend activation, and issuer API are **not implemented**. The five schemas only make the initial data collections available once Strapi successfully starts.
