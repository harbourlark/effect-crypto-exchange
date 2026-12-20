# effect-crypto-exchange

Strict TypeScript [Effect](https://effect.website/) v4 services, layers, typed errors and scoped live WebSocket streams for Hyperliquid perpetuals and 10 crypto exchanges, with zero API keys required for public market data.

All exchange transport, signing and WebSocket handling is delegated to the [Siebly](https://siebly.io) TypeScript SDKs (see [docs.siebly.com](https://docs.siebly.com/) and [siebly.com](https://siebly.com)), with no hardcoded exchange URLs or raw `fetch` calls.

## What is included

- **`ExchangeMarketService`** (`Context.Service` + `Layer`):
  - `listExchanges()` returns all 10 supported exchanges.
  - `getOrderBook(exchange, symbol, depth)` fetches a normalised L2 order book with bid/ask spread in bps and top-of-book USD depth.
  - `comparePrices(symbol, options)` fans out across all 10 exchanges concurrently with `Effect.all(..., { concurrency: "unbounded" })`, per-exchange `Effect.timeoutOrElse`, exponential backoff `Effect.retry`, and isolated partial failures so one slow venue never fails the whole snapshot.
- **`HyperliquidService`** (`Context.Service` + `Layer`):
  - `getPerps(coins)` returns mark price, oracle price, 1h funding rate, annualised funding APR, open interest and 24h volume (see [Hyperliquid SDK docs](https://docs.siebly.com/hyperliquid/)).
  - `getCandles(coin, interval, limit)` fetches OHLCV bars.
  - `getAccount(wallet)` validates EVM addresses in the typed error channel (`InvalidAddressError`) before fetching read-only perpetuals margin and positions.
  - `streamMids(coins)` wraps the `@siebly/hyperliquid-api` `WebsocketClient` in `Stream.callback` with `Effect.acquireRelease`, guaranteeing clean socket teardown whenever the stream scope closes.
- **Tagged error channel**: `ExchangeRequestError`, `InvalidAddressError`, and `UnsupportedExchangeError` via `Data.TaggedError`.
- **Runnable CLI and live mainnet smoke suite**: test all 10 exchanges and live Hyperliquid WebSocket ticks with no credentials.

## Supported exchanges (10 active SDKs)

| Exchange | ID | SDK | Repository |
| --- | --- | --- | --- |
| Hyperliquid | `hyperliquid` | `@siebly/hyperliquid-api` | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | `binance` | `binance` | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | `bybit` | `bybit-api` | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | `okx` | `okx-api` | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | `bitget` | `bitget-api` | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | `kucoin` | `kucoin-api` | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | `gateio` | `gateio-api` | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | `coinbase` | `coinbase-api` | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | `kraken` | `@siebly/kraken-api` | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | `htx` | `@siebly/htx-api` | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## Quick start

Requires Node.js 20 or later.

```bash
git clone https://github.com/harbourlark/effect-crypto-exchange.git
cd effect-crypto-exchange
npm install
npm run build
```

Run the live mainnet smoke check (zero API keys needed):

```bash
npm run smoke
```

Try the CLI commands:

```bash
npm start -- exchanges
npm start -- prices BTC
npm start -- book hyperliquid ETH 5
npm start -- perps BTC,ETH,SOL,HYPE
npm start -- candles BTC 1h 12
npm start -- account 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303
npm start -- stream BTC,ETH,SOL,HYPE 5
```

## Library usage

```ts
import { Effect, Stream } from 'effect';
import {
  CryptoExchangeLive,
  ExchangeMarketService,
  HyperliquidService,
} from 'effect-crypto-exchange';

const program = Effect.gen(function* () {
  const market = yield* ExchangeMarketService;
  const hl = yield* HyperliquidService;

  const prices = yield* market.comparePrices('BTC', {
    timeoutMs: 10_000,
    retries: 1,
  });
  console.log('Cross-exchange spread (bps):', prices.crossExchangeSpreadBps);

  const perps = yield* hl.getPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
  console.log('Hyperliquid funding:', perps);

  const ticks = yield* hl.streamMids(['BTC', 'ETH']).pipe(
    Stream.take(3),
    Stream.runCollect,
  );
  console.log('Live ticks received:', ticks.length);
});

await Effect.runPromise(program.pipe(Effect.provide(CryptoExchangeLive)));
```

## API key security

All routes and CLI commands in this repository use public market data and read-only wallet queries, so no API keys are required. If you extend these layers for authenticated account endpoints or order placement:

- Keep API keys strictly server-side in environment variables or a secrets manager, never in client bundles or committed files.
- Configure strict IP whitelists on every exchange API key.
- Grant only the minimum permissions needed for the endpoints you call (leave withdrawals disabled).
- On Hyperliquid, use a dedicated API/agent wallet with restricted signing permissions rather than your main funding wallet private key.

## Documentation and links

- Hyperliquid TypeScript SDK guide: [https://docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)
- Full SDK documentation: [https://docs.siebly.com/](https://docs.siebly.com/)
- Project sites: [https://siebly.io](https://siebly.io) and [https://siebly.com](https://siebly.com)

## Licence

MIT
