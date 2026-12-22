# Changelog

## 0.2.0 - 2026-12-22

- Added pure zero-network analytics module (`src/analytics.ts`), exported from the root entrypoint and the `effect-crypto-exchange/analytics` subpath: `computeOrderBookImbalance`, `summariseCrossExchangeSpread`, `summariseCandles`, and `rankHyperliquidFundingExtremes`.
- Added Effect v4 `MarketAnalyticsService` and `MarketAnalyticsServiceLive`, merged into `CryptoExchangeLive` so existing Effect programs can yield analytics directly alongside `ExchangeMarketService` and `HyperliquidService`.
- Added deterministic zero-network `node:test` unit test suite (`test/analytics.test.mjs`, 8 tests) wired into `npm test`, `prepublishOnly`, and GitHub Actions CI (Node 20 and 22).
- Expanded live zero-key mainnet `npm run smoke` to 14 checks covering `MarketAnalyticsService` against live 10-exchange and Hyperliquid mainnet feeds.

## 0.1.1 - 2026-12-21

- Added lazy per-exchange public Siebly SDK REST client cache (`src/clients.ts`) so repeated requests reuse SDK clients across all 10 exchanges.
- Added `ValidationError` and strict input validation and deduplication (`src/validation.ts`) for symbols, coin lists, exchange lists, depth, candle intervals, limits, timeouts, retries, and EVM addresses.
- Hardened `src/cli.ts` with shebang, `realpathSync` entrypoint guard, `--exchanges`, `--timeout`, `--retries`, `--json`, `-v/--version`, `-h/--help`, and exit code `2` on invalid usage.
- Updated `package.json` with `bin`, `exports`, `prepublishOnly`, clean `files` (excluding `dist/smoke.*`), and expanded keywords.
- Expanded `npm run smoke` to 13 live zero-key mainnet checks covering client cache reuse, exchange/coin deduplication, typed Effect error channels, live Hyperliquid WebSocket teardown, and CLI checks.
- Expanded `README.md` and added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 - 2026-12-20

- Initial release with Effect v4 `ExchangeMarketService` and `HyperliquidService` layers across all 10 active Siebly SDKs.
