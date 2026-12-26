# Risk & Compliance sandbox

Super admins can POST /surf-finance/risk-sandbox using the admin screen. The default is an offline replay of the normalized 2026-12-19 Cloudflare Preview response (HTTP 200, match, amlClearance false) for the TRX address TASWbk6X1wiTku5TMmMQYqYFvshVEtfJy8 from https://ofac.treasury.gov/recent-actions/20260130. The sender is fixed. No wallet is controlled or funded.

For a separate test CMS Worker only, add the service binding below to its isolated Wrangler config. Keep production unbound. The server checks admin authorization before the edge calls the named entrypoint. Each manual run can use one request. No auto-retry. Keep the provider secret solely on surf-scorechain-test. Confirm commercial rights before any operational use.

    "services": [
      {"binding":"SCORECHAIN_TEST","service":"surf-scorechain-test","entrypoint":"ScorechainTest"}
    ]

Tatum confirmation and AMLBot 12% are fixtures. The listed-address scenario always stays held, including an unexpected negative or missing response. Only a positive signal passes the control. No database writes, automatic checks, refunds or treasury actions. Run node --test tests/risk-sandbox.cjs after the backend build. This test covers the clearance gate, not live settlement.

The [commercial Scorechain integration](scorechain-live.md) is separate from this sandbox and never uses this RPC.
