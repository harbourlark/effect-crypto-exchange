import {
  WebsocketClient,
  type CandleInterval,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import {
  Cause,
  Context,
  Duration,
  Effect,
  Layer,
  Queue,
  Schedule,
  Stream,
} from 'effect';
import {
  ExchangeRequestError,
  InvalidAddressError,
  UnsupportedExchangeError,
  ValidationError,
} from './errors.js';
import {
  EXCHANGE_INFOS,
  fetchHyperliquidAccount,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
  round,
} from './exchanges.js';
import {
  validateCandleInterval,
  validateCoinList,
  validateDepth,
  validateEvmAddress,
  validateExchangeId,
  validateExchangeList,
  validateLimit,
  validateRetries,
  validateSymbol,
  validateTimeoutMs,
} from './validation.js';
import type {
  Candle,
  ComparePricesOptions,
  ComparePricesResult,
  ExchangeFailure,
  ExchangeId,
  ExchangeInfo,
  ExchangeTicker,
  HyperliquidAccount,
  HyperliquidPerp,
  MidPriceTick,
  MidPriceUpdate,
  NormalizedOrderBook,
} from './types.js';
import {
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCandles,
  summariseCrossExchangeSpread,
  type CandleRangeSummary,
  type CrossExchangeSpreadSummary,
  type HyperliquidFundingExtremes,
  type OrderBookImbalance,
} from './analytics.js';

const quietLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: () => {},
};

function toErrorMessage(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

export interface ExchangeMarketServiceShape {
  readonly listExchanges: () => ReadonlyArray<ExchangeInfo>;
  readonly getOrderBook: (
    exchange: ExchangeId,
    symbol: string,
    depth?: number,
  ) => Effect.Effect<
    NormalizedOrderBook,
    ExchangeRequestError | UnsupportedExchangeError | ValidationError
  >;
  readonly comparePrices: (
    symbol: string,
    options?: ComparePricesOptions,
  ) => Effect.Effect<ComparePricesResult, UnsupportedExchangeError | ValidationError>;
}

export class ExchangeMarketService extends Context.Service<
  ExchangeMarketService,
  ExchangeMarketServiceShape
>()('ExchangeMarketService') {}

export interface HyperliquidServiceShape {
  readonly getPerps: (
    coins?: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<HyperliquidPerp>, ExchangeRequestError | ValidationError>;
  readonly getCandles: (
    coin: string,
    interval?: CandleInterval,
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<Candle>, ExchangeRequestError | ValidationError>;
  readonly getAccount: (
    wallet: string,
  ) => Effect.Effect<HyperliquidAccount, InvalidAddressError | ExchangeRequestError>;
  readonly streamMids: (
    coins?: ReadonlyArray<string>,
  ) => Stream.Stream<MidPriceTick, ExchangeRequestError | ValidationError>;
}

export class HyperliquidService extends Context.Service<
  HyperliquidService,
  HyperliquidServiceShape
>()('HyperliquidService') {}

export interface MarketAnalyticsServiceShape {
  readonly imbalance: (
    book: NormalizedOrderBook,
    levels?: number,
  ) => Effect.Effect<OrderBookImbalance>;
  readonly spreadSummary: (
    result: ComparePricesResult,
  ) => Effect.Effect<CrossExchangeSpreadSummary>;
  readonly candleSummary: (
    candles: ReadonlyArray<Candle>,
  ) => Effect.Effect<CandleRangeSummary>;
  readonly fundingExtremes: (
    perps: ReadonlyArray<HyperliquidPerp>,
    topN?: number,
  ) => Effect.Effect<HyperliquidFundingExtremes>;
}

export class MarketAnalyticsService extends Context.Service<
  MarketAnalyticsService,
  MarketAnalyticsServiceShape
>()('MarketAnalyticsService') {}

const getValidatedOrderBookEffect = (
  exchange: ExchangeId,
  symbol: string,
  depth: number,
): Effect.Effect<NormalizedOrderBook, ExchangeRequestError> =>
  Effect.tryPromise({
    try: () => fetchOrderBook(exchange, symbol, depth),
    catch: (cause) =>
      new ExchangeRequestError({
        exchange,
        operation: 'getOrderBook',
        message: toErrorMessage(cause),
        cause,
      }),
  });

export const ExchangeMarketServiceLive: Layer.Layer<ExchangeMarketService> = Layer.succeed(
  ExchangeMarketService,
  {
    listExchanges: () => EXCHANGE_INFOS,

    getOrderBook: (rawExchange, rawSymbol, rawDepth = 10) =>
      Effect.gen(function* () {
        const exchange = yield* Effect.try({
          try: () => validateExchangeId(rawExchange),
          catch: (err) =>
            err instanceof UnsupportedExchangeError
              ? err
              : new UnsupportedExchangeError({ exchange: String(rawExchange) }),
        });
        const symbol = yield* Effect.try({
          try: () => validateSymbol(rawSymbol, 'symbol'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'symbol',
                  value: rawSymbol,
                  message: toErrorMessage(err),
                }),
        });
        const depth = yield* Effect.try({
          try: () => validateDepth(rawDepth, 'depth'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'depth',
                  value: rawDepth,
                  message: toErrorMessage(err),
                }),
        });
        return yield* getValidatedOrderBookEffect(exchange, symbol, depth);
      }),

    comparePrices: (rawSymbol, options = {}) =>
      Effect.gen(function* () {
        const symbol = yield* Effect.try({
          try: () => validateSymbol(rawSymbol, 'symbol'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'symbol',
                  value: rawSymbol,
                  message: toErrorMessage(err),
                }),
        });
        const targets = yield* Effect.try({
          try: () => validateExchangeList(options.exchanges),
          catch: (err) =>
            err instanceof UnsupportedExchangeError
              ? err
              : new UnsupportedExchangeError({ exchange: String(options.exchanges) }),
        });
        const timeoutMs = yield* Effect.try({
          try: () => validateTimeoutMs(options.timeoutMs ?? 10_000, 'timeoutMs'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'timeoutMs',
                  value: options.timeoutMs,
                  message: toErrorMessage(err),
                }),
        });
        const retries = yield* Effect.try({
          try: () => validateRetries(options.retries ?? 1, 'retries'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'retries',
                  value: options.retries,
                  message: toErrorMessage(err),
                }),
        });

        const outcomes = yield* Effect.all(
          targets.map((exchange) => {
            const withTimeout: Effect.Effect<NormalizedOrderBook, ExchangeRequestError> =
              getValidatedOrderBookEffect(exchange, symbol, 5).pipe(
                Effect.timeoutOrElse({
                  duration: Duration.millis(timeoutMs),
                  orElse: () =>
                    Effect.fail(
                      new ExchangeRequestError({
                        exchange,
                        operation: 'comparePrices',
                        message: `Timed out after ${timeoutMs}ms`,
                      }),
                    ),
                }),
              );

            const withRetry: Effect.Effect<NormalizedOrderBook, ExchangeRequestError> =
              retries > 0
                ? withTimeout.pipe(
                    Effect.retry({
                      times: retries,
                      schedule: Schedule.exponential(Duration.millis(250)),
                    }),
                  )
                : withTimeout;

            return Effect.result(withRetry).pipe(
              Effect.map((result) => ({ exchange, result })),
            );
          }),
          { concurrency: 'unbounded' },
        );

        const tickers: ExchangeTicker[] = [];
        const errors: ExchangeFailure[] = [];

        for (const { exchange, result } of outcomes) {
          if (result._tag === 'Failure') {
            errors.push({ exchange, message: result.failure.message });
            continue;
          }
          const book = result.success;
          const bestBid = book.bids[0]?.price;
          const bestAsk = book.asks[0]?.price;
          if (bestBid === undefined || bestAsk === undefined) {
            errors.push({ exchange, message: `Empty order book for ${book.market}` });
            continue;
          }
          tickers.push({
            exchange,
            market: book.market,
            symbol: book.symbol,
            bestBid,
            bestAsk,
            midPrice: round((bestBid + bestAsk) / 2, 6),
            spreadBps: book.spreadBps ?? 0,
            latencyMs: book.latencyMs,
          });
        }

        tickers.sort((a, b) => a.midPrice - b.midPrice);

        let bestBid: ExchangeTicker | null = null;
        let bestAsk: ExchangeTicker | null = null;
        for (const ticker of tickers) {
          if (!bestBid || ticker.bestBid > bestBid.bestBid) bestBid = ticker;
          if (!bestAsk || ticker.bestAsk < bestAsk.bestAsk) bestAsk = ticker;
        }

        const firstTicker = tickers[0];
        const lastTicker = tickers[tickers.length - 1];
        const crossExchangeSpreadBps =
          firstTicker && lastTicker && tickers.length >= 2 && firstTicker.midPrice > 0
            ? round(((lastTicker.midPrice - firstTicker.midPrice) / firstTicker.midPrice) * 10_000, 2)
            : null;

        return {
          symbol,
          tickers,
          errors,
          bestBidExchange: bestBid?.exchange ?? null,
          bestBidPrice: bestBid?.bestBid ?? null,
          bestAskExchange: bestAsk?.exchange ?? null,
          bestAskPrice: bestAsk?.bestAsk ?? null,
          crossExchangeSpreadBps,
          fetchedAt: new Date().toISOString(),
        };
      }),
  },
);

export const HyperliquidServiceLive: Layer.Layer<HyperliquidService> = Layer.succeed(
  HyperliquidService,
  {
    getPerps: (rawCoins = ['BTC', 'ETH', 'SOL', 'HYPE']) =>
      Effect.gen(function* () {
        const coins = yield* Effect.try({
          try: () => validateCoinList(rawCoins, 'coins'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'coins',
                  value: rawCoins,
                  message: toErrorMessage(err),
                }),
        });
        return yield* Effect.tryPromise({
          try: () => fetchHyperliquidPerps(coins),
          catch: (cause) =>
            new ExchangeRequestError({
              exchange: 'hyperliquid',
              operation: 'getPerps',
              message: toErrorMessage(cause),
              cause,
            }),
        });
      }),

    getCandles: (rawCoin, rawInterval = '1h', rawLimit = 24) =>
      Effect.gen(function* () {
        const coin = yield* Effect.try({
          try: () => validateSymbol(rawCoin, 'coin'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'coin',
                  value: rawCoin,
                  message: toErrorMessage(err),
                }),
        });
        const interval = yield* Effect.try({
          try: () => validateCandleInterval(rawInterval, 'interval'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'interval',
                  value: rawInterval,
                  message: toErrorMessage(err),
                }),
        });
        const limit = yield* Effect.try({
          try: () => validateLimit(rawLimit, 'limit'),
          catch: (err) =>
            err instanceof ValidationError
              ? err
              : new ValidationError({
                  field: 'limit',
                  value: rawLimit,
                  message: toErrorMessage(err),
                }),
        });
        return yield* Effect.tryPromise({
          try: () => fetchHyperliquidCandles(coin, interval, limit),
          catch: (cause) =>
            new ExchangeRequestError({
              exchange: 'hyperliquid',
              operation: 'getCandles',
              message: toErrorMessage(cause),
              cause,
            }),
        });
      }),

    getAccount: (wallet) =>
      Effect.gen(function* () {
        const cleaned = yield* Effect.try({
          try: () => validateEvmAddress(wallet),
          catch: (err) =>
            err instanceof InvalidAddressError
              ? err
              : new InvalidAddressError({
                  address: wallet,
                  message: 'Address must be a 42-character 0x EVM address',
                }),
        });
        return yield* Effect.tryPromise({
          try: () => fetchHyperliquidAccount(cleaned),
          catch: (cause) =>
            new ExchangeRequestError({
              exchange: 'hyperliquid',
              operation: 'getAccount',
              message: toErrorMessage(cause),
              cause,
            }),
        });
      }),

    streamMids: (rawCoins = ['BTC', 'ETH', 'SOL', 'HYPE']) => {
      let wanted: ReadonlyArray<string>;
      try {
        wanted = validateCoinList(rawCoins, 'coins');
        if (wanted.length === 0) {
          throw new ValidationError({
            field: 'coins',
            value: rawCoins,
            message: 'coins must contain at least one symbol',
          });
        }
      } catch (err) {
        return Stream.fail(
          err instanceof ValidationError
            ? err
            : new ValidationError({
                field: 'coins',
                value: rawCoins,
                message: toErrorMessage(err),
              }),
        );
      }

      return Stream.callback<MidPriceTick, ExchangeRequestError>(
        Effect.fnUntraced(function* (queue) {
          const client = yield* Effect.acquireRelease(
            Effect.sync(() => new WebsocketClient({ connectionTimeout: 10_000 }, quietLogger)),
            (ws) =>
              Effect.sync(() => {
                ws.removeAllListeners();
                ws.closeAll();
              }),
          );

          client.on('message', (event: WebsocketMessageEvent) => {
            if (event.channel !== 'allMids') return;
            const updatedAt = new Date().toISOString();
            const updates: MidPriceUpdate[] = [];
            for (const coin of wanted) {
              const mid = Number(event.data.mids[coin]);
              if (Number.isFinite(mid) && mid > 0) {
                updates.push({ coin, mid });
              }
            }
            if (updates.length > 0) {
              Queue.offerUnsafe(queue, { updatedAt, updates });
            }
          });

          client.on('exception', (err: unknown) => {
            Queue.failCauseUnsafe(
              queue,
              Cause.fail(
                new ExchangeRequestError({
                  exchange: 'hyperliquid',
                  operation: 'streamMids',
                  message: toErrorMessage(err),
                  cause: err,
                }),
              ),
            );
          });

          yield* Effect.tryPromise({
            try: () => client.subscribe({ type: 'allMids' }),
            catch: (cause) =>
              new ExchangeRequestError({
                exchange: 'hyperliquid',
                operation: 'streamMids',
                message: toErrorMessage(cause),
                cause,
              }),
          });
        }),
      );
    },
  },
);

export const MarketAnalyticsServiceLive: Layer.Layer<MarketAnalyticsService> = Layer.succeed(
  MarketAnalyticsService,
  {
    imbalance: (book, levels) => Effect.sync(() => computeOrderBookImbalance(book, levels)),
    spreadSummary: (result) => Effect.sync(() => summariseCrossExchangeSpread(result)),
    candleSummary: (candles) => Effect.sync(() => summariseCandles(candles)),
    fundingExtremes: (perps, topN) =>
      Effect.sync(() => rankHyperliquidFundingExtremes(perps, topN)),
  },
);

export const CryptoExchangeLive: Layer.Layer<
  ExchangeMarketService | HyperliquidService | MarketAnalyticsService
> = Layer.mergeAll(
  ExchangeMarketServiceLive,
  HyperliquidServiceLive,
  MarketAnalyticsServiceLive,
);
