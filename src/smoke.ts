import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Duration, Effect, Stream } from 'effect';
import {
  clearClientCache,
  CryptoExchangeLive,
  ExchangeMarketService,
  HyperliquidService,
  publicClientCacheSize,
} from './index.js';

const HLP_VAULT = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cliPath = path.resolve(__dirname, 'cli.js');

const program = Effect.gen(function* () {
  const market = yield* ExchangeMarketService;
  const hl = yield* HyperliquidService;

  // 1. Supported exchanges list
  const exchanges = market.listExchanges();
  assert.equal(exchanges.length, 10, 'Expected 10 supported exchanges');
  console.log(`[1/13] PASS listExchanges: ${exchanges.map((e) => e.id).join(', ')}`);

  // 2. Cold 10-exchange concurrent price comparison + lazy Siebly SDK client cache population
  clearClientCache();
  assert.equal(publicClientCacheSize(), 0, 'Expected empty cache before cold run');
  const coldPrices = yield* market.comparePrices('BTC', { timeoutMs: 12_000, retries: 1 });
  assert.equal(
    coldPrices.tickers.length,
    10,
    `Expected 10/10 exchanges, got ${coldPrices.tickers.length}. Errors: ${JSON.stringify(coldPrices.errors)}`,
  );
  assert.equal(publicClientCacheSize(), 10, 'Expected 10 cached Siebly SDK clients after cold run');
  console.log(
    `[2/13] PASS comparePrices(BTC) cold 10/10 + cache=10: spread ${coldPrices.crossExchangeSpreadBps} bps (best bid ${coldPrices.bestBidExchange} @ ${coldPrices.bestBidPrice}, best ask ${coldPrices.bestAskExchange} @ ${coldPrices.bestAskPrice})`,
  );

  // 3. Warm subset comparison with exchange deduplication + cache reuse
  const warmSubset = yield* market.comparePrices('ETH', {
    exchanges: ['hyperliquid', 'binance', 'hyperliquid'],
    timeoutMs: 10_000,
    retries: 0,
  });
  assert.equal(warmSubset.tickers.length, 2, 'Expected deduplicated 2-exchange subset');
  assert.equal(publicClientCacheSize(), 10, 'Expected cache size to remain 10 on warm reuse');
  console.log(
    `[3/13] PASS comparePrices(ETH) warm dedupe + cache reuse: ${warmSubset.tickers.map((t) => `${t.exchange}=${t.midPrice}`).join(', ')}`,
  );

  // 4. Hyperliquid order book
  const hlBook = yield* market.getOrderBook('hyperliquid', 'ETH', 5);
  assert.equal(hlBook.bids.length, 5, 'Expected 5 bid levels');
  assert.equal(hlBook.asks.length, 5, 'Expected 5 ask levels');
  console.log(
    `[4/13] PASS getOrderBook(hyperliquid, ETH, 5): bestBid=${hlBook.bids[0]!.price}, bestAsk=${hlBook.asks[0]!.price}, spread=${hlBook.spreadBps} bps`,
  );

  // 5. Hyperliquid perp funding and open interest (with coin deduplication)
  const perps = yield* hl.getPerps(['BTC', 'ETH', 'SOL', 'HYPE', 'BTC']);
  assert.equal(perps.length, 4, 'Expected 4 deduplicated Hyperliquid perps');
  console.log(
    `[5/13] PASS getPerps(deduped): ${perps.map((p) => `${p.coin}=${p.markPrice} (${p.fundingAprPercent}% APR)`).join(', ')}`,
  );

  // 6. Hyperliquid candles
  const candles = yield* hl.getCandles('BTC', '1h', 12);
  assert.equal(candles.length, 12, 'Expected 12 candles');
  console.log(`[6/13] PASS getCandles(BTC, 1h, 12): last close ${candles[candles.length - 1]!.close}`);

  // 7. Hyperliquid read-only account lookup (HLP vault)
  const account = yield* hl.getAccount(HLP_VAULT);
  assert.ok(Number.isFinite(account.accountValue), 'Expected finite accountValue');
  console.log(
    `[7/13] PASS getAccount(HLP): accountValue=$${account.accountValue.toFixed(2)}, positions=${account.positions.length}`,
  );

  // 8. Typed error channel: InvalidAddressError
  const invalidErr = yield* Effect.flip(hl.getAccount('not-an-evm-address'));
  assert.equal(invalidErr._tag, 'InvalidAddressError', 'Expected InvalidAddressError');
  console.log(`[8/13] PASS typed error InvalidAddressError: ${invalidErr.message}`);

  // 9. Typed error channel: ValidationError (blank symbol, bad depth, bad timeout)
  const blankSymErr = yield* Effect.flip(market.comparePrices('   '));
  assert.equal(blankSymErr._tag, 'ValidationError', 'Expected ValidationError on blank symbol');
  const badDepthErr = yield* Effect.flip(market.getOrderBook('hyperliquid', 'BTC', 999));
  assert.equal(badDepthErr._tag, 'ValidationError', 'Expected ValidationError on depth=999');
  const badTimeoutErr = yield* Effect.flip(market.comparePrices('BTC', { timeoutMs: 50 }));
  assert.equal(badTimeoutErr._tag, 'ValidationError', 'Expected ValidationError on timeoutMs=50');
  console.log('[9/13] PASS typed error ValidationError: blank symbol, depth=999, timeoutMs=50 rejected');

  // 10. Typed error channel: UnsupportedExchangeError
  const badExErr = yield* Effect.flip(
    market.comparePrices('BTC', { exchanges: ['unknown-cex' as 'binance'] }),
  );
  assert.equal(badExErr._tag, 'UnsupportedExchangeError', 'Expected UnsupportedExchangeError');
  console.log(`[10/13] PASS typed error UnsupportedExchangeError: ${badExErr.exchange}`);

  // 11. Scoped live Hyperliquid WebSocket stream + clean teardown
  const ticks = yield* hl
    .streamMids(['BTC', 'ETH', 'SOL', 'HYPE'])
    .pipe(
      Stream.take(2),
      Stream.runCollect,
      Effect.timeout(Duration.seconds(30)),
    );
  assert.equal(ticks.length, 2, 'Expected 2 live WebSocket ticks');
  const firstTick = ticks[0]!;
  console.log(
    `[11/13] PASS streamMids: received ${ticks.length} ticks (first: ${firstTick.updates.map((u) => `${u.coin}=${u.mid}`).join(', ')}) and closed cleanly`,
  );

  // 12. CLI --help, --version, and exchanges --json
  const helpOut = execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
  assert.ok(helpOut.includes('effect-crypto-exchange'), 'Expected CLI help banner');
  const versionOut = execFileSync(process.execPath, [cliPath, '--version'], { encoding: 'utf8' }).trim();
  assert.ok(versionOut.startsWith('effect-crypto-exchange '), `Unexpected version: ${versionOut}`);
  const exchangesJson = JSON.parse(
    execFileSync(process.execPath, [cliPath, 'exchanges', '--json'], { encoding: 'utf8' }),
  ) as unknown[];
  assert.equal(exchangesJson.length, 10, 'Expected 10 exchanges from CLI --json');
  console.log(`[12/13] PASS CLI --help, --version (${versionOut}), exchanges --json (10)`);

  // 13. CLI invalid flag & unknown command exit code 2
  let badFlagCode = 0;
  try {
    execFileSync(process.execPath, [cliPath, '--nope'], { stdio: 'pipe' });
  } catch (err: unknown) {
    badFlagCode = (err as { status?: number }).status ?? 0;
  }
  assert.equal(badFlagCode, 2, `Expected exit code 2 on unknown flag, got ${badFlagCode}`);
  let badCmdCode = 0;
  try {
    execFileSync(process.execPath, [cliPath, 'not-a-command'], { stdio: 'pipe' });
  } catch (err: unknown) {
    badCmdCode = (err as { status?: number }).status ?? 0;
  }
  assert.equal(badCmdCode, 2, `Expected exit code 2 on unknown command, got ${badCmdCode}`);
  console.log('[13/13] PASS CLI exit code 2 on unknown flag and unknown command');
});

Effect.runPromise(program.pipe(Effect.provide(CryptoExchangeLive)))
  .then(() => {
    console.log('ALL 13/13 SMOKE CHECKS PASSED');
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error('SMOKE TEST FAILED:', err);
    process.exit(1);
  });
