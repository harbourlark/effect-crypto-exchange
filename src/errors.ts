import { Data } from 'effect';
import type { ExchangeId } from './types.js';

export class ExchangeRequestError extends Data.TaggedError('ExchangeRequestError')<{
  readonly exchange: ExchangeId;
  readonly operation: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class UnsupportedExchangeError extends Data.TaggedError('UnsupportedExchangeError')<{
  readonly exchange: string;
}> {}

export class InvalidAddressError extends Data.TaggedError('InvalidAddressError')<{
  readonly address: string;
  readonly message: string;
}> {}
