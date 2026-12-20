import assert from 'node:assert/strict';
import { Duration, Effect, Stream } from 'effect';
import {
  CryptoExchangeLive,
  ExchangeMarketService,
  HyperliquidService,
} from './index.js';

const HLP_VAULT = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303';

const program = Effect.gen(function* () {
  const market = yield* ExchangeMarketService;
  const hl = yield* HyperliquidService;

  // 1. Exchange catalogue
  const exchanges = market.listExchanges();
  assert.equal(exchanges.length, 10, 'Expected all 10 active exchanges');
  console.log(`[1/8] PASS listExchanges: ${exchanges.map((e) => e.id).join(', ')}`);

  // 2. Concurrent 10-exchange price comparison with timeout + retry
  const prices = yield* market.comparePrices('BTC', { timeoutMs: 12_000, retries: 1 });
  assert.equal(prices.tickers.length, 10, `Expected 10/10 exchanges, got ${prices.tickers.length}, errors: ${JSON.stringify(prices.errors)}`);
  assert.equal(prices.errors.length, 0, `Unexpected errors: ${JSON.stringify(prices.errors)}`);
  assert.ok(prices.crossExchangeSpreadBps !== null, 'Expected crossExchangeSpreadBps');
  const low = prices.tickers[0]!;
  const high = prices.tickers[prices.tickers.length - 1]!;
  console.log(
    `[2/8] PASS comparePrices(BTC): 10/10 ok, 0 errors | low ${low.exchange} ${low.midPrice} -> high ${high.exchange} ${high.midPrice} | spread ${prices.crossExchangeSpreadBps} bps`,
  );

  // 3. Hyperliquid L2 order book
  const book = yield* market.getOrderBook('hyperliquid', 'ETH', 5);
  assert.equal(book.bids.length, 5, 'Expected 5 bids');
  assert.equal(book.asks.length, 5, 'Expected 5 asks');
  assert.ok(book.spreadBps !== null, 'Expected spreadBps');
  console.log(
    `[3/8] PASS getOrderBook(hyperliquid, ETH, 5): bid ${book.bids[0]!.price} / ask ${book.asks[0]!.price} | spread ${book.spreadBps} bps`,
  );

  // 4. Hyperliquid perp funding and open interest
  const perps = yield* hl.getPerps(['BTC', 'ETH', 'SOL', 'HYPE']);
  assert.equal(perps.length, 4, 'Expected 4 Hyperliquid perps');
  console.log(
    `[4/8] PASS getPerps: ${perps.map((p) => `${p.coin}=${p.markPrice} (${p.fundingAprPercent}% APR)`).join(', ')}`,
  );

  // 5. Hyperliquid candles
  const candles = yield* hl.getCandles('BTC', '1h', 12);
  assert.equal(candles.length, 12, 'Expected 12 candles');
  console.log(`[5/8] PASS getCandles(BTC, 1h, 12): last close ${candles[candles.length - 1]!.close}`);

  // 6. Hyperliquid read-only account lookup (HLP vault)
  const account = yield* hl.getAccount(HLP_VAULT);
  assert.ok(Number.isFinite(account.accountValue), 'Expected finite accountValue');
  console.log(
    `[6/8] PASS getAccount(HLP): accountValue=$${account.accountValue.toFixed(2)}, positions=${account.positions.length}`,
  );

  // 7. Typed error channel check
  const invalidErr = yield* Effect.flip(hl.getAccount('not-an-evm-address'));
  assert.equal(invalidErr._tag, 'InvalidAddressError', 'Expected InvalidAddressError');
  console.log(`[7/8] PASS typed error channel: ${invalidErr._tag} (${invalidErr.message})`);

  // 8. Scoped live Hyperliquid WebSocket stream
  const ticks = yield* hl
    .streamMids(['BTC', 'ETH', 'SOL', 'HYPE'])
    .pipe(
      Stream.take(2),
      Stream.runCollect,
      Effect.timeout(Duration.seconds(15)),
    );
  assert.equal(ticks.length, 2, 'Expected 2 live WebSocket ticks');
  const firstTick = ticks[0]!;
  console.log(
    `[8/8] PASS streamMids: received ${ticks.length} ticks (first: ${firstTick.updates.map((u) => `${u.coin}=${u.mid}`).join(', ')}) and closed cleanly`,
  );
});

Effect.runPromise(program.pipe(Effect.provide(CryptoExchangeLive)))
  .then(() => {
    console.log('ALL 8/8 SMOKE CHECKS PASSED');
    process.exit(0);
  })
  .catch((err: unknown) => {
    console.error('SMOKE TEST FAILED:', err);
    process.exit(1);
  });
