import { Effect, Stream } from 'effect';
import {
  CryptoExchangeLive,
  ExchangeMarketService,
  HyperliquidService,
  isCandleInterval,
  isExchangeId,
} from './index.js';

const [command = 'prices', arg1, arg2, arg3] = process.argv.slice(2);

const program = Effect.gen(function* () {
  const market = yield* ExchangeMarketService;
  const hl = yield* HyperliquidService;

  switch (command) {
    case 'exchanges': {
      console.table(market.listExchanges());
      return;
    }

    case 'prices': {
      const symbol = arg1 ?? 'BTC';
      const result = yield* market.comparePrices(symbol);
      console.log(
        `${result.symbol} across ${result.tickers.length}/${result.tickers.length + result.errors.length} exchanges (spread: ${result.crossExchangeSpreadBps ?? 'n/a'} bps)`,
      );
      console.table(
        result.tickers.map((t) => ({
          exchange: t.exchange,
          market: t.market,
          bid: t.bestBid,
          ask: t.bestAsk,
          mid: t.midPrice,
          spreadBps: t.spreadBps,
          ms: t.latencyMs,
        })),
      );
      if (result.errors.length > 0) {
        console.warn('Errors:', result.errors);
      }
      return;
    }

    case 'book': {
      const exchangeArg = (arg1 ?? 'hyperliquid').toLowerCase();
      if (!isExchangeId(exchangeArg)) {
        console.error(`Unknown exchange: ${exchangeArg}`);
        process.exitCode = 1;
        return;
      }
      const symbol = arg2 ?? 'ETH';
      const depth = Number(arg3 ?? 5);
      const book = yield* market.getOrderBook(exchangeArg, symbol, depth);
      console.log(
        `${book.exchange} ${book.market} | spread: ${book.spreadBps ?? 'n/a'} bps | top bid depth: $${book.topBidDepthUsd} | top ask depth: $${book.topAskDepthUsd}`,
      );
      console.log('Top bids:', book.bids);
      console.log('Top asks:', book.asks);
      return;
    }

    case 'perps': {
      const coins = arg1 ? arg1.split(',').map((c) => c.trim()).filter(Boolean) : ['BTC', 'ETH', 'SOL', 'HYPE'];
      const perps = yield* hl.getPerps(coins);
      console.table(perps);
      return;
    }

    case 'candles': {
      const coin = arg1 ?? 'BTC';
      const interval = arg2 && isCandleInterval(arg2) ? arg2 : '1h';
      const limit = Number(arg3 ?? 12);
      const candles = yield* hl.getCandles(coin, interval, limit);
      console.table(candles);
      return;
    }

    case 'account': {
      const address = arg1 ?? '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
      const account = yield* hl.getAccount(address);
      console.log(JSON.stringify(account, null, 2));
      return;
    }

    case 'stream': {
      const coins = arg1 ? arg1.split(',').map((c) => c.trim()).filter(Boolean) : ['BTC', 'ETH', 'SOL', 'HYPE'];
      const count = Math.max(1, Number(arg2 ?? 5));
      const ticks = yield* hl.streamMids(coins).pipe(
        Stream.take(count),
        Stream.runCollect,
      );
      for (const tick of ticks) {
        const line = tick.updates.map((u) => `${u.coin}=${u.mid}`).join('  ');
        console.log(`[${tick.updatedAt}] ${line}`);
      }
      return;
    }

    default: {
      console.log(
        [
          'Usage: node dist/cli.js <command> [args]',
          '  exchanges                           List all 10 supported exchanges',
          '  prices [BTC]                        Compare prices across all 10 exchanges',
          '  book [hyperliquid] [ETH] [5]        Fetch normalized L2 order book',
          '  perps [BTC,ETH,SOL,HYPE]            Fetch Hyperliquid perp funding and OI',
          '  candles [BTC] [1h] [12]             Fetch Hyperliquid OHLCV candles',
          '  account [0x...]                     Read-only Hyperliquid perp account summary',
          '  stream [BTC,ETH,SOL,HYPE] [5]       Stream live Hyperliquid allMids ticks',
        ].join('\n'),
      );
    }
  }
});

Effect.runPromise(program.pipe(Effect.provide(CryptoExchangeLive))).catch((err: unknown) => {
  console.error(err);
  process.exitCode = 1;
});
