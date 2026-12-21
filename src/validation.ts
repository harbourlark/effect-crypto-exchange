import type { CandleInterval } from '@siebly/hyperliquid-api';
import {
  ALL_EXCHANGES,
  VALID_CANDLE_INTERVALS,
  type ExchangeId,
} from './types.js';
import {
  InvalidAddressError,
  UnsupportedExchangeError,
  ValidationError,
} from './errors.js';

const EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);
const SYMBOL_PATTERN = /^[A-Z0-9]{1,16}$/;
const EVM_ADDRESS_PATTERN = /^0x[a-fA-F0-9]{40}$/;

export function normalizeBase(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '');
}

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return (VALID_CANDLE_INTERVALS as readonly string[]).includes(value);
}

export function validateSymbol(raw: string, field = 'symbol'): string {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} must be a non-empty base symbol (for example BTC, ETH, SOL, HYPE)`,
    });
  }
  const normalized = normalizeBase(raw);
  if (!SYMBOL_PATTERN.test(normalized)) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} "${raw}" must normalise to 1-16 alphanumeric characters`,
    });
  }
  return normalized;
}

export function validateCoinList(
  coins: ReadonlyArray<string>,
  field = 'coins',
): ReadonlyArray<string> {
  if (coins.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of coins) {
    const normalized = validateSymbol(raw, field);
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

export function validateExchangeId(raw: string): ExchangeId {
  const cleaned = raw.trim().toLowerCase();
  if (!isExchangeId(cleaned)) {
    throw new UnsupportedExchangeError({ exchange: raw });
  }
  return cleaned;
}

export function validateExchangeList(
  exchanges?: ReadonlyArray<string>,
): ReadonlyArray<ExchangeId> {
  if (!exchanges || exchanges.length === 0) {
    return ALL_EXCHANGES;
  }
  const seen = new Set<ExchangeId>();
  const out: ExchangeId[] = [];
  for (const raw of exchanges) {
    const id = validateExchangeId(raw);
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function validateDepth(raw: number, field = 'depth'): number {
  if (!Number.isInteger(raw) || raw < 1 || raw > 50) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} must be an integer between 1 and 50`,
    });
  }
  return raw;
}

export function validateLimit(raw: number, field = 'limit'): number {
  if (!Number.isInteger(raw) || raw < 1 || raw > 500) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} must be an integer between 1 and 500`,
    });
  }
  return raw;
}

export function validateTimeoutMs(raw: number, field = 'timeoutMs'): number {
  if (!Number.isInteger(raw) || raw < 500 || raw > 60_000) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} must be an integer between 500 and 60000 ms`,
    });
  }
  return raw;
}

export function validateRetries(raw: number, field = 'retries'): number {
  if (!Number.isInteger(raw) || raw < 0 || raw > 5) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} must be an integer between 0 and 5`,
    });
  }
  return raw;
}

export function validateCandleInterval(raw: string, field = 'interval'): CandleInterval {
  const cleaned = raw.trim();
  if (!isCandleInterval(cleaned)) {
    throw new ValidationError({
      field,
      value: raw,
      message: `${field} must be one of: ${VALID_CANDLE_INTERVALS.join(', ')}`,
    });
  }
  return cleaned;
}

export function validateEvmAddress(raw: string): string {
  const cleaned = raw.trim();
  if (!EVM_ADDRESS_PATTERN.test(cleaned)) {
    throw new InvalidAddressError({
      address: raw,
      message: 'Address must be a 42-character 0x EVM address',
    });
  }
  return cleaned;
}
