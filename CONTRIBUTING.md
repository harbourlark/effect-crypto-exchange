# Contributing

Contributions that keep the Effect v4 services, layers, and CLI clean, strongly typed, and easy to follow are welcome.

## Guidelines

1. Keep TypeScript strict (`npm run typecheck` must pass with zero errors and no `as unknown as` casts).
2. Route all exchange requests through the typed Siebly SDK clients in `src/clients.ts` (no hardcoded exchange REST or WebSocket URLs).
3. Keep all 10 active exchanges supported across multi-exchange helpers (`hyperliquid`, `binance`, `bybit`, `okx`, `bitget`, `kucoin`, `gateio`, `coinbase`, `kraken`, `htx`).
4. Run the full verification suite before opening a pull request:

```bash
npm run typecheck
npm run build
npm run smoke
```
