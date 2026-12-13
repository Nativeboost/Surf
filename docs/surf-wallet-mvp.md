# Surf Card — Crypto Payment & Activation MVP

## Goal
At checkout, assign an order-specific corporate deposit address; monitor incoming on-chain token transfers through a multi-chain notification provider; verify and reconcile payments; set `productStatus=sandbox_active` in the sandbox UI. Issuer activation and card funding are deliberately out of scope.

## Existing repo
- Strapi 5.64.0 / TypeScript backend.
- `config/database.ts` defaults to SQLite; PostgreSQL connection is configured as an option but requires the appropriate driver and environment configuration.
- `src/api` contains no business APIs yet.
- No existing `src/plugins` directory.

## Proposed development sequence
1. Add PostgreSQL support for the sandbox, without modifying production data.
2. Define content types: `card-product`, `card-order`, `payment-address`, `crypto-payment`, `webhook-event`.
3. Implement a watch-only address allocation service. Generate testing-only seed material offline; **never** store private keys or seeds in Strapi, logs, GitHub, or frontend. Use explicit per-chain derivation strategies; Solana requires separate assessment.
4. Add checkout API: create order with server-controlled pricing, asset/network allowlist, unique address reservation, expiration and status.
5. Validate Tatum Notifications network/token/event support and subscription billing before adopting. Implement a provider adapter so it can be replaced.
6. Add authenticated webhook inbox and independent on-chain verification of token contract, network, destination, amount, confirmations, and risk controls. Idempotent transaction handling; account for partial, duplicate, and late payments.
7. Activation is an atomic sandbox status transition, not actual issuer activation.
8. Reconciliation and recovery job, integration tests, load/security checks.

## Explicit exclusions
- No crypto payment processing/currency conversion.
- No automatic sweeping/withdrawals.
- No real banking card issuance without issuer API confirmation.
- No production wallet generation or real-funds acceptance before key-management and security signoff.

## First acceptance scenario
Customer buys Apple & Google Pay card for 59 USDT on TRON -> sees unique TRC20 deposit address -> a confirmed on-chain USDT payment arrives -> webhook is verified -> order is marked paid exactly once -> frontend displays **Active (Sandbox)**.

## Orchestra
Workspace: Surf; project: Surf Card — Crypto Payment & Activation Engine (19 preliminary tasks, 7–18 December 2026).
