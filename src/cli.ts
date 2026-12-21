#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Effect, Stream } from 'effect';
import {
  ALL_EXCHANGES,
  CryptoExchangeLive,
  ExchangeMarketService,
  HyperliquidService,
  validateCandleInterval,
  validateDepth,
  validateExchangeId,
  validateExchangeList,
  validateLimit,
  validateRetries,
  validateTimeoutMs,
  type ExchangeId,
} from './index.js';

const require = createRequire(import.meta.url);
const pkg = require('../package.json') as { name: string; version: string };

export const VALID_COMMANDS = [
  'exchanges',
  'prices',
  'book',
  'perps',
  'candles',
  'account',
  'stream',
] as const;

export type CliCommand = (typeof VALID_COMMANDS)[number];

export interface ParsedCliArgs {
  readonly action: 'help' | 'version' | 'run';
  readonly command?: CliCommand;
  readonly positionals: ReadonlyArray<string>;
  readonly exchanges?: ReadonlyArray<ExchangeId>;
  readonly timeoutMs?: number;
  readonly retries?: number;
  readonly json: boolean;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
  }
}

export function formatHelp(): string {
  return [
    `${pkg.name} v${pkg.version}`,
    'Effect TypeScript services and CLI for Hyperliquid perpetuals and 10 crypto exchanges.',
    '',
    'Usage: effect-crypto-exchange <command> [args] [options]',
    '',
    'Commands:',
    '  exchanges                           List all 10 supported exchanges and Siebly SDKs',
    '  prices [BTC]                        Compare prices across all 10 exchanges',
    '  book [hyperliquid] [ETH] [5]        Fetch normalised L2 order book',
    '  perps [BTC,ETH,SOL,HYPE]            Fetch Hyperliquid perp funding and open interest',
    '  candles [BTC] [1h] [12]             Fetch Hyperliquid OHLCV candles',
    '  account [0x...]                     Read-only Hyperliquid perp account summary',
    '  stream [BTC,ETH,SOL,HYPE] [5]       Stream live Hyperliquid allMids ticks',
    '',
    'Options:',
    '  --exchanges <list>                  Comma-separated exchanges for prices (e.g. hyperliquid,binance)',
    '  --timeout <ms>                      Per-exchange timeout in ms (500-60000, default 10000)',
    '  --retries <n>                       Retries per exchange for prices (0-5, default 1)',
    '  --json                              Output machine-readable JSON',
    '  -v, --version                       Print version and exit',
    '  -h, --help                          Show this help message and exit',
    '',
    `Supported exchanges: ${ALL_EXCHANGES.join(', ')}`,
  ].join('\n');
}

function parseIntegerFlag(flag: string, raw: string | undefined): number {
  if (raw === undefined || raw.trim().length === 0 || !/^-?\d+$/.test(raw.trim())) {
    throw new CliUsageError(`${flag} requires an integer value`);
  }
  return Number.parseInt(raw.trim(), 10);
}

export function parseCliArgs(argv: ReadonlyArray<string>): ParsedCliArgs {
  const positionals: string[] = [];
  let exchanges: ReadonlyArray<ExchangeId> | undefined;
  let timeoutMs: number | undefined;
  let retries: number | undefined;
  let json = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '-h' || token === '--help') {
      return { action: 'help', positionals: [], json: false };
    }
    if (token === '-v' || token === '--version') {
      return { action: 'version', positionals: [], json: false };
    }
    if (token === '--json') {
      json = true;
      continue;
    }
    if (token === '--exchanges' || token.startsWith('--exchanges=')) {
      const value = token.includes('=') ? token.slice('--exchanges='.length) : argv[++i];
      if (!value || value.trim().length === 0) {
        throw new CliUsageError('--exchanges requires a comma-separated list of exchange IDs');
      }
      const list = value.split(',').map((s) => s.trim()).filter(Boolean);
      try {
        exchanges = validateExchangeList(list);
      } catch (err) {
        throw new CliUsageError(err instanceof Error ? err.message : String(err));
      }
      continue;
    }
    if (token === '--timeout' || token.startsWith('--timeout=')) {
      const value = token.includes('=') ? token.slice('--timeout='.length) : argv[++i];
      const parsed = parseIntegerFlag('--timeout', value);
      try {
        timeoutMs = validateTimeoutMs(parsed, 'timeout');
      } catch (err) {
        throw new CliUsageError(err instanceof Error ? err.message : String(err));
      }
      continue;
    }
    if (token === '--retries' || token.startsWith('--retries=')) {
      const value = token.includes('=') ? token.slice('--retries='.length) : argv[++i];
      const parsed = parseIntegerFlag('--retries', value);
      try {
        retries = validateRetries(parsed, 'retries');
      } catch (err) {
        throw new CliUsageError(err instanceof Error ? err.message : String(err));
      }
      continue;
    }
    if (token.startsWith('-')) {
      throw new CliUsageError(`Unknown option: ${token}`);
    }
    positionals.push(token);
  }

  const rawCommand = positionals[0] ?? 'prices';
  if (!(VALID_COMMANDS as readonly string[]).includes(rawCommand)) {
    throw new CliUsageError(
      `Unknown command "${rawCommand}". Valid commands: ${VALID_COMMANDS.join(', ')}`,
    );
  }

  return {
    action: 'run',
    command: rawCommand as CliCommand,
    positionals: positionals.slice(1),
    exchanges,
    timeoutMs,
    retries,
    json,
  };
}

export async function runCli(argv: ReadonlyArray<string> = process.argv.slice(2)): Promise<number> {
  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(argv);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    console.error('Run with --help for usage.');
    return 2;
  }

  if (parsed.action === 'help') {
    console.log(formatHelp());
    return 0;
  }
  if (parsed.action === 'version') {
    console.log(`${pkg.name} ${pkg.version}`);
    return 0;
  }

  const [arg1, arg2, arg3] = parsed.positionals;

  const program = Effect.gen(function* () {
    const market = yield* ExchangeMarketService;
    const hl = yield* HyperliquidService;

    switch (parsed.command) {
      case 'exchanges': {
        const list = market.listExchanges();
        if (parsed.json) {
          console.log(JSON.stringify(list, null, 2));
        } else {
          console.table(list);
        }
        return;
      }

      case 'prices': {
        const symbol = arg1 ?? 'BTC';
        const result = yield* market.comparePrices(symbol, {
          exchanges: parsed.exchanges,
          timeoutMs: parsed.timeoutMs,
          retries: parsed.retries,
        });
        if (parsed.json) {
          console.log(JSON.stringify(result, null, 2));
          return;
        }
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
        const exchange = validateExchangeId(arg1 ?? 'hyperliquid');
        const symbol = arg2 ?? 'ETH';
        const depth = arg3 !== undefined ? validateDepth(parseIntegerFlag('depth', arg3), 'depth') : 5;
        const book = yield* market.getOrderBook(exchange, symbol, depth);
        if (parsed.json) {
          console.log(JSON.stringify(book, null, 2));
          return;
        }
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
        if (parsed.json) {
          console.log(JSON.stringify(perps, null, 2));
        } else {
          console.table(perps);
        }
        return;
      }

      case 'candles': {
        const coin = arg1 ?? 'BTC';
        const interval = arg2 ? validateCandleInterval(arg2, 'interval') : '1h';
        const limit = arg3 !== undefined ? validateLimit(parseIntegerFlag('limit', arg3), 'limit') : 12;
        const candles = yield* hl.getCandles(coin, interval, limit);
        if (parsed.json) {
          console.log(JSON.stringify(candles, null, 2));
        } else {
          console.table(candles);
        }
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
        const count = arg2 !== undefined ? parseIntegerFlag('count', arg2) : 5;
        if (count < 1 || count > 1000) {
          throw new CliUsageError('count must be an integer between 1 and 1000');
        }
        const ticks = yield* hl.streamMids(coins).pipe(
          Stream.take(count),
          Stream.runCollect,
        );
        if (parsed.json) {
          console.log(JSON.stringify(ticks, null, 2));
          return;
        }
        for (const tick of ticks) {
          const line = tick.updates.map((u) => `${u.coin}=${u.mid}`).join('  ');
          console.log(`[${tick.updatedAt}] ${line}`);
        }
        return;
      }
    }
  });

  try {
    await Effect.runPromise(program.pipe(Effect.provide(CryptoExchangeLive)));
    return 0;
  } catch (err) {
    if (err instanceof CliUsageError) {
      console.error(err.message);
      return 2;
    }
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }
}

function isDirectEntrypoint(): boolean {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  try {
    return realpathSync(argv1) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectEntrypoint()) {
  runCli().then((code) => {
    process.exitCode = code;
  });
}
