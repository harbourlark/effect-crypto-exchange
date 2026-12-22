import type {
  Candle,
  ComparePricesResult,
  ExchangeId,
  HyperliquidPerp,
  NormalizedOrderBook,
} from './types.js';

export type ImbalanceBias = 'bid' | 'ask' | 'balanced';

export interface OrderBookImbalance {
  readonly exchange: ExchangeId;
  readonly symbol: string;
  readonly market: string;
  readonly levelsAnalysed: number;
  readonly bidDepthUsd: number;
  readonly askDepthUsd: number;
  readonly totalDepthUsd: number;
  readonly imbalanceRatio: number;
  readonly bias: ImbalanceBias;
  readonly spreadBps: number | null;
  readonly weightedMidPrice: number | null;
}

export interface CrossExchangeSpreadSummary {
  readonly symbol: string;
  readonly venueCount: number;
  readonly errorCount: number;
  readonly lowestAskExchange: ExchangeId | null;
  readonly lowestAskPrice: number | null;
  readonly highestBidExchange: ExchangeId | null;
  readonly highestBidPrice: number | null;
  readonly medianMidPrice: number | null;
  readonly meanMidPrice: number | null;
  readonly crossExchangeSpreadBps: number | null;
  readonly midDispersionBps: number | null;
  readonly averageLatencyMs: number | null;
}

export interface CandleRangeSummary {
  readonly count: number;
  readonly open: number | null;
  readonly high: number | null;
  readonly low: number | null;
  readonly close: number | null;
  readonly changePercent: number | null;
  readonly totalVolume: number;
  readonly totalTrades: number;
  readonly vwap: number | null;
  readonly averageRangeBps: number | null;
}

export interface HyperliquidFundingExtremes {
  readonly count: number;
  readonly highestPositive: ReadonlyArray<HyperliquidPerp>;
  readonly mostNegative: ReadonlyArray<HyperliquidPerp>;
  readonly meanFundingAprPercent: number | null;
  readonly totalOpenInterestUsd: number;
  readonly totalDayVolumeUsd: number;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function computeOrderBookImbalance(
  book: NormalizedOrderBook,
  levels?: number,
): OrderBookImbalance {
  const maxLevels =
    levels !== undefined && Number.isFinite(levels) && levels >= 1
      ? Math.floor(levels)
      : Math.max(book.bids.length, book.asks.length);

  const bids = book.bids.slice(0, maxLevels);
  const asks = book.asks.slice(0, maxLevels);

  let bidDepthUsd = 0;
  for (const level of bids) {
    bidDepthUsd += level.price * level.size;
  }

  let askDepthUsd = 0;
  for (const level of asks) {
    askDepthUsd += level.price * level.size;
  }

  const totalDepthUsd = bidDepthUsd + askDepthUsd;
  const rawRatio = totalDepthUsd > 0 ? (bidDepthUsd - askDepthUsd) / totalDepthUsd : 0;
  const imbalanceRatio = roundTo(rawRatio, 4);

  let bias: ImbalanceBias = 'balanced';
  if (imbalanceRatio > 0.05) bias = 'bid';
  else if (imbalanceRatio < -0.05) bias = 'ask';

  const topBid = bids[0];
  const topAsk = asks[0];
  let weightedMidPrice: number | null = null;
  if (topBid && topAsk && topBid.size + topAsk.size > 0) {
    weightedMidPrice = roundTo(
      (topBid.price * topAsk.size + topAsk.price * topBid.size) / (topBid.size + topAsk.size),
      6,
    );
  }

  return {
    exchange: book.exchange,
    symbol: book.symbol,
    market: book.market,
    levelsAnalysed: Math.max(bids.length, asks.length),
    bidDepthUsd: roundTo(bidDepthUsd, 2),
    askDepthUsd: roundTo(askDepthUsd, 2),
    totalDepthUsd: roundTo(totalDepthUsd, 2),
    imbalanceRatio,
    bias,
    spreadBps: book.spreadBps,
    weightedMidPrice,
  };
}

export function summariseCrossExchangeSpread(
  result: ComparePricesResult,
): CrossExchangeSpreadSummary {
  const { tickers, errors } = result;
  if (tickers.length === 0) {
    return {
      symbol: result.symbol,
      venueCount: 0,
      errorCount: errors.length,
      lowestAskExchange: null,
      lowestAskPrice: null,
      highestBidExchange: null,
      highestBidPrice: null,
      medianMidPrice: null,
      meanMidPrice: null,
      crossExchangeSpreadBps: result.crossExchangeSpreadBps,
      midDispersionBps: null,
      averageLatencyMs: null,
    };
  }

  const mids = tickers.map((t) => t.midPrice).sort((a, b) => a - b);
  const midIdx = Math.floor(mids.length / 2);
  const medianRaw =
    mids.length % 2 === 1
      ? mids[midIdx]!
      : (mids[midIdx - 1]! + mids[midIdx]!) / 2;

  const meanRaw = mids.reduce((acc, v) => acc + v, 0) / mids.length;
  const avgLatencyRaw =
    tickers.reduce((acc, t) => acc + t.latencyMs, 0) / tickers.length;

  const minMid = mids[0]!;
  const maxMid = mids[mids.length - 1]!;
  const midDispersionBps =
    mids.length >= 2 && minMid > 0
      ? roundTo(((maxMid - minMid) / minMid) * 10_000, 2)
      : 0;

  return {
    symbol: result.symbol,
    venueCount: tickers.length,
    errorCount: errors.length,
    lowestAskExchange: result.bestAskExchange,
    lowestAskPrice: result.bestAskPrice,
    highestBidExchange: result.bestBidExchange,
    highestBidPrice: result.bestBidPrice,
    medianMidPrice: roundTo(medianRaw, 6),
    meanMidPrice: roundTo(meanRaw, 6),
    crossExchangeSpreadBps: result.crossExchangeSpreadBps,
    midDispersionBps,
    averageLatencyMs: roundTo(avgLatencyRaw, 1),
  };
}

export function summariseCandles(candles: ReadonlyArray<Candle>): CandleRangeSummary {
  if (candles.length === 0) {
    return {
      count: 0,
      open: null,
      high: null,
      low: null,
      close: null,
      changePercent: null,
      totalVolume: 0,
      totalTrades: 0,
      vwap: null,
      averageRangeBps: null,
    };
  }

  const ordered = [...candles].sort((a, b) => a.openTime - b.openTime);
  const first = ordered[0]!;
  const last = ordered[ordered.length - 1]!;

  let high = first.high;
  let low = first.low;
  let totalVolume = 0;
  let totalTrades = 0;
  let weightedTypicalSum = 0;
  let rangeBpsSum = 0;
  let rangeBpsCount = 0;

  for (const c of ordered) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
    totalVolume += c.volume;
    totalTrades += c.trades;
    const typical = (c.high + c.low + c.close) / 3;
    weightedTypicalSum += typical * c.volume;
    if (c.low > 0) {
      rangeBpsSum += ((c.high - c.low) / c.low) * 10_000;
      rangeBpsCount += 1;
    }
  }

  const changePercent =
    first.open > 0 ? roundTo(((last.close - first.open) / first.open) * 100, 4) : null;
  const vwap = totalVolume > 0 ? roundTo(weightedTypicalSum / totalVolume, 6) : null;
  const averageRangeBps =
    rangeBpsCount > 0 ? roundTo(rangeBpsSum / rangeBpsCount, 2) : null;

  return {
    count: ordered.length,
    open: first.open,
    high,
    low,
    close: last.close,
    changePercent,
    totalVolume: roundTo(totalVolume, 6),
    totalTrades,
    vwap,
    averageRangeBps,
  };
}

export function rankHyperliquidFundingExtremes(
  perps: ReadonlyArray<HyperliquidPerp>,
  topN = 3,
): HyperliquidFundingExtremes {
  const limit = Number.isFinite(topN) && topN >= 1 ? Math.floor(topN) : 3;
  if (perps.length === 0) {
    return {
      count: 0,
      highestPositive: [],
      mostNegative: [],
      meanFundingAprPercent: null,
      totalOpenInterestUsd: 0,
      totalDayVolumeUsd: 0,
    };
  }

  const byDesc = [...perps].sort((a, b) => b.fundingAprPercent - a.fundingAprPercent);
  const highestPositive = byDesc.filter((p) => p.fundingAprPercent > 0).slice(0, limit);
  const mostNegative = [...perps]
    .sort((a, b) => a.fundingAprPercent - b.fundingAprPercent)
    .filter((p) => p.fundingAprPercent < 0)
    .slice(0, limit);

  let aprSum = 0;
  let totalOpenInterestUsd = 0;
  let totalDayVolumeUsd = 0;
  for (const p of perps) {
    aprSum += p.fundingAprPercent;
    totalOpenInterestUsd += p.openInterestUsd;
    totalDayVolumeUsd += p.dayVolumeUsd;
  }

  return {
    count: perps.length,
    highestPositive,
    mostNegative,
    meanFundingAprPercent: roundTo(aprSum / perps.length, 2),
    totalOpenInterestUsd: roundTo(totalOpenInterestUsd, 2),
    totalDayVolumeUsd: roundTo(totalDayVolumeUsd, 2),
  };
}
