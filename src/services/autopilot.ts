import {z} from 'zod';
import {optionDte} from '../market-date.ts';
import {blackScholes, normalCdf} from './blackScholes.ts';
import {marketDataEngine} from './marketDataEngine.ts';
import {computePortfolioTelemetry, telemetryMarketTickers} from './portfolioAnalytics.ts';
import type {BrokerPortfolio} from './portfolioAnalytics.ts';
import {isUsdEquity} from './strategyScanner.ts';
import {accountSnapshot, evaluateTrade, TRADE_LIMITS, verifiedCash} from './tradeGuardrails.ts';
import type {TradeRiskReview, TradeTicket} from './tradeGuardrails.ts';
import {contractReturnPct, GOOD_SCORE, return30dPct, spreadPct, wheelScore} from './wheelScore.ts';
import type {WheelFlag} from './wheelScore.ts';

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
type Strategy = TradeTicket['strategy'] | 'spy-put-hedge' | 'bull-put-spread' | 'roll' | 'close';
type Proposal = {
  ticker: string; strategy: Strategy; accountId: string; account: BrokerPortfolio['account'];
  spot: number; dte: number; lots: number; legs: Leg[]; stockShares: number;
  pop: number | null; roc: number | null; ev: number | null; capital: number | null;
  source: Chain['dataSource']; provider: string; asOf: string | null; checks: Check[];
  ivRank?: number; deltaChange?: number; deltaTarget?: number; ticket?: TradeTicket; stageUntil?: string;
  wheel?: {score: number; contractReturnPct: number | null; return30dPct: number | null; flags: WheelFlag[]};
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

function openProposals(plan: Plan, chain: Chain, accounts: BrokerPortfolio[], now: number, ivRank: number | null,
    hedgeTarget: number | null): Proposal[] {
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
      const hasShares = equityShares(account, symbol);
      const scanCalls = hasShares && plan.intent !== 'puts';
      const scanPuts = plan.intent !== 'calls' && !(plan.intent === 'wheel' && hasShares);
      for (const row of [...(scanCalls ? calls : []), ...(scanPuts ? puts : [])]) {
        const covered = row.kind === 'CALL';
        const strategy = covered ? 'covered-call' : 'cash-secured-put';
        const legs = [makeLeg(row, 'sell')];
        const ticket = {ticker: symbol, strategy, expiration, strike: row.strike, contracts: 1,
          limitPrice: legs[0].limit, bid: row.bid === null ? null : toCents(row.bid), ask: row.ask === null ? null : toCents(row.ask),
          earningsDate: null} satisfies TradeTicket;
        const {checks} = evaluateTrade(ticket, account, now);
        const stockShares = covered ? 100 : 0;
        const capital = (covered ? spot : row.strike) * 100 - legs[0].limit * 100;
        const credit = legs[0].limit * 100, collateral = (covered ? spot : row.strike) * 100;
        const rated = wheelScore({absDelta: Math.abs(row.delta!), return30dPct: return30dPct(credit, collateral, expirationDays),
          spreadPct: spreadPct(row.bid, row.ask), openInterest: row.openInterest, volume: row.volume});
        const wheel = {score: rated.score, flags: rated.flags,
          contractReturnPct: contractReturnPct(credit, collateral), return30dPct: return30dPct(credit, collateral, expirationDays)};
        checks.push({code: 'wheel_quality', status: rated.score >= GOOD_SCORE ? 'pass' : 'warning',
          message: `Wheel quality score ${rated.score}% (Good is ${GOOD_SCORE}% or higher).`});
        result.push({...base, strategy, legs, lots: 1, capital, stockShares, checks, ticket, wheel,
          ...proposalMetrics(spot, dte, legs, stockShares, 1, capital)});
      }
    }
  }
  return result;
}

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
        limitPrice: legs[1].limit, bid: replacement.bid, ask: replacement.ask, earningsDate: null,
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
  const shareReview = held.slice(0, 6).flatMap(ticker => accounts.flatMap(account => {
    const shares = shareQuantity(account, ticker);
    const trim = Math.floor(shares * .05);
    return trim > 0 ? [ticker + ': trimming ' + trim + ' of ' + shares + ' shares would reduce direct share exposure by about 5%.'] : [];
  }));
  if (plan.intent === 'hedge') {
    const {betaWeightedSpyDelta, missingBetaTickers} = computePortfolioTelemetry(accounts, now,
      await engine.portfolioMarketData(telemetryMarketTickers(accounts)));
    if (betaWeightedSpyDelta === null || betaWeightedSpyDelta <= 0 || missingBetaTickers.length) {
      const missing = missingBetaTickers.length ? ' Missing beta coverage: ' + missingBetaTickers.join(', ') + '.' : '';
      return {proposals: [], source, message: 'A portfolio-wide SPY hedge cannot be sized from the available beta data.' + missing +
        (shareReview.length ? ' Position-level review: ' + shareReview.join(' ') : ' Review position sizes and refresh portfolio holdings before sizing protection.')};
    }
    hedgeTarget = betaWeightedSpyDelta * .05;
  }
  const covered = held.filter(symbol => accounts.some(account => equityShares(account, symbol)));
  const defaults = plan.intent === 'calls' ? covered : plan.intent === 'puts' ? watchlist : [...covered.slice(0, 3), ...watchlist, ...held];
  const symbols = plan.intent === 'hedge' ? ['SPY'] : [...new Set(input.symbols ?? (plan.symbols.length ? plan.symbols : defaults))].slice(0, 6);
  const days = input.days ?? plan.days;
  const [chains, overview] = await Promise.all([
    Promise.allSettled(symbols.map(symbol => nearestChain(engine, symbol, days, days - 8, days + 10))),
    plan.intent === 'spread' && symbols.length ? engine.overview(symbols.join(','), undefined, true) : null,
  ]);
  const candidates = chains.flatMap(outcome => {
    if (outcome.status !== 'fulfilled' || !outcome.value) return [];
    const quote = overview?.quotes.find(row => row.symbol === outcome.value!.symbol && row.analyticsSource !== 'simulated');
    return openProposals(plan, outcome.value, accounts, now, quote?.ivRank ?? null, hedgeTarget);
  });
  const byQuality = qualityIntents.has(plan.intent);
  const ranked = candidates.sort((a, b) => (byQuality ? (b.wheel?.score ?? -1) - (a.wheel?.score ?? -1) : 0) ||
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
  const message = !symbols.length ? 'No synced share lots meet the scan criteria.' :
    !proposals.length ? `No matching proposals across ${symbols.join(', ')}.${plan.intent === 'spread' ? ' Verified IV rank of 50 or higher and a liquid credit spread are required.' : ''}` +
      (plan.intent === 'hedge' && shareReview.length ? ' Position-level review: ' + shareReview.join(' ') : '') :
    !eligible.length ? 'Guardrails blocked staging. Review the checks on each proposal.' :
    plan.intent === 'hedge' ? 'Ranked by modeled expected value for a 5% reduction in beta-weighted SPY delta.' :
    byQuality ? `Ranked by Wheel quality score (delta band, 30-day return, liquidity) across ${symbols.join(', ')}.` :
      `Ranked by modeled expected value across ${symbols.join(', ')}.`;
  return {proposals, source, message: message + (unavailable ? ` Market chains or expirations unavailable for ${unavailable} of ${symbols.length} symbols.` : '')};
}
