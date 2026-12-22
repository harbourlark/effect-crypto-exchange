# effect-crypto-exchange

[![CI](https://github.com/harbourlark/effect-crypto-exchange/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/effect-crypto-exchange/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/effect-crypto-exchange.svg)](https://www.npmjs.com/package/effect-crypto-exchange)
[![Node.js](https://img.shields.io/badge/node-%3E%3D20-339933.svg)](https://nodejs.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6.svg)](https://www.typescriptlang.org)
[![Effect](https://img.shields.io/badge/Effect-v4-000000.svg)](https://effect.website)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](./LICENSE)

Effect v4 TypeScript services, layers, typed errors, and scoped live WebSocket streams for **Hyperliquid perpetuals** and **10 crypto exchanges**, with zero API keys required.

Every exchange request runs through typed Siebly SDK clients (reused via a lazy per-exchange client cache) with no hardcoded exchange URLs or raw `fetch` calls.

## Architecture

```text
                        +-------------------------------------+
                        |  Effect Program / CLI / Your App    |
                        +------------------+------------------+
                                           |
                         Effect.provide(CryptoExchangeLive)
                                           |
               +---------------------------+---------------------------+
               |                                                       |
   +-----------v--------------+                        +---------------v-------------+
   | ExchangeMarketService    |                        | HyperliquidService          |
   | - listExchanges()        |                        | - getPerps(coins)           |
   | - getOrderBook(...)      |                        | - getCandles(...)           |
   | - comparePrices(...)     |                        | - getAccount(0x...)         |
   |   concurrent fan-out     |                        | - streamMids(coins)         |
   |   per-venue timeout      |                        |   Effect.acquireRelease WS  |
   |   exponential retry      |                        +---------------+-------------+
   +-----------+--------------+                                        |
               |                                                       |
   +-----------v-------------------------------------------------------v-------------+
   | Lazy per-exchange public Siebly SDK client cache (src/clients.ts)               |
   | @siebly/hyperliquid-api, binance, bybit-api, okx-api, bitget-api, kucoin-api,   |
   | gateio-api, coinbase-api, @siebly/kraken-api, @siebly/htx-api                   |
   +---------------------------------------------------------------------------------+
```

## Features

- **Effect v4 services and layers**: `ExchangeMarketService`, `HyperliquidService`, and combined `CryptoExchangeLive` layer.
- **Typed error channels**: `ExchangeRequestError`, `UnsupportedExchangeError`, `InvalidAddressError`, and `ValidationError` modelled with `Data.TaggedError`.
- **Concurrent 10-exchange price comparison**: `comparePrices()` fans out across all 10 exchanges with per-venue timeouts, exponential backoff retries, input deduplication, and partial-failure isolation.
- **Scoped WebSocket streams**: `streamMids()` wraps `@siebly/hyperliquid-api`'s `WebsocketClient` inside `Effect.acquireRelease`, guaranteeing clean listener removal and socket shutdown when a stream ends or is interrupted.
- **Lazy SDK client reuse**: `src/clients.ts` caches one public REST client per exchange so repeated calls do not re-instantiate SDK clients.
- **Strict CLI with JSON output**: Run ad-hoc queries from the terminal or pipe `--json` output into downstream tools.

## Quick start

```bash
git clone https://github.com/harbourlark/effect-crypto-exchange.git
cd effect-crypto-exchange
npm install
npm run build
```

Run the live zero-key mainnet smoke suite (13 checks across all 10 exchanges plus Hyperliquid WebSocket stream and CLI checks):

```bash
npm run smoke
```

## CLI usage

```bash
# List all 10 supported exchanges and their Siebly SDKs
node dist/cli.js exchanges

# Compare BTC prices across all 10 exchanges concurrently
node dist/cli.js prices BTC

# Compare ETH across a specific subset with custom timeout and JSON output
node dist/cli.js prices ETH --exchanges hyperliquid,binance,coinbase --timeout 8000 --json

# Fetch a normalised L2 order book
node dist/cli.js book hyperliquid ETH 5

# Fetch Hyperliquid perpetual funding rates and open interest
node dist/cli.js perps BTC,ETH,SOL,HYPE

# Fetch Hyperliquid OHLCV candles
node dist/cli.js candles BTC 1h 12

# Read-only Hyperliquid perp account summary (defaults to HLP vault)
node dist/cli.js account 0xdfc24b077bc1425ad1dea75bcb6f8158e10df303

# Stream 5 live Hyperliquid allMids ticks and close cleanly
node dist/cli.js stream BTC,ETH,SOL,HYPE 5
```

### CLI options

| Flag | Description | Default |
| --- | --- | --- |
| `--exchanges <list>` | Comma-separated exchange IDs for `prices` | All 10 exchanges |
| `--timeout <ms>` | Per-exchange timeout in milliseconds (500 to 60000) | `10000` |
| `--retries <n>` | Exponential-backoff retries per exchange (0 to 5) | `1` |
| `--json` | Print machine-readable JSON | `false` |
| `-v, --version` | Print package version and exit | |
| `-h, --help` | Show usage help and exit | |

Invalid flags, unknown commands, or out-of-range values exit with code `2`.

## Programmatic usage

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

Handle typed errors with `Effect.catchTag`:

```ts
const safeAccount = hl.getAccount(wallet).pipe(
  Effect.catchTag('InvalidAddressError', (err) =>
    Effect.logWarning(`Invalid EVM address: ${err.message}`).pipe(Effect.as(null)),
  ),
);
```

## Zero-network analytics and `MarketAnalyticsService`

Pure market analytics helpers are available from the `effect-crypto-exchange/analytics` subpath (and re-exported from the root entrypoint), and wrapped in the Effect v4 `MarketAnalyticsService` layer included in `CryptoExchangeLive`:

```ts
import { Effect } from 'effect';
import {
  CryptoExchangeLive,
  ExchangeMarketService,
  HyperliquidService,
  MarketAnalyticsService,
} from 'effect-crypto-exchange';

const program = Effect.gen(function* () {
  const market = yield* ExchangeMarketService;
  const hl = yield* HyperliquidService;
  const analytics = yield* MarketAnalyticsService;

  const [prices, book, candles, perps] = yield* Effect.all([
    market.comparePrices('BTC'),
    market.getOrderBook('hyperliquid', 'ETH', 10),
    hl.getCandles('BTC', '1h', 24),
    hl.getPerps(['BTC', 'ETH', 'SOL', 'HYPE']),
  ]);

  const spread = yield* analytics.spreadSummary(prices);
  const imbalance = yield* analytics.imbalance(book, 5);
  const range = yield* analytics.candleSummary(candles);
  const funding = yield* analytics.fundingExtremes(perps, 2);

  return { spread, imbalance, range, funding };
});

await Effect.runPromise(program.pipe(Effect.provide(CryptoExchangeLive)));
```

Run the deterministic zero-network unit tests (no API keys or network calls required):

```bash
npm test
```

## Supported exchanges (all 10 active Siebly SDKs)

| Exchange | ID | Siebly SDK | GitHub Repository |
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

## API key security

All services and CLI commands in this repository use public market data and read-only wallet queries, so no API keys are required. If you extend these layers for authenticated account endpoints or order placement:

- Keep API keys strictly server-side in environment variables or a secrets manager, never in client bundles or committed files.
- Configure strict IP whitelists on every exchange API key.
- Grant only the minimum permissions needed for the endpoints you call (leave withdrawals disabled).
- On Hyperliquid, use a dedicated API/agent wallet with restricted signing permissions rather than your main funding wallet private key.

See [SECURITY.md](./SECURITY.md) for reporting vulnerabilities.

## Documentation and links

- Hyperliquid TypeScript SDK guide: [https://docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)
- Full SDK documentation: [https://docs.siebly.com/](https://docs.siebly.com/)
- Siebly sites: [https://siebly.io](https://siebly.io) and [https://siebly.com](https://siebly.com)

## Licence

MIT
