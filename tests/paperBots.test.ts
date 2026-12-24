import test from 'node:test';
import assert from 'node:assert/strict';
import {strategyBots} from '../src/config/strategyBots.ts';
import type {BotId} from '../src/config/strategyBots.ts';
import {planEntries, planExits} from '../src/services/paperBots.ts';
import {validateStrategy} from '../src/services/rankedStrategies.ts';
import type {BotAccount, BotMarket, BotOrder, HeldLeg, MarketContract, OptionKind, StrategyPosition, StrategyType} from '../src/services/botTypes.ts';

const NOW = Date.parse('2026-12-14T16:00:00Z');
const JAN = '2027-01-15', JUNE = '2027-06-17'; // 32 and 185 days away.
const bot = (id: BotId) => strategyBots.find(b => b.strategyId === id)!;

type Line = Omit<MarketContract, 'symbol' | 'expiration'>;
type Stock = {spot?: number; closes?: number[]; earnings?: string; chains?: Record<string, Line[] | null>};
const line = (kind: OptionKind, strike: number, bid: number | null, ask: number | null, delta: number | null, more: Partial<Line> = {}): Line =>
  ({kind, strike, bid, ask, delta, deltaSource: 'reported', iv: .5, openInterest: 1000, volume: 500, quoteAt: null, multiplier: 100, ...more});
const put = (strike: number, bid: number | null, ask: number | null, delta: number, more?: Partial<Line>) => line('PUT', strike, bid, ask, -delta, more);
const call = (strike: number, bid: number | null, ask: number | null, delta: number, more?: Partial<Line>) => line('CALL', strike, bid, ask, delta, more);

function market(stocks: Record<string, Stock>) {
  const asked: string[] = [];
  const fake: BotMarket = {
    expirations: async ticker => Object.keys(stocks[ticker]?.chains ?? {}).sort(),
    async chain(ticker, expiration) {
      asked.push(ticker + ' ' + expiration);
      const {spot = 100, chains} = stocks[ticker] ?? {}, lines = chains?.[expiration];
      if (!lines) return null;
      const side = (kind: OptionKind) => lines.filter(l => l.kind === kind).map(l => ({...l, expiration, symbol: [ticker, kind, l.strike].join(' ')}));
      return {ticker, expiration, spot, spotAsOf: null, source: 'Yahoo Delayed', retrievedAt: new Date(NOW).toISOString(), calls: side('CALL'), puts: side('PUT')};
    },
    closes: async ticker => stocks[ticker]?.closes ?? [],
    earnings: async ticker => stocks[ticker]?.earnings ?? null,
  };
  return {fake, asked};
}
const account = (more: Partial<BotAccount> = {}): BotAccount => ({cashCents: 10_000_000, holdCents: 0, freeCents: 10_000_000, strategies: [], shorts: [], lots: [], ...more});
const enter = (id: BotId, stocks: Record<string, Stock>, held?: Partial<BotAccount>, now = NOW) => planEntries(bot(id), account(held), market(stocks).fake, now);
const exit = (id: BotId, stocks: Record<string, Stock>, position: StrategyPosition, held?: Partial<BotAccount>, now = NOW) =>
  planExits(bot(id), account({strategies: [position], ...held}), market(stocks).fake, now);

const ticker = (order: BotOrder) => order.action === 'open' ? order.ticker : order.action === 'wheel' ? order.order.ticker : order.positionId;
/** An order without its free text, which must never promise a return. */
function plain(orders: BotOrder[]) {
  return orders.map(({reason, ...order}) => {
    assert.ok(reason);
    assert.doesNotMatch(reason, /month|guarantee|expected|NaN|undefined|Infinity/i);
    return order;
  });
}
const held = (type: StrategyType, legs: HeldLeg[], netCents: number, contracts = 1): StrategyPosition =>
  ({id: 'p1', type, ticker: 'AMD', contracts, openedAt: new Date(NOW), legs, netCents, feeCents: 0, holdCents: 0, maxRiskCents: 0});
const holds = (side: 'LONG' | 'SHORT', kind: OptionKind, strike: number, expiration = JAN, entryPriceCents = 100, contracts = 1): HeldLeg =>
  ({side, kind, strikeCents: strike * 100, expiration, entryPriceCents, contracts});
const wheelOrder = (name: string, kind: OptionKind, strike: number, contracts: number) =>
  ({action: 'wheel', order: {action: 'STO', ticker: name, kind, strike, expiration: JAN, contracts}});

// ---- Wheel bots ----

// 5.40 / 90 * 30 / 32 = 5.06%
const csp = [put(90, 5.4, 5.6, .30)];

test('wheel_v2 sells puts from a $20,000 slot', async () => {
  assert.deepEqual(plain(await enter('wheel_v2', {AMD: {chains: {[JAN]: csp}}})), [wheelOrder('AMD', 'PUT', 90, 2)]);
  assert.deepEqual(await enter('wheel_v2', {AMD: {spot: 300, chains: {[JAN]: [put(201, 15, 15.5, .2)]}}}), []);
});

test('wheel yield limits: 5% to 10% for v2, no upper limit for yield_max', async () => {
  const thirty = '2027-01-13', at = (bid: number) => ({AMD: {chains: {[thirty]: [put(90, bid, bid + .2, .3)]}}});
  for (const [bid, v2, max] of [[4.49, 0, 0], [4.5, 1, 1], [9, 1, 1], [9.01, 0, 1], [20, 0, 1]]) {
    assert.equal((await enter('wheel_v2', at(bid))).length, v2, 'v2 at ' + bid);
    assert.equal((await enter('yield_max', at(bid))).length, max, 'yield_max at ' + bid);
  }
});

test('wheel puts stay out of the money, at a delta of 0.35 or less and 14 to 45 days', async () => {
  for (const id of ['wheel_v2', 'yield_max'] as const) {
    assert.equal((await enter(id, {AMD: {chains: {[JAN]: [put(90, 5.4, 5.6, .35)]}}})).length, 1);
    assert.deepEqual(await enter(id, {AMD: {chains: {[JAN]: [put(90, 5.4, 5.6, .36)]}}}), []);
    assert.deepEqual(await enter(id, {AMD: {spot: 90, chains: {[JAN]: csp}}}), []);
    for (const [day, count] of [['2026-12-14', 0], ['2026-12-24', 0], ['2026-12-28', 1], ['2027-01-28', 1], ['2027-01-29', 0]] as const) {
      const days = (Date.parse(day) - Date.parse('2026-12-14')) / 86_400_000; // 0, 10, 14, 45 and 46
      const bid = Math.max(.1, Math.round(.06 * 90 * days / 30 * 100) / 100);
      assert.equal((await enter(id, {AMD: {chains: {[day]: [put(90, bid, bid * 1.05, .3)]}}})).length, count, day);
    }
  }
});

test('v2 ranks by score and uses a known earnings date, yield_max ranks by bid yield', async () => {
  const stocks = {AMD: {chains: {[JAN]: [put(97, 9, 9.3, .35, {iv: 1.4})]}}, INTC: {chains: {[JAN]: [put(85, 5.1, 5.2, .2)]}},
    MU: {chains: {[JAN]: [put(90, 5.4, 6.3, .33, {openInterest: 100, volume: 0})]}}};
  assert.deepEqual((await enter('yield_max', stocks)).map(ticker), ['AMD', 'INTC', 'MU']);
  assert.equal((await enter('wheel_v2', stocks)).map(ticker)[0], 'INTC');
  // Same contract: clear of earnings, then unknown, then earnings before expiration.
  const same = (earnings?: string) => ({earnings, chains: {[JAN]: csp}});
  assert.deepEqual((await enter('wheel_v2', {AMD: same('2027-01-05'), INTC: same(), MU: same('2027-02-05')})).map(ticker), ['MU', 'INTC', 'AMD']);
});

test('wheel holds five tickers at most, one position each, and never spends cash twice', async () => {
  const names = ['TSM', 'AMD', 'MU', 'INTC', 'C', 'F', 'GM'], stocks = Object.fromEntries(names.map(n => [n, {chains: {[JAN]: csp}}]));
  assert.deepEqual((await enter('wheel_v2', stocks)).map(ticker), ['AMD', 'C', 'F', 'GM', 'INTC']);
  const shorts = [{ticker: 'AMD', kind: 'PUT' as const, strikeCents: 9000, expiration: JAN, contracts: 2}];
  const lots = ['C', 'V', 'V'].map(t => ({ticker: t, basisCents: 9000, adjustedBasisCents: 8500, free: false}));
  assert.deepEqual((await enter('wheel_v2', stocks, {shorts, lots})).map(ticker), ['F', 'GM']);
  // Two contracts need 2 * (9,000 - 540 + 0.65) = 16,921.30, a third 8,460.65, and the 4,618.05 left buys nothing.
  assert.deepEqual(plain(await enter('wheel_v2', stocks, {freeCents: 3_000_000})), [wheelOrder('AMD', 'PUT', 90, 2), wheelOrder('C', 'PUT', 90, 1)]);
  assert.equal((await enter('wheel_v2', {AMD: stocks.AMD}, {freeCents: 846_065})).length, 1);
  assert.equal((await enter('wheel_v2', {AMD: stocks.AMD}, {freeCents: 846_064})).length, 0);
});

test('free lots get a covered call at or above the adjusted basis, or wait', async () => {
  const lot = {ticker: 'AMD', basisCents: 10_500, adjustedBasisCents: 10_000, free: true}, lots = [lot, lot, {...lot, free: false}];
  const calls = [call(99, 3, 3.1, .35), call(100, 2.6, 2.7, .31), call(104, 1.9, 2, .36)];
  for (const id of ['wheel_v2', 'yield_max'] as const) {
    assert.deepEqual(plain(await enter(id, {AMD: {spot: 95, chains: {[JAN]: [...calls, ...csp]}}}, {lots})), [wheelOrder('AMD', 'CALL', 100, 2)]);
    assert.deepEqual(await enter(id, {AMD: {spot: 95, chains: {[JAN]: [calls[0], calls[2]]}}}, {lots}), []);
    assert.deepEqual(await planExits(bot(id), account({lots}), market({}).fake, NOW), []);
  }
});

// ---- Bull put spreads ----

const shortPut = put(90, 1.6, 1.7, .28), longPut = put(85, .75, .8, .13);
// The 15% rule still holds at a risk of 4.34, which is less than 4.20 and 5% more.
const spreadOrder = (name: string, contracts: number) => ({action: 'open', type: 'bull_put_spread', ticker: name, contracts,
  maxRiskCents: Math.min(1_500_000, 43_400 * contracts),
  legs: [{side: 'SHORT', kind: 'PUT', strikeCents: 9000, expiration: JAN}, {side: 'LONG', kind: 'PUT', strikeCents: 8500, expiration: JAN}]});

test('put_spread: $5 wide for a 0.80 credit risks $420, so 35 contracts stay under $15,000', async () => {
  assert.deepEqual(plain(await enter('put_spread', {AMD: {chains: {[JAN]: [shortPut, longPut]}}})), [spreadOrder('AMD', 35)]);
});

test('every opening leg passes the common filter', async () => {
  const count = async (short: Partial<Line>, long: Partial<Line> = {}) =>
    (await enter('put_spread', {AMD: {chains: {[JAN]: [{...shortPut, ...short}, {...longPut, ...long}]}}})).length;
  assert.equal(await count({openInterest: 100}, {openInterest: 50}), 1);
  assert.equal(await count({}, {bid: .07, ask: .09}), 1, 'a spread of exactly 25% passes');
  const refused: [string, Partial<Line>, Partial<Line>?][] = [['crossed', {ask: 1.5}], ['locked', {ask: 1.6}], ['no ask', {ask: null}], ['no bid', {bid: null}],
    ['wide', {}, {bid: .69, ask: .9}], ['thin short', {openInterest: 99}], ['thin long', {}, {openInterest: 49}], ['unknown interest', {openInterest: null}],
    ['no IV', {iv: null}], ['IV of zero', {}, {iv: 0}], ['odd multiplier', {multiplier: 10}], ['no delta', {delta: null}],
    ['short delta high', {delta: -.301}], ['short delta low', {delta: -.249}], ['long delta high', {}, {delta: -.151}], ['long delta low', {}, {delta: -.099}],
    ['bid under 0.05', {}, {bid: .04, ask: .05}]];
  for (const [name, short, long] of refused) assert.equal(await count(short, long), 0, name);
});

test('put_spread needs 15% of the risk, a width of $5 to $10 and 14 to 45 days', async () => {
  const count = async (lines: Line[], day = JAN) => (await enter('put_spread', {AMD: {chains: {[day]: lines}}})).length;
  assert.equal(await count([put(90, 1.45, 1.5, .28), longPut]), 0); // 0.65 / 4.35 = 14.9%
  assert.equal(await count([put(90, 1.46, 1.5, .28), longPut]), 1); // 0.66 / 4.34 = 15.2%
  assert.equal(await count([put(90, 1.55, 1.6, .28), put(84.25, .75, .8, .13)]), 1); // 0.75 / 5.00 = 15%
  assert.equal(await count([shortPut, put(86, .75, .8, .13)]), 0);
  assert.equal(await count([put(90, 3, 3.1, .28), put(80, .75, .8, .13)]), 1);
  assert.equal(await count([put(90, 3, 3.1, .28), put(79, .75, .8, .13)]), 0);
  for (const [day, expected] of [['2026-12-14', 0], ['2026-12-24', 0], ['2026-12-28', 1], ['2027-01-28', 1], ['2027-01-29', 0]] as const) {
    assert.equal(await count([shortPut, longPut], day), expected, day);
  }
});

test('put_spread keeps six positions and the total risk with fees inside free cash', async () => {
  const names = ['AAPL', 'AMD', 'C', 'F', 'GM', 'INTC', 'MU', 'V'], stocks = Object.fromEntries(names.map(n => [n, {chains: {[JAN]: [shortPut, longPut]}}]));
  assert.deepEqual(plain(await enter('put_spread', stocks)), names.slice(0, 6).map(n => spreadOrder(n, 35)));
  const open = held('bull_put_spread', [holds('SHORT', 'PUT', 90), holds('LONG', 'PUT', 85)], 8000);
  const five = ['AMD', 'SPY', 'QQQ', 'IWM', 'TSM'].map(t => ({...open, id: t, ticker: t}));
  assert.deepEqual((await enter('put_spread', stocks, {strategies: five})).map(ticker), ['AAPL']);
  assert.deepEqual(await enter('put_spread', stocks, {strategies: [...five, {...open, ticker: 'V'}]}), []);
  // The first order may take 15,000 + 45.50. The 4,954.50 left pays for 11 at 434 + 1.30.
  assert.deepEqual(plain(await enter('put_spread', stocks, {freeCents: 2_000_000})), [spreadOrder('AAPL', 35), spreadOrder('AMD', 11)]);
  assert.deepEqual(plain(await enter('put_spread', stocks, {freeCents: 43_530})), [spreadOrder('AAPL', 1)]);
  assert.deepEqual(await enter('put_spread', stocks, {freeCents: 43_529}), []);
});

test('put_spread closes at half of the credit or 7 days, also with a worthless wing', async () => {
  const at = (day: string, shortAsk: number, longBid: number | null) => exit('put_spread', {AMD: {chains: {[day]: [put(90, shortAsk - .05, shortAsk, .1), put(85, longBid, (longBid ?? 0) + .05, .05)]}}},
    held('bull_put_spread', [holds('SHORT', 'PUT', 90, day, 160, 2), holds('LONG', 'PUT', 85, day, 80, 2)], 16_000, 2));
  const close = [{action: 'close', positionId: 'p1'}];
  assert.deepEqual(await at(JAN, .51, .1), []);
  assert.deepEqual(plain(await at(JAN, .5, .1)), close);
  assert.deepEqual(plain(await at(JAN, .4, 0)), close);
  assert.deepEqual(plain(await at(JAN, .4, null)), close);
  assert.deepEqual(await at('2026-12-22', 2, .1), []);
  assert.deepEqual(plain(await at('2026-12-21', 2, .1)), close);
  assert.deepEqual(plain(await at('2026-12-21', 5, 0)), close);
});

test('no usable quote plans no exit', async () => {
  const day = '2026-12-21', position = held('bull_put_spread', [holds('SHORT', 'PUT', 90, day), holds('LONG', 'PUT', 85, day)], 8000);
  const long = put(85, .1, .2, .05);
  // 0.05 against 5.00 is no price: at seven days it would book the full loss of a spread that is out of the money.
  assert.deepEqual(await exit('put_spread', {AMD: {chains: {[day]: [put(90, .05, 5, .1), put(85, 0, .05, .05)]}}}, position), []);
  assert.equal((await exit('put_spread', {AMD: {chains: {[day]: [put(90, .05, .15, .1), put(85, 0, .05, .05)]}}}, position)).length, 1);
  for (const lines of [null, [], [long], [put(90, .1, null, .1), long], [put(90, .3, .2, .1), long], [put(90, 0, 0, .1), long]]) {
    assert.deepEqual(await exit('put_spread', {AMD: {chains: {[day]: lines}}}, position), []);
  }
});

// ---- Iron condors ----

const condorLines = (iv = .5) => [put(94, 3, 3.1, .2), put(89, 2.3, 2.4, .17), call(106, 2.5, 2.6, .2), call(111, 1.9, 2, .16), call(116, 1.4, 1.5, .12)].map(l => ({...l, iv}));

test('iron_condor: two $5 wings for a 1.10 credit risk $390, so 38 contracts', async () => {
  assert.deepEqual(plain(await enter('iron_condor', {SPY: {chains: {[JAN]: condorLines()}}})), [{action: 'open', type: 'iron_condor', ticker: 'SPY', contracts: 38,
    maxRiskCents: 1_500_000, legs: [{side: 'SHORT', kind: 'PUT', strikeCents: 9400, expiration: JAN}, {side: 'LONG', kind: 'PUT', strikeCents: 8900, expiration: JAN},
      {side: 'SHORT', kind: 'CALL', strikeCents: 10_600, expiration: JAN}, {side: 'LONG', kind: 'CALL', strikeCents: 11_100, expiration: JAN}]}]);
});

test('iron_condor risk follows the wider wing', async () => {
  const lines = condorLines().filter(l => l.strike !== 111); // 0.60 + 1.00 on a $10 wing risks $840.
  const [order] = await enter('iron_condor', {SPY: {chains: {[JAN]: lines}}});
  assert.ok(order.action === 'open');
  assert.deepEqual([order.contracts, order.maxRiskCents], [17, 1_499_400]);
});

test('iron_condor takes the three index funds first, then stocks by volatility', async () => {
  const stock = (iv: number) => ({chains: {[JAN]: condorLines(iv)}});
  const stocks = {AMD: stock(.4), MU: stock(.9), COIN: stock(.7), F: stock(.3), GLD: stock(2), IWM: stock(.1), QQQ: stock(.1), SPY: stock(.1)};
  assert.deepEqual((await enter('iron_condor', stocks)).map(ticker), ['SPY', 'QQQ', 'IWM', 'MU', 'COIN', 'AMD']);
});

test('iron_condor refuses other deltas and fewer than 21 days', async () => {
  const count = async (lines: Line[], day = JAN) => (await enter('iron_condor', {SPY: {chains: {[day]: lines}}})).length;
  const [first, ...rest] = condorLines();
  assert.equal(await count([{...first, delta: -.22}, ...rest]), 1);
  assert.equal(await count([{...first, delta: -.23}, ...rest]), 0);
  assert.equal(await count([{...first, delta: -.17}, ...rest]), 0);
  assert.equal(await count(condorLines(), '2027-01-04'), 1);
  assert.equal(await count(condorLines(), '2026-12-31'), 0);
});

test('iron_condor closes at half of the most it can make or at 14 days', async () => {
  const at = (day: string, ask: number) => exit('iron_condor', {AMD: {chains: {[day]: [put(94, .25, .3, .1), put(89, 0, .1, .05), call(106, ask - .05, ask, .1), call(111, .05, .15, .05)]}}},
    held('iron_condor', [holds('SHORT', 'PUT', 94, day), holds('LONG', 'PUT', 89, day), holds('SHORT', 'CALL', 106, day), holds('LONG', 'CALL', 111, day)], 11_000));
  assert.deepEqual(await at(JAN, .31), []);
  assert.equal((await at(JAN, .3)).length, 1);
  assert.deepEqual(await at('2026-12-29', 3), []);
  assert.equal((await at('2026-12-28', 3)).length, 1);
});

// ---- Trend debit spreads ----

const rising = (step = .5, days = 60) => Array.from({length: days}, (_, i) => 70 + i * step), falling = rising().reverse();
const callPair = [call(98, 5.9, 6, .6), call(105, 2.8, 2.9, .35)], putPair = [put(102, 5.9, 6, .6), put(95, 2.8, 2.9, .35)];

test('debit_trend buys calls in an uptrend and puts in a downtrend: 3.20 each, 31 contracts under $10,000', async () => {
  const lines = [...callPair, ...putPair], order = (type: string, kind: string, long: number, short: number) => [{action: 'open', type, ticker: 'AMD', contracts: 31,
    maxRiskCents: 1_000_000, legs: [{side: 'LONG', kind, strikeCents: long, expiration: JAN}, {side: 'SHORT', kind, strikeCents: short, expiration: JAN}]}];
  assert.deepEqual(plain(await enter('debit_trend', {AMD: {closes: rising(), chains: {[JAN]: lines}}})), order('bull_call_spread', 'CALL', 9800, 10_500));
  assert.deepEqual(plain(await enter('debit_trend', {AMD: {closes: falling, chains: {[JAN]: lines}}})), order('bear_put_spread', 'PUT', 10_200, 9500));
});

test('debit_trend needs 50 closes, an agreeing last close and the right deltas', async () => {
  const count = async (closes: number[], lines = callPair) => (await enter('debit_trend', {AMD: {closes, chains: {[JAN]: lines}}})).length;
  assert.equal(await count(rising(.5, 50)), 1);
  assert.equal(await count(rising(.5, 49)), 0);
  assert.equal(await count([...rising().slice(0, -1), 80]), 0);
  assert.equal(await count(Array(60).fill(100)), 0);
  assert.equal(await count(rising(), [{...callPair[0], delta: .66}, callPair[1]]), 0);
  assert.equal(await count(rising(), [callPair[0], {...callPair[1], delta: .29}]), 0);
});

test('debit_trend takes the strongest trends first and loads no more chains than it needs', async () => {
  const names = ['AAPL', 'AMD', 'C', 'F', 'GM', 'INTC', 'MU', 'NKE', 'TGT', 'V'];
  const {fake, asked} = market(Object.fromEntries(names.map((n, i) => [n, {closes: rising(.1 + i / 10), chains: {[JAN]: callPair}}])));
  const orders = await planEntries(bot('debit_trend'), account(), fake, NOW);
  assert.deepEqual(orders.map(ticker), ['V', 'TGT', 'NKE', 'MU', 'INTC', 'GM']);
  assert.equal(asked.length, 8);
});

test('debit_trend exits at 65% of the possible gain, 55% of the cost or 7 days', async () => {
  // Paid 3.20 for a width of 7: the gain exit is a value of 3.20 + 2.47, the stop 1.76.
  const at = (value: number, day = JAN) => exit('debit_trend', {AMD: {chains: {[day]: [call(98, 1 + value, 1.1 + value, .6), call(105, .95, 1, .3)]}}},
    held('bull_call_spread', [holds('LONG', 'CALL', 98, day), holds('SHORT', 'CALL', 105, day)], -32_000));
  assert.deepEqual(await at(5.66), []);
  assert.equal((await at(5.67)).length, 1);
  assert.deepEqual(await at(1.77), []);
  assert.equal((await at(1.76)).length, 1);
  assert.deepEqual(await at(3.2, '2026-12-22'), []);
  assert.equal((await at(3.2, '2026-12-21')).length, 1);
});

// ---- PMCC diagonals ----

const longCall = call(85, 19, 19.5, .78), shortCall = call(108, 1.5, 1.6, .28);
const pmccStock = (short = shortCall, long = longCall): Stock => ({closes: rising(), chains: {[JAN]: [short], [JUNE]: [long]}});

test('pmcc: a net debit of 18.00 gives 11 contracts under $20,000', async () => {
  assert.deepEqual(plain(await enter('pmcc', {AMD: pmccStock()})), [{action: 'open', type: 'pmcc_diagonal', ticker: 'AMD', contracts: 11, maxRiskCents: 2_000_000,
    legs: [{side: 'LONG', kind: 'CALL', strikeCents: 8500, expiration: JUNE}, {side: 'SHORT', kind: 'CALL', strikeCents: 10_800, expiration: JAN}]}]);
});

test('pmcc refuses a short strike under the cost, other deltas and a downtrend, and asks for far chains last', async () => {
  const count = async (stock: Stock) => (await enter('pmcc', {AMD: stock})).length;
  assert.equal(await count(pmccStock({...shortCall, strike: 103})), 1); // 85 + 18
  assert.equal(await count(pmccStock({...shortCall, strike: 102.5})), 0);
  assert.equal(await count(pmccStock({...shortCall, delta: .31})), 0);
  assert.equal(await count(pmccStock(shortCall, {...longCall, delta: .81})), 0);
  assert.equal(await count({...pmccStock(), closes: falling}), 0);
  const {fake, asked} = market({AMD: pmccStock({...shortCall, openInterest: 10})});
  assert.deepEqual(await planEntries(bot('pmcc'), account(), fake, NOW), []);
  assert.deepEqual(asked, ['AMD ' + JAN]);
});

test('pmcc holds five positions and keeps $10,000 to buy short calls back', async () => {
  const stocks = Object.fromEntries(['AAPL', 'AMD', 'C', 'F', 'GM', 'INTC'].map(n => [n, pmccStock()]));
  // Four take 20,014.30 each. The 9,942.80 left of $90,000 pays for five at 1,890 + 1.30.
  assert.deepEqual((await enter('pmcc', stocks)).map(o => o.action === 'open' && o.contracts), [11, 11, 11, 11, 5]);
  assert.equal((await enter('pmcc', stocks, {freeCents: 100_000_000})).length, 5);
});

const diagonal = (short: HeldLeg | null = holds('SHORT', 'CALL', 108, JAN, 150), longDay = JUNE) =>
  held('pmcc_diagonal', [holds('LONG', 'CALL', 85, longDay, 1950), ...(short ? [short] : [])], short ? -180_000 : -187_500);
const NEXT = '2027-01-08'; // 25 days.
const rollMarket = (ask: number, nextStrike = 110) => ({AMD: {chains: {[JAN]: [call(108, ask - .05, ask, .1)], [NEXT]: [call(nextStrike, 1.2, 1.3, .26)], [JUNE]: [longCall]}}});
const roll = (strike: number | null) => [{action: 'roll_short', positionId: 'p1', next: strike && {side: 'SHORT', kind: 'CALL', strikeCents: strike * 100, expiration: NEXT}}];

test('pmcc buys the short back at half of its premium or 7 days and rolls it', async () => {
  assert.deepEqual(await exit('pmcc', rollMarket(.76), diagonal()), []);
  assert.deepEqual(plain(await exit('pmcc', rollMarket(.75), diagonal())), roll(110));
  // 85 + 18 paid + 0.75 now - 1.20 taken in = 102.55
  assert.deepEqual(plain(await exit('pmcc', rollMarket(.75, 102.55), diagonal())), roll(102.55));
  assert.deepEqual(plain(await exit('pmcc', rollMarket(.75, 102.5), diagonal())), roll(null));
  for (const [day, count] of [['2026-12-22', 0], ['2026-12-21', 1]] as const) {
    const stocks = {AMD: {chains: {...rollMarket(1).AMD.chains, [day]: [call(108, 1.4, 1.5, .4)]}}};
    assert.equal((await exit('pmcc', stocks, diagonal(holds('SHORT', 'CALL', 108, day, 150)))).length, count, day);
  }
});

test('pmcc sells a short again later, and only buys back what it can pay for', async () => {
  assert.deepEqual(plain(await exit('pmcc', rollMarket(1), diagonal(null))), roll(110));
  assert.deepEqual(await exit('pmcc', rollMarket(1, 90), diagonal(null)), []);
  // The buyback is 75.65 with its fee. A next call pays for it.
  assert.equal((await exit('pmcc', rollMarket(.75, 90), diagonal(), {freeCents: 7565})).length, 1);
  assert.equal((await exit('pmcc', rollMarket(.75, 90), diagonal(), {freeCents: 7564})).length, 0);
  assert.equal((await exit('pmcc', rollMarket(.75), diagonal(), {freeCents: 0})).length, 1);
});

test('pmcc closes everything once the long call has 60 days', async () => {
  const day = '2027-02-16', stocks = {AMD: {chains: {[JAN]: [call(108, 1, 1.1, .2)], [day]: [longCall]}}}, position = diagonal(undefined, day);
  assert.deepEqual(await exit('pmcc', stocks, position, {}, Date.parse('2026-12-17T16:00:00Z')), []);
  assert.deepEqual(plain(await exit('pmcc', stocks, position, {}, Date.parse('2026-12-18T16:00:00Z'))), [{action: 'close', positionId: 'p1'}]);
  assert.deepEqual(await exit('pmcc', {AMD: {chains: {[day]: [longCall]}}}, position, {}, Date.parse('2026-12-18T16:00:00Z')), []);
});

// ---- All bots ----

test('the risk limit leaves 5% for a price move, never past the cap or a rule', async () => {
  const limit = async (id: BotId, stock: Stock, name = 'AMD') => {
    const [order] = await enter(id, {[name]: stock});
    assert.ok(order.action === 'open');
    return [order.contracts, order.maxRiskCents];
  };
  const ten = {openInterest: 100}; // Ten contracts, well under every cap.
  // Risk 3.00 of 5: 5% more is 3.15, and the 15% rule would allow 4.34.
  assert.deepEqual(await limit('put_spread', {chains: {[JAN]: [put(90, 2.8, 2.9, .28, ten), longPut]}}), [10, 315_000]);
  assert.deepEqual(await limit('put_spread', {chains: {[JAN]: [{...shortPut, ...ten}, longPut]}}), [10, 434_000]);
  // Exactly 15% leaves no room at all.
  assert.deepEqual(await limit('put_spread', {chains: {[JAN]: [put(90, 1.55, 1.6, .28, ten), put(84.25, .75, .8, .13)]}}), [10, 500_000]);
  assert.deepEqual(await limit('debit_trend', {closes: rising(), chains: {[JAN]: [callPair[0], {...callPair[1], ...ten}]}}), [10, 336_000]);
  // Paid 6.80 for a width of 7: the limit stays below the width.
  assert.deepEqual(await limit('debit_trend', {closes: rising(), chains: {[JAN]: [call(98, 9.4, 9.6, .6), {...callPair[1], ...ten}]}}), [10, 699_000]);
  assert.deepEqual(await limit('pmcc', pmccStock({...shortCall, ...ten})), [10, 1_890_000]);
  assert.deepEqual(await limit('pmcc', pmccStock({...shortCall, ...ten, strike: 103.5})), [10, 1_850_000]);
  assert.deepEqual(await limit('pmcc', pmccStock({...shortCall, ...ten, strike: 103})), [10, 1_800_000]);
});

test('an order is at most a tenth of the open interest of its thinnest leg', async () => {
  const size = async (id: BotId, stock: Stock, more?: Partial<BotAccount>) => {
    const [order] = await enter(id, {SPY: stock}, more);
    return order.action === 'open' ? order.contracts : order.action === 'wheel' ? order.order.contracts : 0;
  };
  for (const [openInterest, contracts] of [[50, 5], [59, 5], [60, 6]]) {
    const thin = {openInterest};
    assert.equal(await size('put_spread', {chains: {[JAN]: [shortPut, {...longPut, ...thin}]}}), contracts);
    assert.equal(await size('iron_condor', {chains: {[JAN]: condorLines().map(l => l.strike === 111 || l.strike === 116 ? {...l, ...thin} : l)}}), contracts);
    assert.equal(await size('debit_trend', {closes: rising(), chains: {[JAN]: [{...callPair[0], ...thin}, callPair[1]]}}), contracts);
    assert.equal(await size('pmcc', pmccStock(shortCall, {...longCall, ...thin})), contracts);
  }
  for (const id of ['wheel_v2', 'yield_max'] as const) for (const [openInterest, contracts] of [[100, 10], [109, 10], [110, 11]]) {
    assert.equal(await size(id, {spot: 10, chains: {[JAN]: [put(9, .55, .6, .3, {openInterest})]}}), contracts);
    const lots = Array(12).fill({ticker: 'SPY', basisCents: 900, adjustedBasisCents: 900, free: true});
    assert.equal(await size(id, {spot: 10, chains: {[JAN]: [call(11, .5, .55, .3, {openInterest})]}}, {lots}), contracts);
  }
  // A roll cannot change the size of the position, so a thin contract is no next short.
  const legs = [holds('LONG', 'CALL', 85, JUNE, 1950, 11), holds('SHORT', 'CALL', 108, JAN, 150, 11)];
  for (const [openInterest, next] of [[109, null], [110, 110]] as const) {
    const stock = {chains: {...rollMarket(.75).AMD.chains, [NEXT]: [call(110, 1.2, 1.3, .26, {openInterest})]}};
    assert.deepEqual(plain(await exit('pmcc', {AMD: stock}, held('pmcc_diagonal', legs, -1_980_000, 11))), roll(next));
  }
});

const everything = (reverse: boolean) => Object.fromEntries(['V', 'MU', 'SPY', 'AMD', 'F', 'C', 'TSM', 'GM'].map(name => {
  const near = [...csp, shortPut, longPut, put(80, .3, .35, .1), ...condorLines(), ...callPair, shortCall, call(109, 1.5, 1.6, .28)];
  return [name, {closes: rising(), chains: {[NEXT]: reverse ? [...near].reverse() : near, [JAN]: reverse ? [...near].reverse() : near, [JUNE]: [longCall]}}];
}).sort(() => reverse ? -1 : 1));

test('the order of a feed never changes a plan, and four tickers at most load at once', async () => {
  for (const definition of strategyBots) {
    const {fake} = market(everything(false));
    let loading = 0, most = 0;
    const slow = <A extends unknown[], T>(read: (...args: A) => Promise<T>) => async (...args: A) => {
      most = Math.max(most, ++loading);
      await new Promise(resolve => setImmediate(resolve));
      loading--;
      return read(...args);
    };
    const first = await planEntries(definition, account(), {expirations: slow(fake.expirations), chain: slow(fake.chain), closes: slow(fake.closes), earnings: slow(fake.earnings)}, NOW);
    assert.ok(first.length > 1, definition.strategyId);
    for (const order of first) if (order.action === 'open') {
      const width = order.type === 'bull_put_spread' || order.type === 'iron_condor' ? Math.max(...[0, 2].filter(i => order.legs[i])
        .map(i => Math.abs(order.legs[i].strikeCents - order.legs[i + 1].strikeCents))) : 0;
      assert.equal(validateStrategy(order.type, order.legs, order.contracts, width * 100 * order.contracts - order.maxRiskCents, NOW), null);
    }
    assert.ok(most <= 4);
    assert.deepEqual(await planEntries(definition, account(), market(everything(true)).fake, NOW), first);
  }
});

test('a missing chain or an empty feed plans nothing', async () => {
  for (const {strategyId} of strategyBots) {
    assert.deepEqual(await enter(strategyId, {}), []);
    assert.deepEqual(await enter(strategyId, {AMD: {closes: rising(), chains: {[JAN]: null, [JUNE]: null}}, SPY: {chains: {[JAN]: null}}}), []);
  }
});
