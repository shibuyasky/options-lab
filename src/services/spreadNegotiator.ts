// Suggests limit prices between the bid and the ask. Deterministic and review only: it never places an order.
// Browser copy: public/components/spreadNegotiator.js. tests/spread-negotiator.test.ts checks the two stay identical.
// Prices are integer cents inside, so every result is an exact tradable tick.

export type Side = 'sell_to_open' | 'buy_to_close';
export type Quote = {bid: number | null; ask: number | null; last?: number | null; side?: Side; openInterest?: number | null; volume?: number | null};
export type Trade = Quote & {kind?: 'CALL' | 'PUT'; spot?: number | null; strike?: number | null; avgCostBasis?: number | null; dte?: number | null; contracts?: number};
export type Odds = {key: 'instant' | 'high' | 'moderate' | 'patient' | 'unlikely'; label: string};
export type Rung = {key: 'start' | 'target' | 'limit'; label: string; price: number; note: string; odds: Odds};
export type Negotiation = {
  ok: boolean; side: Side; tick: number | null; natural: number | null; mid: number | null; spreadPct: number | null;
  quality: {label: string; tone: 'good' | 'warn' | 'bad'}; rungs: Rung[]; start: number | null; target: number | null; limit: number | null;
  warnings: string[]; playbook: string;
};

/** Above this share of the midpoint the quote is called wide; above VERY_WIDE the midpoint itself is a guess. */
export const WIDE = 15;
export const VERY_WIDE = 50;
const toCents = (value: number) => Math.round(value * 100);
const usd = (value: number) => '$' + (value / 100).toFixed(2);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Tick in cents at `price`, read from the quotes: a price off the nickel proves penny ticks, and above $3 one off the dime proves nickels.
 * shortcut: a penny class quoted on round nickels gets the coarser tick, which is still tradable. Use an exchange tick list when the feed sends one.
 */
export function tickCents(bid: number, ask: number, price = (bid + ask) / 2) {
  const quotes = [bid, ask].filter(value => value > 0 && (price < 300 || value >= 300));
  if (quotes.some(value => value % 5)) return 1;
  return price < 300 || quotes.some(value => value % 10) ? 5 : 10;
}

const round = {down: (value: number) => Math.floor(value + 1e-6), up: (value: number) => Math.ceil(value - 1e-6), near: (value: number) => Math.round(value)};
/** Nearest tradable price inside [bid, ask]. The bid and ask are always valid prices. */
export function snapPrice(price: number, bid: number, ask: number, way: keyof typeof round = 'near') {
  const low = toCents(bid), high = toCents(ask), raw = Math.min(high, Math.max(low, price * 100));
  if (!Number.isFinite(raw)) return null;
  const tick = tickCents(low, high, raw);
  return Math.min(high, Math.max(low, round[way](raw / tick) * tick)) / 100;
}

/** Next tradable price up or down from `price`, inside [bid, ask]. */
export function stepPrice(price: number, direction: 1 | -1, bid: number, ask: number) {
  const low = toCents(bid), high = toCents(ask), at = toCents(price), tick = tickCents(low, high, direction < 0 ? at - 1 : at);
  const next = direction > 0 ? (Math.floor(at / tick) + 1) * tick : (Math.ceil(at / tick) - 1) * tick;
  return Math.min(high, Math.max(low, next)) / 100;
}

/** Rule of thumb from where the limit sits in the spread. It is not a probability from order-book data. */
export function fillOdds(price: number, bid: number, ask: number, side: Side = 'sell_to_open'): Odds {
  const sell = side !== 'buy_to_close', width = ask - bid;
  const reach = width > 0 ? (sell ? price - bid : ask - price) / width : 0;
  if (reach < .02) return {key: 'instant', label: 'Instant'};
  if (reach <= .2) return {key: 'high', label: 'High'};
  if (reach <= .55) return {key: 'moderate', label: 'Moderate'};
  if (reach < .85) return {key: 'patient', label: 'Patient'};
  return {key: 'unlikely', label: reach > .98 ? (sell ? 'Unlikely at Ask' : 'Unlikely at Bid') : (sell ? 'Unlikely — near Ask' : 'Unlikely — near Bid')};
}

export function negotiate(quote: Quote): Negotiation {
  const side: Side = quote.side === 'buy_to_close' ? 'buy_to_close' : 'sell_to_open', sell = side === 'sell_to_open';
  const none = (warning: string): Negotiation => ({ok: false, side, tick: null, natural: null, mid: null, spreadPct: null, quality: {label: 'No usable quote', tone: 'bad'},
    rungs: [], start: null, target: null, limit: null, warnings: [warning], playbook: ''});
  if (!finite(quote.bid) || !finite(quote.ask) || quote.bid < 0 || quote.ask <= 0) return none('No usable bid and ask, so no limit price can be suggested.');
  const bid = toCents(quote.bid), ask = toCents(quote.ask), width = ask - bid;
  if (width < 0) return none('Crossed quote: the bid is above the ask. Refresh before choosing a price.');
  if (sell && bid === 0) return none('No bid: nobody is offering to buy this contract, so any credit is a guess.');
  const mid = (bid + ask) / 2, tick = tickCents(bid, ask, mid), spread = 100 * width / mid;
  const thin = finite(quote.openInterest) && quote.openInterest < 50 || quote.volume === 0;
  const snap = (value: number, way: keyof typeof round) => toCents(snapPrice(value / 100, bid / 100, ask / 100, way)!);
  // Balanced books meet in the middle. A thin one is nudged toward the side that fills.
  const lean = thin ? .4 : .5, roomy = width >= 4 * tick;
  let target: number, start: number, limit: number;
  if (sell) {
    target = snap(bid + width * lean, 'down');
    limit = roomy ? bid + tick : bid;
    start = Math.max(target, Math.min(ask - tick, Math.max(target + tick, snap(bid + width * 2 / 3, 'near'))));
  } else {
    target = Math.max(tick, snap(ask - width * lean, 'up'));
    limit = roomy ? ask - tick : ask;
    start = Math.min(target, Math.max(bid + tick, Math.min(target - tick, snap(ask - width * 2 / 3, 'near'))));
  }
  const rung = (key: Rung['key'], label: string, cents: number, note: string): Rung => ({key, label, price: cents / 100, note, odds: fillOdds(cents, bid, ask, side)});
  const rungs = sell ? [rung('start', 'Start / Stretch', start, 'Patient · Lower fill odds'), rung('target', 'Sweet Spot / Target', target, 'Recommended · Best value'),
    rung('limit', 'Floor / Fast Fill', limit, 'Fast fill · Worst acceptable')] :
    [rung('start', 'Start / Patient', start, 'Patient · Lower fill odds'), rung('target', 'Sweet Spot / Target', target, 'Recommended · Best value'),
      rung('limit', 'Ceiling / Fast Fill', limit, 'Fast fill · Most to pay')];
  const warnings: string[] = [];
  if (spread > VERY_WIDE) warnings.push('Very wide spread (' + spread.toFixed(0) + '% of mid). The midpoint is an estimate, not a price anyone has offered.');
  else if (spread > WIDE) warnings.push('Wide spread (' + spread.toFixed(0) + '% of mid). Use a limit order, and expect a partial walk to the ' + (sell ? 'bid.' : 'ask.'));
  if (thin) warnings.push('Thin trading, so the target leans toward the ' + (sell ? 'bid.' : 'ask.'));
  if (!sell && bid === 0) warnings.push('No bid: the option may expire worthless, so compare paying to close with waiting.');
  if (width && sell) warnings.push('The full ask (' + usd(ask) + ') is what sellers hope for. Buyers rarely pay it, so a limit there usually sits unfilled.');
  const walk = usd(Math.abs(start - target)), worst = usd(sell ? bid : ask);
  const playbook = !width ? 'Bid and ask match at ' + usd(bid) + ', so there is nothing to negotiate.' :
    start === target ? 'The market is ' + (width <= tick ? 'one tick' : 'a few ticks') + ' wide. Use ' + usd(target) + '.' :
      sell ? 'Try ' + usd(start) + ' first; if unfilled after 30–60s, walk down ' + walk + ' to ' + usd(target) + ' sweet spot. Don’t settle for ' + worst + ' bid unless urgent.' :
        'Bid ' + usd(start) + ' first; if unfilled after 30–60s, walk up ' + walk + ' to ' + usd(target) + ' sweet spot. Don’t pay the ' + worst + ' ask unless urgent.';
  return {ok: true, side, tick: tick / 100, natural: (sell ? bid : ask) / 100, mid: mid / 100, spreadPct: spread,
    quality: spread > VERY_WIDE ? {label: 'Very wide', tone: 'bad'} : spread > WIDE ? {label: 'Wide', tone: 'warn'} : {label: spread <= 5 ? 'Tight' : 'Fair', tone: 'good'},
    rungs, start: start / 100, target: target / 100, limit: limit / 100, warnings, playbook};
}

/** What one limit price is worth. Dollars cover all contracts; null means an input is missing, never zero. */
export function limitMetrics(price: number, trade: Trade) {
  const {kind = 'CALL', side = 'sell_to_open', bid, ask, spot, strike, avgCostBasis, dte, contracts = 1} = trade;
  const at = toCents(price), sell = side !== 'buy_to_close', natural = sell ? bid : ask;
  const gain = finite(natural) ? (sell ? at - toCents(natural) : toCents(natural) - at) : null;
  const held = kind === 'CALL' && finite(avgCostBasis) && avgCostBasis > 0, cost = held ? avgCostBasis : spot;
  // Returns follow the Wheel rule: puts on the cash reserved, calls on the current value of the shares.
  const capital = kind === 'PUT' ? strike : spot;
  const term = finite(capital) && capital > 0 ? at / capital : null;
  const base = kind === 'PUT' ? strike : cost;
  const known = finite(base) && base > 0;
  return {
    total: at * contracts, extraDollarsVsNatural: gain === null ? null : gain * contracts,
    pctBoostVsNatural: gain === null || !finite(natural) || !(natural > 0) ? null : 100 * gain / toCents(natural),
    termReturnPct: term, monthlyPct: term !== null && finite(dte) && dte > 0 ? term * 30 / dte : null,
    breakeven: known ? (Math.round(base * 100) - at) / 100 : null,
    maxProfit: kind === 'PUT' ? at * contracts : known && finite(strike) ? Math.round((strike - base) * 10000 + at * 100) / 100 * contracts : null,
    basisSource: kind === 'PUT' ? 'strike' : held ? 'average cost' : 'today’s price',
  };
}

/** Net credit per share for a roll: buy back the old call, sell the new one. Both at target, and both at the natural price. */
export function rollCredit(close: Quote, open: Quote) {
  const out = negotiate({...close, side: 'buy_to_close'}), back = negotiate({...open, side: 'sell_to_open'});
  return out.ok && back.ok ? {target: (toCents(back.target!) - toCents(out.target!)) / 100, natural: (toCents(back.natural!) - toCents(out.natural!)) / 100} : null;
}
