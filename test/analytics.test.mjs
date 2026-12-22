import assert from 'node:assert/strict';
import test from 'node:test';
import { Effect } from 'effect';
import {
  computeOrderBookImbalance,
  rankHyperliquidFundingExtremes,
  summariseCandles,
  summariseCrossExchangeSpread,
} from '../dist/analytics.js';
import {
  MarketAnalyticsService,
  MarketAnalyticsServiceLive,
} from '../dist/index.js';

const sampleBook = {
  exchange: 'hyperliquid',
  market: 'ETH',
  symbol: 'ETH',
  bids: [
    { price: 3000, size: 10 },
    { price: 2999, size: 15 },
    { price: 2998, size: 5 },
  ],
  asks: [
    { price: 3001, size: 4 },
    { price: 3002, size: 6 },
    { price: 3003, size: 5 },
  ],
  spreadBps: 3.33,
  topBidDepthUsd: 89975,
  topAskDepthUsd: 45031,
  latencyMs: 42,
  timestampMs: 1_766_360_000_000,
};

const sampleCompare = {
  symbol: 'BTC',
  tickers: [
    {
      exchange: 'hyperliquid',
      market: 'BTC',
      symbol: 'BTC',
      bestBid: 95000,
      bestAsk: 95005,
      midPrice: 95002.5,
      spreadBps: 0.53,
      latencyMs: 35,
    },
    {
      exchange: 'binance',
      market: 'BTCUSDT',
      symbol: 'BTC',
      bestBid: 95010,
      bestAsk: 95012,
      midPrice: 95011,
      spreadBps: 0.21,
      latencyMs: 45,
    },
    {
      exchange: 'coinbase',
      market: 'BTC-USD',
      symbol: 'BTC',
      bestBid: 95018,
      bestAsk: 95022,
      midPrice: 95020,
      spreadBps: 0.42,
      latencyMs: 55,
    },
  ],
  errors: [{ exchange: 'htx', message: 'timeout' }],
  bestBidExchange: 'coinbase',
  bestBidPrice: 95018,
  bestAskExchange: 'hyperliquid',
  bestAskPrice: 95005,
  crossExchangeSpreadBps: 1.84,
  fetchedAt: '2026-12-22T00:20:00.000Z',
};

const sampleCandles = [
  { openTime: 2000, closeTime: 2999, open: 102, high: 110, low: 101, close: 108, volume: 20, trades: 40 },
  { openTime: 1000, closeTime: 1999, open: 100, high: 105, low: 98, close: 102, volume: 10, trades: 25 },
];

const samplePerps = [
  { coin: 'HYPE', markPrice: 28, oraclePrice: 27.95, fundingRateHourly: 0.00008, fundingAprPercent: 70.08, openInterestUsd: 120_000_000, dayVolumeUsd: 450_000_000 },
  { coin: 'BTC', markPrice: 95000, oraclePrice: 94990, fundingRateHourly: 0.0000125, fundingAprPercent: 10.95, openInterestUsd: 2_500_000_000, dayVolumeUsd: 3_100_000_000 },
  { coin: 'SOL', markPrice: 190, oraclePrice: 190.1, fundingRateHourly: -0.00003, fundingAprPercent: -26.28, openInterestUsd: 600_000_000, dayVolumeUsd: 900_000_000 },
  { coin: 'ETH', markPrice: 3000, oraclePrice: 3000, fundingRateHourly: 0, fundingAprPercent: 0, openInterestUsd: 1_200_000_000, dayVolumeUsd: 1_800_000_000 },
];

test('computeOrderBookImbalance computes bid bias, depth, and weighted mid-price', () => {
  const res = computeOrderBookImbalance(sampleBook, 2);
  assert.equal(res.exchange, 'hyperliquid');
  assert.equal(res.levelsAnalysed, 2);
  assert.equal(res.bidDepthUsd, 74985);
  assert.equal(res.askDepthUsd, 30016);
  assert.equal(res.bias, 'bid');
  assert.ok(res.imbalanceRatio > 0.4);
  assert.ok(res.weightedMidPrice !== null && res.weightedMidPrice > 3000 && res.weightedMidPrice < 3001);
});

test('computeOrderBookImbalance returns balanced zero ratio for empty book', () => {
  const empty = { ...sampleBook, bids: [], asks: [], spreadBps: null };
  const res = computeOrderBookImbalance(empty);
  assert.equal(res.levelsAnalysed, 0);
  assert.equal(res.totalDepthUsd, 0);
  assert.equal(res.imbalanceRatio, 0);
  assert.equal(res.bias, 'balanced');
  assert.equal(res.weightedMidPrice, null);
});

test('summariseCrossExchangeSpread computes median, mean, dispersion, and latency', () => {
  const res = summariseCrossExchangeSpread(sampleCompare);
  assert.equal(res.symbol, 'BTC');
  assert.equal(res.venueCount, 3);
  assert.equal(res.errorCount, 1);
  assert.equal(res.lowestAskExchange, 'hyperliquid');
  assert.equal(res.highestBidExchange, 'coinbase');
  assert.equal(res.medianMidPrice, 95011);
  assert.equal(res.averageLatencyMs, 45);
  assert.ok(res.midDispersionBps !== null && res.midDispersionBps > 1.8);
});

test('summariseCrossExchangeSpread handles empty tickers gracefully', () => {
  const res = summariseCrossExchangeSpread({
    ...sampleCompare,
    tickers: [],
    bestBidExchange: null,
    bestBidPrice: null,
    bestAskExchange: null,
    bestAskPrice: null,
    crossExchangeSpreadBps: null,
  });
  assert.equal(res.venueCount, 0);
  assert.equal(res.errorCount, 1);
  assert.equal(res.medianMidPrice, null);
  assert.equal(res.averageLatencyMs, null);
});

test('summariseCandles sorts chronologically and calculates change, volume, trades, and VWAP', () => {
  const res = summariseCandles(sampleCandles);
  assert.equal(res.count, 2);
  assert.equal(res.open, 100);
  assert.equal(res.high, 110);
  assert.equal(res.low, 98);
  assert.equal(res.close, 108);
  assert.equal(res.changePercent, 8);
  assert.equal(res.totalVolume, 30);
  assert.equal(res.totalTrades, 65);
  assert.ok(res.vwap !== null && res.vwap > 103 && res.vwap < 107);
  assert.ok(res.averageRangeBps !== null && res.averageRangeBps > 0);
});

test('summariseCandles handles empty candle array', () => {
  const res = summariseCandles([]);
  assert.equal(res.count, 0);
  assert.equal(res.open, null);
  assert.equal(res.vwap, null);
  assert.equal(res.totalVolume, 0);
});

test('rankHyperliquidFundingExtremes ranks positive and negative APR extremes and totals', () => {
  const res = rankHyperliquidFundingExtremes(samplePerps, 2);
  assert.equal(res.count, 4);
  assert.deepEqual(
    res.highestPositive.map((p) => p.coin),
    ['HYPE', 'BTC'],
  );
  assert.deepEqual(
    res.mostNegative.map((p) => p.coin),
    ['SOL'],
  );
  assert.equal(res.totalOpenInterestUsd, 4_420_000_000);
  assert.equal(res.totalDayVolumeUsd, 6_250_000_000);
  assert.equal(res.meanFundingAprPercent, 13.69);
});

test('MarketAnalyticsService composes cleanly with Effect v4 layers', async () => {
  const program = Effect.gen(function* () {
    const analytics = yield* MarketAnalyticsService;
    const imbalance = yield* analytics.imbalance(sampleBook, 2);
    const spread = yield* analytics.spreadSummary(sampleCompare);
    const candles = yield* analytics.candleSummary(sampleCandles);
    const funding = yield* analytics.fundingExtremes(samplePerps, 1);
    return { imbalance, spread, candles, funding };
  });

  const out = await Effect.runPromise(program.pipe(Effect.provide(MarketAnalyticsServiceLive)));
  assert.equal(out.imbalance.bias, 'bid');
  assert.equal(out.spread.venueCount, 3);
  assert.equal(out.candles.changePercent, 8);
  assert.equal(out.funding.highestPositive[0]?.coin, 'HYPE');
});
