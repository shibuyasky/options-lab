// Background Covered Call watch. The portfolio and job share public/components/ccSignals.js.
import {timingSafeEqual} from 'node:crypto';
import {CC_RULES, scanCcSignals, scoreLabel} from '../../public/components/ccSignals.js';
import type {CcChain, CcContract, CcLot, CcSignal} from '../../public/components/ccSignals.js';
import {marketDate} from '../market-date.ts';
import {hash} from '../security.ts';
import {deliver} from './alertDelivery.ts';
import type {AlertMessage} from './alertDelivery.ts';
import {equityChart} from './equityChart.ts';
import {equityTape} from './equityTape.ts';
import {marketState} from './marketCalendar.ts';
import {marketDataEngine} from './marketDataEngine.ts';
import {tradierKey} from './marketDataFeeds.ts';
import {usesAlpaca} from './alpacaMarketData.ts';

const MAX_TICKERS = 10;

/** Fails closed: an unset or short CRON_SECRET authorizes nobody. */
export function cronAuthorized(header: string | undefined) {
  const secret = process.env.CRON_SECRET?.trim() ?? '';
  return secret.length >= 16 && timingSafeEqual(Buffer.from(hash(header ?? '')), Buffer.from(hash('Bearer ' + secret)));
}

/** ALERT_CC_TICKERS: `FIGR` (watchlist) or `NVDA:200:48.10` (shares and average cost). Malformed entries are dropped. */
export function watchedLots(raw = process.env.ALERT_CC_TICKERS ?? '') {
  const lots: CcLot[] = [], watch: string[] = [];
  for (const entry of raw.split(',').slice(0, MAX_TICKERS)) {
    const match = /^([A-Z][A-Z0-9.-]{0,14})(?::(\d{1,7}):(\d{1,7}(?:\.\d{1,4})?))?$/.exec(entry.trim().toUpperCase());
    if (!match) continue;
    const [, ticker, shares, basis] = match;
    if (shares) lots.push({ticker, shares: Number(shares), capacity: Math.floor(Number(shares) / 100), basis: Number(basis)});
    else watch.push(ticker);
  }
  return {lots, watch};
}

/** For the settings readout. Booleans only. */
/** Alerts need reported delta. Yahoo sends none, so without Tradier or Alpaca every contract is rejected. */
export const greeksFeed = () => Boolean(tradierKey()) || usesAlpaca();
export function watchConfigured() {
  const {lots, watch} = watchedLots();
  return {cronSecret: (process.env.CRON_SECRET?.trim() ?? '').length >= 16, tickers: lots.length + watch.length > 0, greeksFeed: greeksFeed()};
}

const contractLine = (c: CcContract) => `Sell $${c.strike} call · ${c.expiration} · ${c.dte} DTE · Δ ${c.delta.toFixed(2)} · bid $${c.bid.toFixed(2)} · ` +
  `${c.monthly.toFixed(2)}% per 30 days · Strict gate: ${scoreLabel(c.score)}`;

/** Share counts and cost basis stay out: push topics and webhooks are not private. */
export function alertMessage(signal: CcSignal): AlertMessage {
  const [best, ...alternates] = signal.contracts;
  const quoted = new Date(signal.asOf).toLocaleTimeString('en-US', {timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit'});
  return {title: `Open covered call today: ${signal.ticker}`, lines: [
    signal.reasons.join(' · ') + (signal.watch ? ' · Watchlist · needs 100 sh' : ''),
    contractLine(best), ...alternates.map(c => 'Or: ' + contractLine(c)),
    ...[signal.gateNote, signal.ivWarning].filter(note => note !== null),
    `${signal.source === 'live' ? 'Live' : 'Delayed'} quote from ${quoted} ET. Recheck before trading. No order was placed.`]};
}

async function backgroundChain(ticker: string, expiration?: string) {
  const chain = await marketDataEngine.chain(ticker, expiration ?? null, true);
  // A modeled chain never leaves the practice workspace.
  if (chain.dataSource === 'simulated') throw Error('No market option quotes');
  return chain as unknown as CcChain;
}

/** Rejects once the deadline has passed, without calling the wrapped fetch. */
export const withDeadline = <A extends unknown[], R>(fetch: (...args: A) => Promise<R>, stopAt: number) =>
  (...args: A) => Date.now() > stopAt ? Promise.reject(Error('Out of time')) : fetch(...args);

/** Returns counts only. GitHub Actions logs of this repository are public. */
export async function runCoveredCallWatch(now = Date.now()) {
  const {lots, watch} = watchedLots();
  if (!lots.length && !watch.length) return {status: 'no_tickers'};
  if (marketState(now) !== 'open') return {status: 'market_closed'};
  // Scans run one ticker at a time: stop fetching chains after 200 s so delivery still fits the 300 s limit (SEC-07).
  // The scanner turns a chain error into a skip, so later tickers are dropped, not the whole run.
  const {signals, notes} = await scanCcSignals({lots, watch, rules: CC_RULES, chain: withDeadline(backgroundChain, Date.now() + 200_000),
    quotes: async tickers => new Map((await equityTape(tickers)).quotes.map(q => [q.symbol,
      {price: q.price, pctChange: q.pctChange ?? null, asOf: q.asOf, dataSource: q.dataSource}])),
    ivRanks: async (tickers, liveMarks) => {
      const {quotes} = await marketDataEngine.overview(tickers.join(','), undefined, true);
      for (const q of quotes) if (q.dataSource === 'live' && q.asOf) liveMarks.set(q.symbol,
        {price: q.price, pctChange: q.pctChange ?? null, asOf: q.asOf, dataSource: q.dataSource});
      return new Map(quotes.filter(q => q.analyticsSource !== 'simulated').map(q => [q.symbol, q.ivRank]));
    },
    bars: async ticker => (await equityChart(ticker, '1d', '6m'))?.bars ?? []});
  const outcomes: string[] = [];
  for (const signal of signals) {
    if (signal.freshUntil <= Date.now() || marketState(Date.now()) !== 'open') continue;
    outcomes.push(...Object.values(await deliver(alertMessage(signal), {day: marketDate(now), ticker: signal.ticker})));
  }
  const count = (outcome: string) => outcomes.filter(o => o === outcome).length;
  // A quiet run without a Greeks feed is not healthy: nothing could have qualified.
  return {status: signals.length || greeksFeed() ? 'ok' : 'no_greeks_feed', signals: signals.length, skipped: notes.length, sent: count('sent'), duplicates: count('duplicate'), failed: count('failed')};
}
