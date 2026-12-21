# Changelog

## 0.1.1 - 2026-12-21

- Added lazy per-exchange public Siebly SDK REST client cache (`src/clients.ts`) so repeated requests reuse SDK clients across all 10 exchanges.
- Added `ValidationError` and strict input validation and deduplication (`src/validation.ts`) for symbols, coin lists, exchange lists, depth, candle intervals, limits, timeouts, retries, and EVM addresses.
- Hardened `src/cli.ts` with shebang, `realpathSync` entrypoint guard, `--exchanges`, `--timeout`, `--retries`, `--json`, `-v/--version`, `-h/--help`, and exit code `2` on invalid usage.
- Updated `package.json` with `bin`, `exports`, `prepublishOnly`, clean `files` (excluding `dist/smoke.*`), and expanded keywords.
- Expanded `npm run smoke` to 13 live zero-key mainnet checks covering client cache reuse, exchange/coin deduplication, typed Effect error channels, live Hyperliquid WebSocket teardown, and CLI checks.
- Expanded `README.md` and added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 - 2026-12-20

- Initial release with Effect v4 `ExchangeMarketService` and `HyperliquidService` layers across all 10 active Siebly SDKs.
