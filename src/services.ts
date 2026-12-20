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
import { ExchangeRequestError, InvalidAddressError } from './errors.js';
import {
  EXCHANGE_INFOS,
  fetchHyperliquidAccount,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
  normalizeBase,
  round,
} from './exchanges.js';
import {
  ALL_EXCHANGES,
  type Candle,
  type ComparePricesOptions,
  type ComparePricesResult,
  type ExchangeFailure,
  type ExchangeId,
  type ExchangeInfo,
  type ExchangeTicker,
  type HyperliquidAccount,
  type HyperliquidPerp,
  type MidPriceTick,
  type MidPriceUpdate,
  type NormalizedOrderBook,
} from './types.js';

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
  ) => Effect.Effect<NormalizedOrderBook, ExchangeRequestError>;
  readonly comparePrices: (
    symbol: string,
    options?: ComparePricesOptions,
  ) => Effect.Effect<ComparePricesResult>;
}

export class ExchangeMarketService extends Context.Service<
  ExchangeMarketService,
  ExchangeMarketServiceShape
>()('ExchangeMarketService') {}

export interface HyperliquidServiceShape {
  readonly getPerps: (
    coins?: ReadonlyArray<string>,
  ) => Effect.Effect<ReadonlyArray<HyperliquidPerp>, ExchangeRequestError>;
  readonly getCandles: (
    coin: string,
    interval?: CandleInterval,
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<Candle>, ExchangeRequestError>;
  readonly getAccount: (
    wallet: string,
  ) => Effect.Effect<HyperliquidAccount, InvalidAddressError | ExchangeRequestError>;
  readonly streamMids: (
    coins?: ReadonlyArray<string>,
  ) => Stream.Stream<MidPriceTick, ExchangeRequestError>;
}

export class HyperliquidService extends Context.Service<
  HyperliquidService,
  HyperliquidServiceShape
>()('HyperliquidService') {}

const getOrderBookEffect = (
  exchange: ExchangeId,
  symbol: string,
  depth = 10,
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

    getOrderBook: getOrderBookEffect,

    comparePrices: (rawSymbol, options = {}) =>
      Effect.gen(function* () {
        const symbol = normalizeBase(rawSymbol);
        const targets =
          options.exchanges && options.exchanges.length > 0
            ? options.exchanges
            : ALL_EXCHANGES;
        const timeoutMs = options.timeoutMs ?? 10_000;
        const retries = options.retries ?? 1;

        const outcomes = yield* Effect.all(
          targets.map((exchange) => {
            const withTimeout: Effect.Effect<NormalizedOrderBook, ExchangeRequestError> =
              getOrderBookEffect(exchange, symbol, 5).pipe(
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
    getPerps: (coins = ['BTC', 'ETH', 'SOL', 'HYPE']) =>
      Effect.tryPromise({
        try: () => fetchHyperliquidPerps(coins),
        catch: (cause) =>
          new ExchangeRequestError({
            exchange: 'hyperliquid',
            operation: 'getPerps',
            message: toErrorMessage(cause),
            cause,
          }),
      }),

    getCandles: (coin, interval = '1h', limit = 24) =>
      Effect.tryPromise({
        try: () => fetchHyperliquidCandles(coin, interval, limit),
        catch: (cause) =>
          new ExchangeRequestError({
            exchange: 'hyperliquid',
            operation: 'getCandles',
            message: toErrorMessage(cause),
            cause,
          }),
      }),

    getAccount: (wallet) =>
      Effect.gen(function* () {
        const cleaned = wallet.trim();
        if (!/^0x[a-fA-F0-9]{40}$/.test(cleaned)) {
          return yield* new InvalidAddressError({
            address: wallet,
            message: 'Address must be a 42-character 0x EVM address',
          });
        }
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

    streamMids: (coins = ['BTC', 'ETH', 'SOL', 'HYPE']) => {
      const wanted = coins.map((c) => normalizeBase(c)).filter((c) => c.length > 0);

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

export const CryptoExchangeLive: Layer.Layer<ExchangeMarketService | HyperliquidService> =
  Layer.merge(ExchangeMarketServiceLive, HyperliquidServiceLive);
