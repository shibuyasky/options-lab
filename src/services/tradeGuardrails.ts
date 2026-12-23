import {timingSafeEqual} from 'node:crypto';
import {calendarDay, hash, token, ValidationError} from '../security.ts';
import {marketDate, calendarDte} from '../market-date.ts';
import {chainDte} from './marketCalendar.ts';
import type {BrokerPortfolio, BrokerPosition} from './portfolioAnalytics.ts';

export const TRADE_LIMITS = {
  concentrationPct: 25,
  spreadPct: 20,
  nearExpirationDays: 7,
  snapshotMaxAgeMs: 30 * 60_000,
  quoteMaxAgeMs: 120_000,
  quoteClockSkewMs: 5_000,
  confirmationTtlMs: 5 * 60_000,
} as const;

const contractShares = 100;
const tickerPattern = /^[A-Z][A-Z0-9.\-]{0,14}$/;
const equityKinds = new Set(['stock', 'etf', 'adr', 'cef', 'preferred_stock']);
const money = new Intl.NumberFormat('en-US', {style: 'currency', currency: 'USD'});

export interface TradeTicket {
  ticker: string;
  strategy: 'covered-call' | 'cash-secured-put';
  expiration: string;
  strike: number;
  contracts: number;
  limitPrice: number;
  bid: number | null;
  ask: number | null;
  /** ISO time the bid and ask were quoted. Older proposals saved before this field read as null. */
  quoteAt?: string | null;
  earningsDate: string | null;
}

function price(value: unknown, label: string, minimum = 0.01): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > 1_000_000 ||
      Number(value.toFixed(2)) !== value) {
    throw new ValidationError(`Enter a valid ${label} in USD (up to two decimal places).`);
  }
  return value;
}

export function parseTradeTicket(input: Record<string, unknown>): TradeTicket {
  const ticker = typeof input.ticker === 'string' ? input.ticker.trim().toUpperCase() : '';
  if (!tickerPattern.test(ticker)) throw new ValidationError('Enter a valid underlying ticker.');
  const {strategy, contracts} = input;
  if (strategy !== 'covered-call' && strategy !== 'cash-secured-put') {
    throw new ValidationError('Choose a covered call or cash-secured put.');
  }
  if (typeof contracts !== 'number' || !Number.isInteger(contracts) || contracts < 1 || contracts > 1000) {
    throw new ValidationError('Enter between 1 and 1000 whole contracts.');
  }
  const bid = input.bid == null ? null : price(input.bid, 'bid', 0);
  const ask = input.ask == null ? null : price(input.ask, 'ask');
  if ((bid === null) !== (ask === null) || (bid !== null && ask !== null && bid > ask)) {
    throw new ValidationError('Enter both bid and ask, with ask at or above bid.');
  }
  let quoteAt: string | null = null;
  if (input.quoteAt != null) {
    const ms = typeof input.quoteAt === 'string' ? Date.parse(input.quoteAt) : NaN;
    if (!Number.isFinite(ms)) throw new ValidationError('Enter a valid quote time.');
    // A quote time only describes a supplied bid and ask.
    if (bid !== null) quoteAt = new Date(ms).toISOString();
  }
  return {ticker, strategy, contracts, bid, ask, quoteAt, expiration: calendarDay(input.expiration, 'calendar date'),
    strike: price(input.strike, 'strike'), limitPrice: price(input.limitPrice, 'limit price'),
    earningsDate: input.earningsDate == null ? null : calendarDay(input.earningsDate, 'calendar date')};
}

interface Check {
  code: string;
  status: 'pass' | 'warning' | 'blocked';
  message: string;
}
export interface TradeRiskReview {
  canApprove: boolean;
  snapshotAt: string | null;
  checks: Check[];
}

const numeric = (value: unknown): number | null =>
  (typeof value === 'number' || (typeof value === 'string' && value.trim() !== '')) &&
  Number.isFinite(Number(value)) ? Number(value) : null;
const tickerOf = (position: BrokerPosition) => position.ticker?.trim().toUpperCase() ?? '';
const usd = (currency?: string | null) => currency?.toUpperCase() === 'USD';

export function possibleShort(position: BrokerPosition, otherKind: 'CALL' | 'PUT') {
  return position.kind === 'option' && position.putCall?.toUpperCase() !== otherKind &&
    (numeric(position.quantity) ?? -1) < 0;
}

function sharesAvailable(positions: BrokerPosition[]): number | null {
  let available = 0;
  for (const position of positions) {
    const units = numeric(position.quantity);
    if (possibleShort(position, 'PUT')) {
      const multiplier = numeric(position.multiplier);
      if (units === null || multiplier === null || multiplier <= 0) return null;
      // Reserve every short call the broker still reports, including expired contracts awaiting settlement.
      available += units * multiplier;
    } else if (equityKinds.has(position.kind)) {
      if (units === null) return null;
      if (usd(position.currency)) available += units;
      else if (units < 0) return null;
    }
  }
  return Number.isFinite(available) ? Math.max(0, available) : null;
}

export function putCollateral(position: BrokerPosition): number | null {
  const units = numeric(position.quantity);
  const strike = numeric(position.strike);
  const multiplier = numeric(position.multiplier);
  if (units === null || strike === null || strike <= 0 || multiplier === null || multiplier <= 0) return null;
  const collateral = -units * strike * multiplier;
  return Number.isFinite(collateral) ? collateral : null;
}

export function verifiedCash(account: BrokerPortfolio) {
  const usdBalance = account.balances?.find(item => usd(item.currency));
  const cash = numeric(usdBalance?.cash);
  const buyingPower = numeric(usdBalance?.buyingPower);
  if (cash === null || buyingPower === null) return null;
  let reserved = 0;
  for (const position of account.positions) {
    if (!possibleShort(position, 'CALL')) continue;
    if (!position.currency) return null;
    if (!usd(position.currency)) continue;
    const collateral = putCollateral(position);
    if (collateral === null) return null;
    reserved += collateral;
  }
  return Math.max(0, Math.min(cash - reserved, buyingPower));
}

export function concentrationExposure(positions: BrokerPosition[]): number | null {
  let exposure = 0;
  for (const position of positions) {
    if (numeric(position.quantity) === 0) continue;
    if (numeric(position.quantity) === null || !usd(position.currency)) return null;
    const value = possibleShort(position, 'CALL') ? putCollateral(position) : numeric(position.marketValue);
    if (value === null) return null;
    exposure += Math.abs(value);
  }
  return Number.isFinite(exposure) ? exposure : null;
}

export function validPositionRows(positions: BrokerPosition[]) {
  return Array.isArray(positions) && positions.every(p => p && typeof p.kind === 'string' && p.kind.trim() &&
    typeof p.ticker === 'string' && (p.currency == null || typeof p.currency === 'string') &&
    (p.putCall == null || typeof p.putCall === 'string') && (p.expiration == null || typeof p.expiration === 'string'));
}

export function accountSnapshot(account: BrokerPortfolio | null, now: number) {
  const freshness = account?.account?.dataFreshness;
  const timestamps = [account?.synced_at, freshness?.balancesAsOf, freshness?.positionsAsOf]
    .map(value => new Date(value ?? NaN).getTime());
  const snapshotMs = Math.min(...timestamps);
  const snapshotAt = Number.isFinite(snapshotMs) ? new Date(snapshotMs).toISOString() : null;
  const fresh = !!account && validPositionRows(account.positions) && Array.isArray(account.balances) &&
    account.balances.every(b => b && typeof b === 'object' && !Array.isArray(b) &&
      (b.currency == null || typeof b.currency === 'string')) && snapshotAt !== null && Math.max(...timestamps) <= now &&
    now - snapshotMs <= TRADE_LIMITS.snapshotMaxAgeMs;
  const check: Check = {code: 'account_snapshot', status: fresh ? 'pass' : 'blocked',
    message: fresh ? 'Broker-reported balances and positions are within 30 minutes.' :
      'Sync the selected account. Approval requires complete, broker-reported balances and positions from the last 30 minutes.'};
  return {snapshotAt, check};
}

/** One fail-closed capacity check for scanner results and ticket review. */
export function verifiedCapacity(account: BrokerPortfolio | null, ticker: string, now: number) {
  const snapshot = accountSnapshot(account, now);
  const unknown = {...snapshot, shares: null, cash: null};
  if (!account || snapshot.check.status !== 'pass' || !Array.isArray(account.positions) ||
      !Array.isArray(account.balances) || account.balances.filter(b => usd(b.currency)).length !== 1) return unknown;
  for (const position of account.positions) {
    const units = numeric(position.quantity);
    if (units === 0) continue;
    if (!tickerPattern.test(tickerOf(position))) return unknown;
    if (equityKinds.has(position.kind) && (units === null || !position.currency)) return unknown;
    if (position.kind !== 'option' || (units !== null && units > 0)) continue;
    const kind = position.putCall?.toUpperCase();
    if (units === null || !Number.isSafeInteger(units) || !position.currency ||
        (kind !== 'CALL' && kind !== 'PUT') || !Number.isSafeInteger(position.multiplier) ||
        !(position.multiplier! > 0) || (kind === 'PUT' && putCollateral(position) === null)) return unknown;
  }
  const positions = account.positions.filter(position => tickerOf(position) === ticker);
  return {...snapshot, shares: sharesAvailable(positions), cash: verifiedCash(account)};
}

export function evaluateTrade(ticket: TradeTicket, account: BrokerPortfolio | null, now: number): TradeRiskReview {
  const {snapshotAt, check, shares, cash: available} = verifiedCapacity(account, ticket.ticker, now);
  const checks = [check];

  if (account && check.status === 'pass') {
    const positions = account.positions.filter(position => tickerOf(position) === ticket.ticker);
    const unidentified = account.positions.some(position => !tickerPattern.test(tickerOf(position)) && numeric(position.quantity) !== 0);
    const requiredShares = ticket.contracts * contractShares;
    const requiredCash = Math.round(ticket.strike * 100) * ticket.contracts;
    if (ticket.strategy === 'covered-call') {
      checks.push({code: 'share_coverage', status: shares !== null && shares >= requiredShares ? 'pass' : 'blocked',
        message: shares === null ? 'Existing positions do not establish reserved shares.' :
          `${shares} unreserved USD shares available; ${requiredShares} required for coverage.`});
    } else {
      checks.push({code: 'buying_power', status: available !== null && available >= requiredCash ? 'pass' : 'blocked',
        message: available === null ? 'USD cash, buying power, or existing put collateral could not be verified.' :
          `${money.format(available)} in verified buying power and unreserved cash; ${money.format(requiredCash)} required.`});
    }

    const netValue = numeric(account.balances?.find(item => usd(item.currency))?.netValue);
    const exposure = unidentified ? null : concentrationExposure(positions);
    // A covered call already has its share exposure in the portfolio. A new put adds its full assignment value.
    const addedExposure = ticket.strategy === 'cash-secured-put' ? requiredCash : 0;
    const concentration = exposure !== null && netValue !== null && netValue > 0 ?
      (exposure + addedExposure) / netValue * 100 : NaN;
    checks.push({code: 'concentration', status: Number.isFinite(concentration) && concentration <= TRADE_LIMITS.concentrationPct ? 'pass' : 'blocked',
      message: !Number.isFinite(concentration) ? 'USD account equity and existing exposure are required to verify concentration.' :
        `Projected ${ticket.ticker} concentration is ${concentration.toFixed(2)}% against a ${TRADE_LIMITS.concentrationPct}% cap.`});
  }

  const dte = chainDte(ticket.expiration, now, ticket.ticker);
  const expired = !Number.isFinite(dte) || dte <= 0;
  const nearExpiration = calendarDte(ticket.expiration, now) <= TRADE_LIMITS.nearExpirationDays;
  checks.push({code: 'expiration', status: expired ? 'blocked' : nearExpiration ? 'warning' : 'pass',
    message: expired ? 'The option expiration has passed.' : nearExpiration ?
      'Expiration is within 7 days.' : 'Expiration is more than 7 days away.'});

  const bid = ticket.bid === null ? 0 : Math.round(ticket.bid * 100);
  const ask = ticket.ask === null ? 0 : Math.round(ticket.ask * 100);
  const spreadNumerator = (ask - bid) * 200;
  const spread = ticket.bid === null || ticket.ask === null || ask + bid <= 0 ? null : spreadNumerator / (ask + bid);
  const wideSpread = spreadNumerator > TRADE_LIMITS.spreadPct * (ask + bid);
  checks.push({code: 'spread', status: spread === null || wideSpread ? 'warning' : 'pass',
    message: spread === null ? 'Option bid and ask were not provided.' :
      `The supplied bid–ask spread is ${spread.toFixed(1)}% of midpoint (${TRADE_LIMITS.spreadPct}% warning threshold).`});

  if (ticket.bid !== null && ticket.ask !== null) checks.push(quoteFreshness(ticket.quoteAt ?? null, now));

  const today = Number.isFinite(now) ? marketDate(now) : '';
  const earningsDuringTrade = ticket.earningsDate !== null && ticket.earningsDate >= today && ticket.earningsDate <= ticket.expiration;
  const earningsUnknown = ticket.earningsDate === null || ticket.earningsDate < today;
  checks.push({code: 'earnings', status: earningsUnknown || earningsDuringTrade ? 'warning' : 'pass',
    message: earningsUnknown ? 'An upcoming earnings date could not be verified from the ticket.' : earningsDuringTrade ?
      `The supplied earnings date ${ticket.earningsDate} is on or before expiration.` :
      `The supplied earnings date ${ticket.earningsDate} is after expiration.`});

  return {canApprove: checks.every(check => check.status !== 'blocked'), snapshotAt, checks};
}

// Bid and ask are only treated as current when their quote time is within two minutes of this review.
function quoteFreshness(quoteAt: string | null, now: number): Check {
  const quoted = quoteAt === null ? NaN : Date.parse(quoteAt);
  const age = now - quoted;
  const seconds = TRADE_LIMITS.quoteMaxAgeMs / 1000;
  if (!Number.isFinite(age)) return {code: 'quote_freshness', status: 'warning',
    message: 'No quote time was supplied, so the bid and ask cannot be verified as current. Refresh the quote before approval.'};
  if (age < -TRADE_LIMITS.quoteClockSkewMs) return {code: 'quote_freshness', status: 'warning',
    message: 'The quote time is in the future. Refresh the quote before approval.'};
  if (age > TRADE_LIMITS.quoteMaxAgeMs) return {code: 'quote_freshness', status: 'warning',
    // No age in the text: approval compares this review word for word, and a ticking minute count would fail it.
    message: `The bid and ask are older than the ${seconds}-second limit. They are not current; refresh before approval.`};
  return {code: 'quote_freshness', status: 'pass', message: `The bid and ask were quoted within ${seconds} seconds of this review.`};
}

export function issueTradeConfirmation(sessionHash: string, now: number) {
  const confirmationToken = token();
  return {confirmationToken, confirmationHash: hash(sessionHash + ':' + confirmationToken),
    expiresAt: new Date(now + TRADE_LIMITS.confirmationTtlMs)};
}

export function validTradeConfirmation(value: unknown, sessionHash: string, savedHash: string | null,
  expiresAt: Date | null, now: number): boolean {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(value) ||
      !savedHash || !/^[0-9a-f]{64}$/.test(savedHash) || !(expiresAt && expiresAt.getTime() > now)) return false;
  return timingSafeEqual(Buffer.from(savedHash, 'hex'), Buffer.from(hash(sessionHash + ':' + value), 'hex'));
}
