import {z} from 'zod';
import {marketDate, optionDte} from '../market-date.ts';
import {blackScholes, normalCdf} from './blackScholes.ts';
import {marketDataEngine} from './marketDataEngine.ts';
import {computePortfolioTelemetry, telemetryMarketTickers} from './portfolioAnalytics.ts';
import type {BrokerPortfolio} from './portfolioAnalytics.ts';
import {isUsdEquity} from './strategyScanner.ts';
import {accountSnapshot, concentrationExposure, evaluateTrade, possibleShort, putCollateral, TRADE_LIMITS, verifiedCash} from './tradeGuardrails.ts';
import type {TradeRiskReview, TradeTicket} from './tradeGuardrails.ts';
import {lastRegularClose, marketState, optionClose} from './marketCalendar.ts';
import {liveTime} from './marketDataFeeds.ts';
import {contractReturnPct, GOOD_SCORE, IVR_BAND, ivrInBand, return30dPct, spreadPct, wheelScore} from './wheelScore.ts';
import type {WheelFlag} from './wheelScore.ts';
import {scoreContract} from './wheelScoreV2.ts';
import type {WheelScoreV2} from './wheelScoreV2.ts';

const intents = ['idle', 'wheel', 'hedge', 'spread', 'calls', 'puts'] as const;
const ticker = z.string().regex(/^[A-Z][A-Z0-9.\-]{0,14}$/);
const day = z.iso.date();
const promptPlan = z.strictObject({
  intent: z.enum([...intents, 'unsupported']),
  symbols: z.array(ticker).max(6),
  days: z.int().min(14).max(75),
});
const manage = z.strictObject({
  action: z.enum(['roll', 'close']), ticker, accountId: z.string().min(1).max(128),
  kind: z.enum(['CALL', 'PUT']), strike: z.number().positive(), expiration: day,
});
export const autopilotInput = z.strictObject({
  prompt: z.string().trim().min(1).max(400).optional(),
  preset: z.enum(intents).optional(),
  symbols: z.array(ticker).max(6).optional(),
  days: z.int().min(14).max(75).optional(),
  position: manage.optional(),
}).refine(input => input.prompt || input.preset || input.position);

type Input = z.output<typeof autopilotInput>;
type Plan = z.output<typeof promptPlan>;
type Chain = Awaited<ReturnType<typeof marketDataEngine.chain>>;
type Contract = Chain['calls'][number];
type Check = TradeRiskReview['checks'][number];
type Leg = {kind: 'CALL' | 'PUT'; strike: number; expiration: string; side: 'buy' | 'sell'; limit: number; iv: number | null};
export type HedgeMethod = 'protective-put' | 'put-debit-spread' | 'collar' | 'covered-call' | 'call-credit-spread' | 'share-trim';
type Strategy = TradeTicket['strategy'] | 'spy-put-hedge' | 'bull-put-spread' | 'roll' | 'close' | HedgeMethod;
export type HedgeOption = {
  method: HedgeMethod; label: string; score: number; coverage: number; deltaReduction: number; netCost: number;
  summary: string; lots: number; legs: Leg[]; shareChange: number; capital: number; checks: Check[];
};
type Proposal = {
  ticker: string; strategy: Strategy; accountId: string; account: BrokerPortfolio['account'];
  spot: number; dte: number; lots: number; legs: Leg[]; stockShares: number;
  pop: number | null; roc: number | null; ev: number | null; capital: number | null;
  source: Chain['dataSource'] | 'broker'; provider: string; asOf: string | null; checks: Check[];
  ivRank?: number; deltaChange?: number; deltaTarget?: number; ticket?: TradeTicket; stageUntil?: string;
  wheel?: {score: number; contractReturnPct: number | null; return30dPct: number | null; flags: WheelFlag[]; v2: WheelScoreV2};
  hedge?: {
    method: HedgeMethod; label: string; score: number; rationale: string; shares: number; coverage: number;
    deltaReduction: number; netCost: number; shareChange: number;
    alternatives: {method: HedgeMethod; label: string; score: number; summary: string}[];
  };
};
const qualityIntents: ReadonlySet<Plan['intent']> = new Set(['wheel', 'calls', 'puts']);
const watchlist = ['SPY', 'QQQ', 'IWM', 'AAPL', 'AMD', 'NVDA'];
const toCents = (n: number) => Math.round(n * 100) / 100;
const rate = .04;
const n = (value: unknown) => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const check = (code: string, pass: boolean, message: string): Check => ({code, status: pass ? 'pass' : 'blocked', message});

function parsePrompt(prompt: string, known: string[]): Plan {
  const intent = /\b(hedg\w*|delta|protect\w*)\b/i.test(prompt) ? 'hedge' :
    /\b(spreads?|iv\s*rank|ivr)\b/i.test(prompt) ? 'spread' :
    /\b(wheel)\b/i.test(prompt) ? 'wheel' :
    /\b(covered calls?|sell calls?)\b/i.test(prompt) ? 'calls' :
    /\b(cash.secured puts?|sell puts?)\b/i.test(prompt) ? 'puts' :
    /\b(idle|income|premium|cash|yield)\b/i.test(prompt) ? 'idle' : 'unsupported';
  const days = Number(prompt.match(/\b(\d{2})[\s-]*(?:dte|days?)\b/i)?.[1] ?? 30);
  const named = [...prompt.matchAll(/\b(?:on|for|ticker)\s+([A-Z][A-Z0-9.\-]{0,14})(?=\s|,|$)/g)].map(match => match[1]);
  const tokens = prompt.match(/[\$]?[A-Za-z][A-Za-z0-9.\-]*/g) ?? [];
  const symbols = [...new Set(tokens.flatMap(token => {
    const upper = token.replace(/^\$/, '').toUpperCase();
    return ticker.safeParse(upper).success && (token.startsWith('$') || known.includes(upper) || named.includes(token)) &&
      !['I', 'A', 'IV', 'IVR', 'DTE'].includes(upper) ? [upper] : [];
  }))].slice(0, 6);
  return {intent, symbols, days: Math.max(14, Math.min(75, days))};
}

async function planCommand(input: Input, known: string[], env: NodeJS.ProcessEnv, request: typeof fetch) {
  if (input.preset) return {plan: {intent: input.preset, symbols: input.symbols ?? [], days: input.days ?? 30}, source: 'preset'};
  const prompt = input.prompt ?? '';
  const parsed = parsePrompt(prompt, known);
  const fallback = {plan: parsed, source: 'local'};
  const configuredBase = env.PORTFOLIO_LLM_BASE_URL?.trim();
  const key = (configuredBase ? env.PORTFOLIO_LLM_API_KEY : env.OPENAI_API_KEY)?.trim();
  if (!key) return fallback;
  try {
    const url = new URL((configuredBase || 'https://api.openai.com/v1').replace(/\/+$/, '') + '/chat/completions');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return fallback;
    const response = await request(url, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3500),
      headers: {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'},
      body: JSON.stringify({
        model: env.PORTFOLIO_LLM_MODEL?.trim() || 'gpt-4o-mini',
        max_completion_tokens: 180,
        response_format: {type: 'json_schema', json_schema: {name: 'autopilot_intent', strict: true,
          schema: {...z.toJSONSchema(promptPlan), $schema: undefined}}},
        messages: [
          {role: 'system', content: 'Classify the request for an options scanner. Supported intents are idle (cash and covered shares), wheel, hedge (SPY puts, fixed 5% delta reduction), spread (high-IV-rank bull put spreads), calls, puts, and unsupported. Return symbols only when explicitly requested and use 30 days by default. Use unsupported for incompatible requests. Never create trades or infer quotes.'},
          {role: 'user', content: prompt},
        ],
      }),
    });
    if (!response.ok) return fallback;
    const result = await response.json();
    const choice = result?.choices?.[0];
    if (choice?.finish_reason !== 'stop') return fallback;
    const plan = promptPlan.parse(JSON.parse(choice.message.content));
    const symbols = plan.symbols.filter(symbol => new RegExp('(?:^|[^A-Z0-9])' + symbol.replaceAll('.', '\\.') + '(?:$|[^A-Z0-9])', 'i').test(prompt));
    return {plan: {...plan, symbols, days: input.days ?? plan.days}, source: 'model'};
  } catch {
    return fallback;
  }
}

function usable(leg: Contract) {
  // Standard roots are the underlying ticker, without the adjusted-contract suffix.
  return leg.bid !== null && leg.ask !== null && leg.ask >= leg.bid && leg.ask > 0 &&
    (leg.ask - leg.bid) <= .15 * (leg.ask + leg.bid) && leg.openInterest !== null && leg.openInterest >= 10;
}
const standard = (row: Contract, symbol: string) =>
  row.symbol.replace(/\s/g, '').toUpperCase() ===
    symbol.replace(/[^A-Z0-9]/g, '') + row.expiration.slice(2).replaceAll('-', '') + row.kind[0] + String(Math.round(row.strike * 1000)).padStart(8, '0');

function makeLeg(row: Contract, side: Leg['side']): Leg {
  return {kind: row.kind, strike: row.strike, expiration: row.expiration, side, iv: row.iv,
    limit: toCents((side === 'buy' ? row.ask : row.bid)!)};
}

export function proposalMetrics(spot: number, dte: number, legs: Leg[], stockShares: number, lots: number, capital: number) {
  const years = dte / 365;
  const iv = legs[0].iv;
  const credit = legs.reduce((sum, leg) => sum + (leg.side === 'sell' ? 1 : -1) * leg.limit, 0);
  const shortCall = stockShares > 0;
  const longPut = legs[0].side === 'buy';
  const breakeven = shortCall ? spot - credit : legs[0].strike - credit * (longPut ? -1 : 1);
  const maximumGain = shortCall ? (legs[0].strike - spot + credit) * lots * 100 :
    longPut ? (legs[0].strike + credit) * lots * 100 : credit * lots * 100;
  const roc = capital > 0 ? 100 * maximumGain / capital : null;
  if (!iv || iv <= 0 || years <= 0) return {pop: null, ev: null, roc};
  const growth = Math.exp(rate * years);
  const distribution = breakeven > 0 ?
    normalCdf((Math.log(breakeven / spot) - (rate - iv ** 2 / 2) * years) / (iv * Math.sqrt(years))) : 0;
  const ev = credit * lots * 100 + stockShares * spot * (growth - 1) + legs.reduce((sum, leg) => {
    const expectedIntrinsic = growth * blackScholes(leg.kind, {spot, strike: leg.strike, years, volatility: iv, riskFreeRate: rate}).price;
    return sum + expectedIntrinsic * lots * 100 * (leg.side === 'buy' ? 1 : -1);
  }, 0);
  return {pop: 100 * (longPut ? distribution : 1 - distribution), ev: toCents(ev), roc};
}

function shareQuantity(account: BrokerPortfolio, symbol: string) {
  return account.positions.filter(position => position.ticker?.trim().toUpperCase() === symbol &&
    isUsdEquity(position) && position.currency === 'USD')
    .reduce((shares, position) => shares + (n(position.quantity) ?? 0), 0);
}

const equityShares = (account: BrokerPortfolio, symbol: string) => shareQuantity(account, symbol) >= 100;

const hasMarket = (chain: Chain, now = Date.parse(chain.retrievedAt)) => {
  const age = Date.parse(chain.asOf ?? '') - now;
  return chain.dataSource !== 'simulated' && age <= 60_000 && age >= -4 * 86_400_000;
};
const stageUntil = (snapshotAt: string | null) =>
  snapshotAt ? new Date(Date.parse(snapshotAt) + TRADE_LIMITS.snapshotMaxAgeMs).toISOString() : undefined;

async function nearestChain(engine: typeof marketDataEngine, symbol: string, days: number, min: number, max: number) {
  const first = await engine.chain(symbol, null, true);
  if (!hasMarket(first)) return null;
  const expiry = first.expirations.filter(date => date.dte >= min && date.dte <= max)
    .sort((a, b) => Math.abs(a.dte - days) - Math.abs(b.dte - days))[0];
  if (!expiry) return null;
  const chain = expiry.date === first.expiration ? first : await engine.chain(symbol, expiry.date, true);
  return hasMarket(chain) ? chain : null;
}

// Wheel invariants (03-Wheel-Invariants), the same gate the browser applies to a pick.
const WHEEL_MAX_DELTA = 0.30, WHEEL_MAX_DTE = 45;
/**
 * Market open: the contract quote must be live (under 2 minutes, 5 s skew). Market closed: an explicit last-close
 * review, so the quote must sit at the last regular close (2 minutes before, up to 4:15 PM ET late option sessions).
 */
export function wheelQuoteUsable(row: Pick<Contract, 'quoteAt'>, chain: Pick<Chain, 'dataSource' | 'symbol' | 'asOf'>, now: number) {
  const at = Date.parse(row.quoteAt ?? '');
  if (!Number.isFinite(at)) return false;
  const stock = Date.parse(chain.asOf ?? '');
  if (chain.dataSource === 'simulated') return false;
  if (marketState(now) === 'open') return chain.dataSource === 'live' && liveTime(now, stock) && liveTime(now, at);
  const close = lastRegularClose(now);
  const end = optionClose(chain.symbol, close);
  return now >= end && (end === close || at <= end) && liveTime(close, stock) && liveTime(end, at);
}

type Known = {hv30?: number | null; earnings?: {date: string | null; status: string}};
/** Wheel Score v2 of one contract, with the same inputs as the scanner's. The synced account has no cost basis, so a call's floor is unknown. */
function scoreV2(row: Contract, chain: Chain, account: BrokerPortfolio, now: number, ivRank: number | null, {hv30, earnings}: Known, coverable: boolean) {
  const {spot, symbol, expiration} = chain, put = row.kind === 'PUT';
  const listed = (put ? chain.puts : chain.calls).filter(c => c.iv !== null && c.iv > 0);
  const ivs = listed.map(c => c.iv!).sort((a, b) => a - b), middle = ivs.length >> 1;
  const atTheMoney = [...listed].sort((a, b) => Math.abs(a.strike - spot) - Math.abs(b.strike - spot))[0]?.iv;
  const reserved = account.positions.filter(p => possibleShort(p, 'CALL')).map(putCollateral);
  return scoreContract({kind: row.kind, strike: row.strike, spot, dte: Math.round((Date.parse(expiration) - Date.parse(marketDate(now))) / 86_400_000),
    bid: row.bid, ask: row.ask, delta: row.delta, gamma: row.gamma, theta: row.theta, iv: row.iv, openInterest: row.openInterest, volume: row.volume,
    ivRank, hv: hv30 ? hv30 / 100 : null, chainMedianIv: ivs.length % 2 ? ivs[middle] : (ivs[middle - 1] + ivs[middle]) / 2,
    putSkew: put && atTheMoney ? row.iv! - atTheMoney : null, earningsDate: earnings?.status === 'simulated' ? null : earnings?.date,
    earningsExempt: earnings?.status === 'not-applicable', today: marketDate(now),
    portfolio: {equity: n(account.balances?.find(b => b.currency === 'USD')?.netValue), freeCash: verifiedCash(account),
      tickerExposure: concentrationExposure(account.positions.filter(p => p.ticker?.trim().toUpperCase() === symbol)),
      openPutCollateral: reserved.some(c => c === null) ? null : reserved.reduce<number>((sum, c) => sum + c!, 0), ...(put ? {} : {coverable})}});
}

function openProposals(plan: Plan, chain: Chain, accounts: BrokerPortfolio[], now: number, ivRank: number | null,
    hedgeTarget: number | null, known: Known = {}): Proposal[] {
  const {symbol, spot, expiration, provider, dataSource: source, asOf} = chain;
  const dte = optionDte(expiration, now);
  if (dte <= 0 || !hasMarket(chain, now)) return [];
  const expirationDays = Math.ceil(dte);
  const result: Proposal[] = [];
  const eligible = (rows: Contract[], condition: (row: Contract) => boolean) => rows.filter(row =>
    standard(row, symbol) && usable(row) && row.iv !== null && row.iv > 0 && condition(row));
  const puts = eligible(chain.puts, row => row.strike < spot && row.bid! > 0 && row.bid! < row.strike &&
    row.delta !== null && Math.abs(row.delta) >= .12 && Math.abs(row.delta) <= .40);
  const calls = eligible(chain.calls, row => row.strike > spot && row.bid! > 0 && row.bid! < spot &&
    row.delta !== null && row.delta >= .12 && row.delta <= .40);
  const wheelRow = (row: Contract) => row.delta !== null && row.deltaSource === 'reported' &&
    Math.abs(row.delta) > 0 && Math.abs(row.delta) <= WHEEL_MAX_DELTA && wheelQuoteUsable(row, chain, now);
  const wheelWindow = dte > 0 && dte <= WHEEL_MAX_DTE;
  for (const account of accounts) {
    const {account_id: accountId} = account;
    const snapshot = accountSnapshot(account, now);
    const base = {ticker: symbol, accountId, account: account.account, spot, dte: expirationDays, provider, source, asOf,
      stageUntil: stageUntil(snapshot.snapshotAt)};
    if (plan.intent === 'hedge' && hedgeTarget !== null && hedgeTarget > 0) {
      for (const put of eligible(chain.puts, row => row.strike < spot && row.ask! < row.strike && row.delta !== null && row.delta < -.02)) {
        const deltaPerLot = Math.abs(put.delta!) * 100;
        const lots = Math.min(1000, Math.round(hedgeTarget / deltaPerLot));
        if (lots < 1 || Math.abs(lots * deltaPerLot - hedgeTarget) > hedgeTarget * .20) continue;
        const legs = [makeLeg(put, 'buy')];
        const capital = lots * legs[0].limit * 100;
        const checks = [snapshot.check,
          check('buying_power', (verifiedCash(account) ?? 0) >= capital, 'Cash and buying power must cover the full hedge debit.'),
          check('delta_target', true, 'Contract sizing is within 20% of the requested SPY delta reduction.')];
        result.push({...base, strategy: 'spy-put-hedge', legs, lots, capital, stockShares: 0,
          deltaChange: -lots * deltaPerLot, deltaTarget: -hedgeTarget, checks, ...proposalMetrics(spot, dte, legs, 0, lots, capital)});
      }
    } else if (plan.intent === 'spread') {
      if (ivRank === null || ivRank < 50) continue;
      for (const put of puts) {
        const long = chain.puts.filter(row => row.strike < put.strike && standard(row, symbol) && usable(row))
          .sort((a, b) => b.strike - a.strike)[0];
        if (!long) continue;
        const legs = [makeLeg(put, 'sell'), makeLeg(long, 'buy')];
        const credit = toCents(legs[0].limit - legs[1].limit);
        const capital = toCents((put.strike - long.strike - credit) * 100);
        if (!(capital > 0 && credit > 0)) continue;
        const equity = n(account.balances?.find(balance => balance.currency === 'USD')?.netValue);
        const checks = [snapshot.check,
          check('buying_power', (verifiedCash(account) ?? 0) >= capital, 'Verified cash and buying power must cover maximum spread loss.'),
          check('risk_budget', equity !== null && capital <= equity * .02, 'Maximum loss must be within 2% of USD net liquidity.'),
          check('iv_rank', true, 'Verified IV rank is at least 50.'),
          {code: 'permissions', status: 'warning', message: 'Broker spread permission and early exercise risk require review.'}] satisfies Check[];
        result.push({...base, strategy: 'bull-put-spread', legs, lots: 1, capital, ivRank, stockShares: 0, checks,
          ...proposalMetrics(spot, dte, legs, 0, 1, capital)});
      }
    } else if (plan.intent !== 'hedge') {
      // Wheel pick gate, same as the browser: a known IV Rank must be 30–70; unknown only warns.
      if (ivRank !== null && !ivrInBand(ivRank)) continue;
      if (!wheelWindow) continue;
      const hasShares = equityShares(account, symbol);
      const scanCalls = hasShares && plan.intent !== 'puts';
      const scanPuts = plan.intent !== 'calls' && !(plan.intent === 'wheel' && hasShares);
      for (const row of [...(scanCalls ? calls : []), ...(scanPuts ? puts : [])].filter(wheelRow)) {
        const covered = row.kind === 'CALL';
        const strategy = covered ? 'covered-call' : 'cash-secured-put';
        const legs = [makeLeg(row, 'sell')];
        const ticket = {ticker: symbol, strategy, expiration, strike: row.strike, contracts: 1,
          limitPrice: legs[0].limit, bid: row.bid === null ? null : toCents(row.bid), ask: row.ask === null ? null : toCents(row.ask),
          quoteAt: row.quoteAt ?? null, earningsDate: null} satisfies TradeTicket;
        const {checks} = evaluateTrade(ticket, account, now);
        const stockShares = covered ? 100 : 0;
        const capital = (covered ? spot : row.strike) * 100 - legs[0].limit * 100;
        const credit = legs[0].limit * 100, collateral = (covered ? spot : row.strike) * 100;
        const rated = wheelScore({absDelta: Math.abs(row.delta!), return30dPct: return30dPct(credit, collateral, expirationDays),
          spreadPct: spreadPct(row.bid, row.ask), openInterest: row.openInterest, volume: row.volume});
        if (rated.score < GOOD_SCORE) continue;
        const wheel = {score: rated.score, flags: rated.flags,
          v2: scoreV2(row, chain, account, now, ivRank, known, checks.some(c => c.code === 'share_coverage' && c.status === 'pass')),
          contractReturnPct: contractReturnPct(credit, collateral), return30dPct: return30dPct(credit, collateral, expirationDays)};
        checks.push(ivRank === null ? {code: 'iv_rank', status: 'warning', message: 'IV Rank unavailable (regime unverified).'} :
          check('iv_rank', true, `IV Rank ${ivRank} is within ${IVR_BAND.low}–${IVR_BAND.high}.`));
        checks.push(check('wheel_quality', true, `Wheel quality score ${rated.score}% (Good is ${GOOD_SCORE}% or higher), |Δ| ${Math.abs(row.delta!).toFixed(2)} ≤ ${WHEEL_MAX_DELTA}, ${expirationDays} DTE.`));
        result.push({...base, strategy, legs, lots: 1, capital, stockShares, checks, ticket, wheel,
          ...proposalMetrics(spot, dte, legs, stockShares, 1, capital)});
      }
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Position-level, multi-method hedging. Used when beta-weighted SPY delta cannot size a portfolio hedge.
// Each method is scored 0-100: delta coverage against cutting HEDGE_AIM of the position's share delta,
// downside protection (a hard floor scores 1, a capped floor 0.6, a proportional trim 0.3, premium-only 0),
// and net cost (any credit scores 1; a debit of DEBIT_BUDGET of position value or more scores 0).
// ---------------------------------------------------------------------------------------------
export const HEDGE_WEIGHTS = {coverage: 40, protection: 35, cost: 25} as const;
export const HEDGE_AIM = .30;
export const DEBIT_BUDGET = .02;
export const HEDGE_POSITIONS = 4;
const PROTECTION: Record<HedgeMethod, number> = {
  'protective-put': 1, collar: 1, 'put-debit-spread': .6, 'share-trim': .3, 'covered-call': 0, 'call-credit-spread': 0,
};
export const hedgeLabel: Record<HedgeMethod, string> = {
  'protective-put': 'Protective put', 'put-debit-spread': 'Put debit spread', collar: 'Collar',
  'covered-call': 'Covered call', 'call-credit-spread': 'Call credit spread', 'share-trim': 'Trim shares',
};

export function hedgeScore(method: HedgeMethod, deltaReduction: number, shares: number, netCost: number, positionValue: number) {
  const coverage = shares > 0 && deltaReduction > 0 ? Math.min(1, deltaReduction / (HEDGE_AIM * shares)) : 0;
  const cost = netCost <= 0 ? 1 : positionValue > 0 ? 1 - Math.min(1, netCost / (DEBIT_BUDGET * positionValue)) : 0;
  return {coverage, score: Math.round(HEDGE_WEIGHTS.coverage * coverage + HEDGE_WEIGHTS.protection * PROTECTION[method] + HEDGE_WEIGHTS.cost * cost)};
}

const usd = (value: number) => '$' + Math.abs(value).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const whole = (value: number) => Math.round(value).toLocaleString('en-US');
const qty = (value: number) => value.toLocaleString('en-US', {maximumFractionDigits: 4});
const isoOrNull = (value: string | Date | null | undefined) => {
  const time = value instanceof Date ? value.getTime() : value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const costText = (netCost: number) => netCost > 0 ? 'for a ' + usd(netCost) + ' debit' : netCost < 0 ? 'for a ' + usd(netCost) + ' credit' : 'with no option cost';

/** Rank every hedge method available for one long share position. Pure: takes the chain (or null) and returns scored options. */
export function rankPositionHedges(symbol: string, shares: number, spot: number, chain: Chain | null, cash: number | null, snapshotCheck: Check): HedgeOption[] {
  if (!(shares > 0) || !(spot > 0)) return [];
  const value = shares * spot;
  const lots = Math.floor(shares / 100);
  const options: HedgeOption[] = [];
  const add = (method: HedgeMethod, legs: Leg[], lotCount: number, deltaReduction: number, summary: string, extra: Check[] = [], shareChange = 0, maxLoss?: number) => {
    const netCost = toCents(legs.reduce((sum, leg) => sum + (leg.side === 'buy' ? 1 : -1) * leg.limit * 100 * lotCount, 0));
    const capital = maxLoss ?? Math.max(0, netCost);
    const {score, coverage} = hedgeScore(method, deltaReduction, shares, netCost, value);
    const checks = [snapshotCheck, ...extra];
    if (capital > 0) checks.push(check('buying_power', (cash ?? 0) >= capital, 'Cash must cover the hedge debit or maximum loss.'));
    options.push({method, label: hedgeLabel[method], score, coverage, deltaReduction, netCost, summary, lots: lotCount, legs, shareChange, capital, checks});
  };

  if (chain) {
    const ok = (row: Contract) => standard(row, symbol) && usable(row) && row.delta !== null && row.bid !== null && row.bid > 0;
    const pick = (rows: Contract[], target: number, low: number, high: number) => rows
      .filter(row => Math.abs(row.delta!) >= low && Math.abs(row.delta!) <= high)
      .sort((a, b) => Math.abs(Math.abs(a.delta!) - target) - Math.abs(Math.abs(b.delta!) - target) || a.strike - b.strike)[0] ?? null;
    const puts = chain.puts.filter(row => ok(row) && row.strike < chain.spot);
    const calls = chain.calls.filter(row => ok(row) && row.strike > chain.spot);
    const longPut = pick(puts, .30, .20, .40);
    const shortCall = pick(calls, .30, .20, .40);
    const collarCall = pick(calls, .25, .15, .35);
    const spread = {permissions: {code: 'permissions', status: 'warning', message: 'Spreads need broker spread approval; review early assignment on the short leg.'} satisfies Check};
    const covers = (n: number) => check('shares', true, 'Covered by ' + whole(n) + ' held shares.');
    if (lots >= 1 && longPut) {
      const reduction = Math.abs(longPut.delta!) * 100 * lots;
      const legs = [makeLeg(longPut, 'buy')];
      add('protective-put', legs, lots, reduction, 'Buy ' + lots + ' × ' + usd(longPut.strike) + ' put ' + costText(legs[0].limit * 100 * lots) +
        ': a floor at ' + usd(longPut.strike) + ' with all upside kept, cutting about ' + whole(reduction) + ' deltas.');
      const shortPut = pick(puts.filter(row => row.strike < longPut.strike), .10, .05, .18);
      if (shortPut && longPut.ask! > shortPut.bid!) {
        const spreadLegs = [makeLeg(longPut, 'buy'), makeLeg(shortPut, 'sell')];
        const cut = (Math.abs(longPut.delta!) - Math.abs(shortPut.delta!)) * 100 * lots;
        add('put-debit-spread', spreadLegs, lots, cut, 'Buy the ' + usd(longPut.strike) + '/' + usd(shortPut.strike) + ' put spread × ' + lots +
          ': protection between those strikes at a lower cost than a plain put, but none below ' + usd(shortPut.strike) + '.', [spread.permissions]);
      }
      if (collarCall) {
        const collarLegs = [makeLeg(longPut, 'buy'), makeLeg(collarCall, 'sell')];
        const cut = (Math.abs(longPut.delta!) + Math.abs(collarCall.delta!)) * 100 * lots;
        const net = (collarLegs[0].limit - collarLegs[1].limit) * 100 * lots;
        add('collar', collarLegs, lots, cut, 'Buy the ' + usd(longPut.strike) + ' put and sell the ' + usd(collarCall.strike) + ' call × ' + lots + ' ' + costText(net) +
          ': a floor at ' + usd(longPut.strike) + ', gains capped above ' + usd(collarCall.strike) + ', cutting about ' + whole(cut) + ' deltas.', [covers(lots * 100)]);
      }
    }
    if (lots >= 1 && shortCall) {
      const cut = Math.abs(shortCall.delta!) * 100 * lots;
      const legs = [makeLeg(shortCall, 'sell')];
      add('covered-call', legs, lots, cut, 'Sell ' + lots + ' × ' + usd(shortCall.strike) + ' call ' + costText(-legs[0].limit * 100 * lots) +
        ': the premium only cushions a drop, and gains are capped above ' + usd(shortCall.strike) + '.', [covers(lots * 100)]);
    }
    if (lots === 0 && shortCall) {
      const longCall = calls.filter(row => row.strike > shortCall.strike).sort((a, b) => a.strike - b.strike)[0];
      if (longCall && shortCall.bid! > longCall.ask!) {
        const legs = [makeLeg(shortCall, 'sell'), makeLeg(longCall, 'buy')];
        const credit = (legs[0].limit - legs[1].limit) * 100;
        const maxLoss = toCents((longCall.strike - shortCall.strike) * 100 - credit);
        const cut = (Math.abs(shortCall.delta!) - Math.abs(longCall.delta!)) * 100;
        // Never sell more call delta than the shares carry, or the "hedge" leaves the account net short.
        if (credit > 0 && maxLoss > 0 && cut <= shares) add('call-credit-spread', legs, 1, cut, 'Sell the ' + usd(shortCall.strike) + '/' + usd(longCall.strike) + ' call spread ' +
          costText(-credit) + ': a small offset for a position under 100 shares, risking up to ' + usd(maxLoss) + '.', [spread.permissions], 0, maxLoss);
      }
    }
  }
  const trim = Math.min(shares, Math.max(1, Math.round(shares * HEDGE_AIM)));
  add('share-trim', [], 0, trim, 'Sell ' + qty(trim) + ' of ' + qty(shares) + ' shares (about ' + usd(trim * spot) + '): delta drops by ' + qty(trim) +
    ' with no option cost, but you give up that part of any rebound.', [{code: 'tax', status: 'warning', message: 'Selling shares can realize a taxable gain or loss.'}], -trim);
  return options.sort((a, b) => b.score - a.score || a.netCost - b.netCost);
}

async function positionHedgeProposals(accounts: BrokerPortfolio[], held: string[], engine: typeof marketDataEngine, days: number,
    now: number, note: string | null): Promise<{proposals: Proposal[]; positions: number; total: number}> {
  const allLongs = held.filter(symbol => accounts.some(account => shareQuantity(account, symbol) > 0));
  const longs = allLongs.slice(0, HEDGE_POSITIONS);
  const chains = await Promise.allSettled(longs.map(symbol => nearestChain(engine, symbol, days, days - 8, days + 10)));
  const proposals: Proposal[] = [];
  longs.forEach((symbol, index) => {
    const outcome = chains[index];
    const chain = outcome.status === 'fulfilled' ? outcome.value : null;
    for (const account of accounts) {
      const shares = shareQuantity(account, symbol);
      if (!(shares > 0)) continue;
      const value = account.positions.filter(position => position.ticker?.trim().toUpperCase() === symbol && isUsdEquity(position) && position.currency === 'USD')
        .reduce((sum, position) => sum + (n(position.marketValue) ?? 0), 0);
      const spot = chain?.spot && chain.spot > 0 ? chain.spot : value > 0 ? value / shares : 0;
      const snapshot = accountSnapshot(account, now);
      const extra: Check[] = note ? [{code: 'beta_coverage', status: 'warning', message: note}] : [];
      const ranked = rankPositionHedges(symbol, shares, spot, chain, verifiedCash(account), snapshot.check);
      const best = ranked[0];
      if (!best) continue;
      const next = ranked[1];
      const rationale = best.summary + (next ? ' It scores ' + best.score + ' against ' + next.score + ' for ' + next.label.toLowerCase() + '.' : '') +
        (chain ? '' : ' No liquid option chain was available, so only share sizing was evaluated.');
      proposals.push({
        ticker: symbol, strategy: best.method, accountId: account.account_id, account: account.account, spot,
        dte: chain ? Math.ceil(optionDte(chain.expiration, now)) : 0, lots: best.lots, legs: best.legs,
        stockShares: best.legs.length ? best.lots * 100 : 0, pop: null, roc: null, ev: null, capital: best.capital,
        source: chain ? chain.dataSource : 'broker', provider: chain ? chain.provider : 'Synced holdings', asOf: chain ? chain.asOf : isoOrNull(account.synced_at),
        checks: [...best.checks, ...extra], stageUntil: stageUntil(snapshot.snapshotAt), deltaChange: -best.deltaReduction,
        hedge: {method: best.method, label: best.label, score: best.score, rationale, shares, coverage: best.coverage,
          deltaReduction: best.deltaReduction, netCost: best.netCost, shareChange: best.shareChange,
          alternatives: ranked.slice(1).map(({method, label, score, summary}) => ({method, label, score, summary}))},
      });
    }
  });
  return {proposals, positions: longs.length, total: allLongs.length};
}

const hedgeCoverageText = (result: {positions: number; total: number}) =>
  'Best hedge method per holding, ranked by delta coverage, downside protection and net cost.' +
  (result.total > result.positions ? ' Showing the largest ' + result.positions + ' of ' + result.total + ' long holdings by market value.' : '');

async function managePosition(input: NonNullable<Input['position']>, accounts: BrokerPortfolio[], now: number,
    engine: typeof marketDataEngine) {
  const account = accounts.find(item => item.account_id === input.accountId);
  const holding = account?.positions.find(row => row.kind === 'option' && row.currency === 'USD' && row.multiplier === 100 &&
    row.ticker?.toUpperCase() === input.ticker && row.putCall?.toUpperCase() === input.kind &&
    n(row.strike) === input.strike && row.expiration === input.expiration && Number.isInteger(n(row.quantity)));
  const qty = n(holding?.quantity);
  if (!account || !qty || optionDte(input.expiration, now) <= 0) {
    return {proposals: [], message: 'A current standard USD option position is required.'};
  }
  const chain = await engine.chain(input.ticker, input.expiration, true);
  const rows = (value: Chain) => input.kind === 'CALL' ? value.calls : value.puts;
  const old = hasMarket(chain, now) && rows(chain).find(row => standard(row, input.ticker) && row.strike === input.strike &&
    row.ask !== null && row.bid !== null && row.ask >= row.bid && (qty < 0 ? row.ask > 0 : row.bid > 0));
  if (!old) return {proposals: [], message: 'A market quote for the held contract is unavailable.'};
  const closing = makeLeg(old, qty < 0 ? 'buy' : 'sell');
  const snapshot = accountSnapshot(account, now);
  const checks = [snapshot.check,
    check('position', true, 'The synced account holds the contract selected for this ticket.')];
  const legs = [closing];
  if (input.action === 'roll') {
    const currentDays = Math.ceil(optionDte(input.expiration, now));
    const next = await nearestChain(engine, input.ticker, currentDays + 30, currentDays + 7, currentDays + 60);
    const replacement = next && rows(next).find(row => standard(row, input.ticker) && row.strike === input.strike &&
      usable(row) && (qty > 0 || row.bid! > 0));
    if (!replacement) return {proposals: [], message: 'No liquid same-strike roll is available. You can still inspect a close ticket.'};
    legs.push(makeLeg(replacement, qty < 0 ? 'sell' : 'buy'));
    if (qty < 0) {
      const afterClose = {...account, positions: account.positions.flatMap(position =>
        position !== holding ? [position] : qty === -1 ? [] : [{...position, quantity: qty + 1}])};
      const review = evaluateTrade({
        ticker: input.ticker, strategy: input.kind === 'CALL' ? 'covered-call' : 'cash-secured-put',
        expiration: replacement.expiration, strike: replacement.strike, contracts: 1,
        limitPrice: legs[1].limit, bid: replacement.bid, ask: replacement.ask, quoteAt: replacement.quoteAt ?? null, earningsDate: null,
      }, afterClose, now);
      checks.push(...review.checks.filter(row => row.code !== 'account_snapshot'));
    }
    checks.push({code: 'roll', status: 'warning', message: 'Review linked legs, collateral, and early assignment before replacing the position.'});
  }
  const debit = legs.reduce((sum, leg) => sum + leg.limit * (leg.side === 'buy' ? 100 : -100), 0);
  if (debit > 0) checks.push(check('buying_power', (verifiedCash(account) ?? 0) >= debit ||
    (input.action === 'close' && qty < 0 && (n(account.balances?.find(balance => balance.currency === 'USD')?.buyingPower) ?? 0) >= debit),
    'Buying power must cover the quoted debit.'));
  const proposals: Proposal[] = [{ticker: input.ticker, strategy: input.action, stockShares: 0, lots: 1, legs,
    accountId: account.account_id, account: account.account, spot: chain.spot, dte: Math.ceil(optionDte(input.expiration, now)),
    source: chain.dataSource, provider: chain.provider, asOf: chain.asOf, checks,
    stageUntil: stageUntil(snapshot.snapshotAt), capital: null, ev: null, pop: null, roc: null}];
  return {proposals, message: 'Position management quotes cover one contract.'};
}

export async function runAutopilot(input: Input, accounts: BrokerPortfolio[], engine = marketDataEngine,
    now = Date.now(), env = process.env, request = fetch) {
  if (!accounts.length) return {proposals: [], source: 'none',
    message: 'Connect and sync a brokerage account to scan its holdings and buying power.'};
  if (input.position) return {...await managePosition(input.position, accounts, now, engine), source: 'position'};
  const holdings = new Map<string, number>();
  for (const account of accounts) for (const position of account.positions) {
    const symbol = position.ticker?.trim().toUpperCase();
    if (ticker.safeParse(symbol).success && n(position.quantity)) {
      holdings.set(symbol, (holdings.get(symbol) ?? 0) + Math.abs(n(position.marketValue) ?? 0));
    }
  }
  const held = [...holdings].sort((a, b) => b[1] - a[1]).map(([symbol]) => symbol);
  const {plan, source} = await planCommand(input, [...held, ...watchlist], env, request);
  if (plan.intent === 'unsupported') return {proposals: [], source, message: 'Try a preset or ask for covered calls, cash-secured puts, a Wheel scan, SPY delta hedging, or high-IV-rank credit spreads.'};

  let hedgeTarget = null;
  let hedgeNote: string | null = null;
  if (plan.intent === 'hedge') {
    const {betaWeightedSpyDelta, missingBetaTickers} = computePortfolioTelemetry(accounts, now,
      await engine.portfolioMarketData(telemetryMarketTickers(accounts)));
    if (betaWeightedSpyDelta === null || missingBetaTickers.length) {
      hedgeNote = 'SPY beta coverage is ' + (betaWeightedSpyDelta === null ? 'missing' : 'partial') +
        (missingBetaTickers.length ? ' (no beta for ' + missingBetaTickers.slice(0, 8).join(', ') + (missingBetaTickers.length > 8 ? '…' : '') + ')' : '') +
        ', so each holding is hedged on its own share delta instead of a portfolio SPY hedge.';
    } else if (betaWeightedSpyDelta <= 0) {
      hedgeNote = 'Beta-weighted SPY delta is not net long, so a portfolio SPY put hedge is not needed; each long holding is reviewed on its own delta.';
    } else {
      hedgeTarget = betaWeightedSpyDelta * .05;
    }
  }
  if (plan.intent === 'hedge' && hedgeTarget === null) {
    const fallback = await positionHedgeProposals(accounts, held, engine, input.days ?? plan.days, now, hedgeNote);
    return {proposals: fallback.proposals.slice(0, 9), source, message: hedgeNote + ' ' + (fallback.positions ?
      hedgeCoverageText(fallback) : 'No long share positions were found to hedge.')};
  }
  const covered = held.filter(symbol => accounts.some(account => equityShares(account, symbol)));
  const defaults = plan.intent === 'calls' ? covered : plan.intent === 'puts' ? watchlist : [...covered.slice(0, 3), ...watchlist, ...held];
  const symbols = plan.intent === 'hedge' ? ['SPY'] : [...new Set(input.symbols ?? (plan.symbols.length ? plan.symbols : defaults))].slice(0, 6);
  const days = input.days ?? plan.days;
  const [chains, overview] = await Promise.all([
    Promise.allSettled(symbols.map(symbol => nearestChain(engine, symbol, days, days - 8, days + 10))),
    plan.intent !== 'hedge' && symbols.length ? engine.overview(symbols.join(','), undefined, true) : null,
  ]);
  const gated: string[] = [];
  const candidates = chains.flatMap(outcome => {
    if (outcome.status !== 'fulfilled' || !outcome.value) return [];
    const quote = overview?.quotes.find(row => row.symbol === outcome.value!.symbol && row.analyticsSource !== 'simulated');
    const ivRank = quote?.ivRank ?? null;
    if (plan.intent !== 'hedge' && plan.intent !== 'spread' && ivRank !== null && !ivrInBand(ivRank))
      gated.push(outcome.value.symbol + ' (IV Rank ' + Math.round(ivRank) + ')');
    return openProposals(plan, outcome.value, accounts, now, ivRank, hedgeTarget, quote);
  });
  const byQuality = qualityIntents.has(plan.intent);
  const ranked = candidates.sort((a, b) => (byQuality ? (b.wheel?.v2.wheelScore ?? -1) - (a.wheel?.v2.wheelScore ?? -1) : 0) ||
    (b.ev ?? -Infinity) - (a.ev ?? -Infinity));
  const eligible = ranked.filter(item => item.checks.every(guardrail => guardrail.status !== 'blocked'));
  const seen = new Set<string>();
  const proposals = (eligible.length ? eligible : ranked).filter(item => {
    const key = JSON.stringify([item.ticker, item.strategy, item.accountId]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 9);
  const unavailable = chains.filter(outcome => outcome.status !== 'fulfilled' || !outcome.value).length;
  if (plan.intent === 'hedge' && !proposals.length) {
    const note = 'No SPY put could be sized within 20% of the 5% delta target from the available chain.';
    const fallback = await positionHedgeProposals(accounts, held, engine, days, now, note);
    if (fallback.proposals.length) return {proposals: fallback.proposals.slice(0, 9), source,
      message: note + ' ' + hedgeCoverageText(fallback)};
  }
  const message = !symbols.length ? 'No synced share lots meet the scan criteria.' :
    !proposals.length ? `No matching proposals across ${symbols.join(', ')}.${plan.intent === 'spread' ? ' Verified IV rank of 50 or higher and a liquid credit spread are required.' : ''}` :
    !eligible.length ? 'Guardrails blocked staging. Review the checks on each proposal.' :
    plan.intent === 'hedge' ? 'Ranked by modeled expected value for a 5% reduction in beta-weighted SPY delta.' :
    byQuality ? `Contracts that pass the strict gate, highest Wheel Score first, across ${symbols.join(', ')}.` :
      `Ranked by modeled expected value across ${symbols.join(', ')}.`;
  return {proposals, source, message: message + (unavailable ? ` Market chains or expirations unavailable for ${unavailable} of ${symbols.length} symbols.` : '') +
    (gated.length ? ` No Wheel pick outside IV Rank ${IVR_BAND.low}–${IVR_BAND.high}: ${gated.join(', ')}.` : '')};
}
