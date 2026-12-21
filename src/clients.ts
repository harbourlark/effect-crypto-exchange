import { RestClient as HyperliquidClient } from '@siebly/hyperliquid-api';
import { MainClient as BinanceClient } from 'binance';
import { RestClientV5 as BybitClient } from 'bybit-api';
import { RestClient as OkxClient } from 'okx-api';
import { RestClientV2 as BitgetClient } from 'bitget-api';
import { SpotClient as KucoinSpotClient } from 'kucoin-api';
import { RestClient as GateClient } from 'gateio-api';
import { CBAdvancedTradeClient } from 'coinbase-api';
import { SpotClient as KrakenSpotClient } from '@siebly/kraken-api';
import { SpotClient as HtxSpotClient } from '@siebly/htx-api';
import type { ExchangeId } from './types.js';

export interface PublicClientMap {
  readonly hyperliquid: HyperliquidClient;
  readonly binance: BinanceClient;
  readonly bybit: BybitClient;
  readonly okx: OkxClient;
  readonly bitget: BitgetClient;
  readonly kucoin: KucoinSpotClient;
  readonly gateio: GateClient;
  readonly coinbase: CBAdvancedTradeClient;
  readonly kraken: KrakenSpotClient;
  readonly htx: HtxSpotClient;
}

const cache: Partial<{ [K in ExchangeId]: PublicClientMap[K] }> = {};

function createPublicClient<K extends ExchangeId>(exchange: K): PublicClientMap[K] {
  switch (exchange) {
    case 'hyperliquid':
      return new HyperliquidClient() as PublicClientMap[K];
    case 'binance':
      return new BinanceClient() as PublicClientMap[K];
    case 'bybit':
      return new BybitClient() as PublicClientMap[K];
    case 'okx':
      return new OkxClient() as PublicClientMap[K];
    case 'bitget':
      return new BitgetClient() as PublicClientMap[K];
    case 'kucoin':
      return new KucoinSpotClient() as PublicClientMap[K];
    case 'gateio':
      return new GateClient() as PublicClientMap[K];
    case 'coinbase':
      return new CBAdvancedTradeClient() as PublicClientMap[K];
    case 'kraken':
      return new KrakenSpotClient() as PublicClientMap[K];
    case 'htx':
      return new HtxSpotClient() as PublicClientMap[K];
  }
}

export function getPublicClient<K extends ExchangeId>(exchange: K): PublicClientMap[K] {
  const existing = cache[exchange];
  if (existing !== undefined) {
    return existing;
  }
  const created = createPublicClient(exchange);
  cache[exchange] = created;
  return created;
}

export function getHyperliquidClient(): HyperliquidClient {
  return getPublicClient('hyperliquid');
}

export function clearClientCache(): void {
  for (const key of Object.keys(cache) as ExchangeId[]) {
    delete cache[key];
  }
}

export function publicClientCacheSize(): number {
  return Object.keys(cache).length;
}
