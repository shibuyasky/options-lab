import type {IncomingMessage} from 'node:http';
import {z} from 'zod';
import {alertRoute} from './services/alerts.ts';
import {BACKTEST_MAX_BARS} from './services/backtester.ts';
import {journalEntryRoute} from './services/journal.ts';
import {scenarioPayoffSchema} from './services/payoffEngine.ts';
import {autopilotInput} from './services/autopilot.ts';
import {strategyTemplatePath} from './services/strategyTemplates.ts';
import {tradeProposalRoute} from './services/tradeProposals.ts';

const empty = z.strictObject({});
const text = (max: number) => z.string().max(max).regex(/\S/);
const uuid = z.guid();
const day = z.iso.date();
const ticker = z.string().trim().regex(/^[A-Z][A-Z0-9.\-]{0,14}$/i);
const tickerList = z.array(ticker).max(100).optional();
const decimal = z.string().regex(/^-?\d{1,16}(\.\d{1,8})?$/);
const price = z.number().min(0.01).max(1_000_000);
/** Whole cents, so it can be stored as an integer. */
const strikePrice = () => price.refine(value => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6);
const percent = z.number().min(0).max(100);
const dte = z.int().min(0).max(2_147_483_647);

const password = z.string().max(128);
// Unknown keys are dropped, so a client can never send its own role.
const registration = z.object({displayName: z.string().max(200), username: z.string().max(200), password,
  email: z.string().max(300).nullish(), ownerCode: z.string().max(200).optional()});
const rankedOrder = z.strictObject({
  idempotencyKey: uuid, action: z.enum(['STO', 'BTC', 'ROLL']), ticker, kind: z.enum(['PUT', 'CALL']), strike: strikePrice(), expiration: day,
  contracts: z.int().min(1).max(1000), rollTo: z.strictObject({strike: strikePrice(), expiration: day}).optional(),
}).refine(order => (order.action === 'ROLL') === (order.rollTo !== undefined));
// The service checks the pseudonym, so a bad one gets its own error code.
const leaderboardPreferences = z.strictObject({mode: z.enum(['paper', 'live']), optIn: z.boolean(), pseudonym: z.string().max(200).nullish()});
// Paper trades and the watchlist of one account. The browser validates the trades when it loads them; nothing on the server acts on them.
const accountState = z.strictObject({revision: z.int().min(0), watchlist: z.array(ticker).max(15).optional(),
  paper: z.record(z.string(), z.unknown()).nullish()});
const template = z.strictObject({
  name: text(100), minDte: dte, maxDte: dte,
  targetDelta: z.number().min(0).max(1).nullish(), targetOtmPct: percent.nullish(),
  minAnnualizedYieldPct: z.number().min(0), maxAssignmentRiskPct: percent,
  tickerAllowlist: tickerList, tickerDenylist: tickerList,
});
const journal = z.strictObject({
  accountId: uuid.nullish(), ticker: ticker.nullish(), strategy: text(80).nullish(),
  tradedOn: day.nullish(), tags: z.array(text(32)).max(12).optional(), note: text(4000),
});
// Edits may clear the personal note on an auto-tracked trade; the database keeps manual notes non-empty.
const journalEdit = journal.extend({note: z.string().max(4000)}).partial().refine(body => Object.keys(body).length > 0);
const hasEdits = (body: object) => Object.keys(body).length > 0;
const alert = z.discriminatedUnion('kind', [
  z.strictObject({kind: z.literal('expiration'), ticker, expiration: day, daysBefore: z.int().min(0).max(365)}),
  z.strictObject({kind: z.literal('itm'), ticker, expiration: day, optionType: z.enum(['CALL', 'PUT']),
    strike: price, thresholdPercent: percent.nullish()}),
]);
const proposal = z.strictObject({
  accountId: text(128), ticker, strategy: z.enum(['covered-call', 'cash-secured-put']), expiration: day,
  strike: price, contracts: z.int().min(1).max(1000), limitPrice: price, bid: z.number().min(0).max(1_000_000).nullish(),
  ask: price.nullish(), quoteAt: z.iso.datetime({offset: true}).nullish(), earningsDate: day.nullish(),
});
const confirmation = {
  confirmationToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  acknowledgeWarnings: z.boolean().optional(),
};
const proposalActions = {
  review: empty,
  approve: z.strictObject(confirmation),
  reject: z.strictObject({reason: text(500).nullish()}),
  submit: z.union([
    z.strictObject({...confirmation, mode: z.literal('paper').optional()}),
    z.strictObject({mode: z.literal('live'), confirmationToken: confirmation.confirmationToken.optional(),
      acknowledgeWarnings: confirmation.acknowledgeWarnings}),
  ]),
};
const draft = z.strictObject({
  template: z.enum(['time-efficiency', 'capital-protection', 'maximum-income', 'wheel', 'portfolio-recovery', 'custom']),
  description: text(2000), executionEnabled: z.literal(false).optional(),
});
const payoff = z.strictObject({
  strategy: z.enum(['covered-call', 'cash-secured-put', 'bull-put-spread', 'bear-call-spread', 'iron-condor', 'collar']),
  dte: z.int().min(1).max(3650), contracts: z.int().min(1).max(10_000), stockBasis: z.number().min(0).max(1_000_000).optional(),
  legs: z.array(z.strictObject({strike: z.number().min(0.0001).max(1_000_000),
    premium: z.number().min(0).max(1_000_000)})).min(1).max(4),
});
const bar = z.strictObject({date: day, open: price, high: price, low: price, close: price, volume: z.int().min(0)});
const backtest = z.strictObject({
  strategy: z.enum(['covered-call', 'wheel', 'credit-spread']),
  shortDelta: z.number().min(0.05).max(0.50).optional(), dte: z.int().min(1).max(365).optional(),
  initialCapital: z.number().min(1).max(1_000_000_000).optional(),
  spreadType: z.enum(['bull-put', 'bear-call']).optional(), spreadWidth: price.optional(),
  bars: z.array(bar).min(2).max(BACKTEST_MAX_BARS),
});

type Methods = Partial<Record<string, z.ZodType<Record<string, unknown>> | null>>;
const routes = new Map<string, Methods>([
  ['market/tape',{GET:null}],
  ['market/chart',{GET:null}],
  ['market/option-quotes',{GET:null}],
  ['health', {GET: null, HEAD: null}],
  ['auth/config', {GET: null}],
  ['auth/session', {GET: null, POST: empty}],
  ['auth/logout', {POST: empty}],
  ['auth/me', {GET: null}],
  ['auth/register', {POST: registration}],
  ['auth/login', {POST: z.object({identifier: z.string().max(300), password})}],
  ['account/state', {GET: null, PUT: accountState}],
  ['admin/users', {GET: null}],
  ['admin/users/:id/status', {PATCH: z.strictObject({status: z.enum(['active', 'disabled'])})}],
  ['admin/users/:id/revoke-sessions', {POST: empty}],
  ['admin/users/:id/trades', {GET: null}],
  ['admin/users/:id/ranked', {GET: null}],
  ['risk/status', {GET: null}],
  ['wheel', {GET: null, POST: empty, PATCH: z.strictObject({
    accountId: text(200), cycleId: z.string().regex(/^[a-f0-9]{64}$/), tracked: z.boolean(),
  })}],
  ['analysis/portfolio', {POST: empty}],
  ['analysis/autopilot', {POST: autopilotInput}],
  ['analytics/payoff', {POST: scenarioPayoffSchema}],
  ['market/quotes', {GET: null}],
  ['market/symbols', {GET: null}],
  ['market/screener', {GET: null}],
  ['market/overview', {GET: null}],
  ['market/chain', {GET: null}],
  ['quotes/robinhood/connect', {POST:empty}],
  ['quotes/robinhood/status', {GET:null}],
  ['market/options/:symbol', {GET: null}],
  ['broker/status', {GET: null}],
  ['broker/portfolio', {GET: null}],
  ['broker/accounts', {GET: null}],
  ['broker/connect', {POST: empty}],
  ['broker/sync', {POST: empty}],
  ['broker/disconnect', {POST: empty}],
  ['brokers', {GET: null}],
  ['brokers/connect', {POST: empty}],
  ['brokers/sync', {POST: empty}],
  ['brokers/accounts', {GET: null, POST: z.strictObject({label: text(200)})}],
  ['brokers/connections', {GET: null}],
  ['strategies', {GET: null, POST: template}],
  ['strategies/:id', {GET: null, PATCH: template.partial().refine(hasEdits), DELETE: empty}],
  ['strategies/list', {GET: null}],
  ['strategies/create', {POST: z.strictObject({accountId: uuid, name: text(200), rules: draft})}],
  ['strategies/version', {POST: z.strictObject({strategyId: uuid, rules: draft})}],
  ['strategies/payoff', {POST: payoff}],
  ['portfolio', {GET: null}],
  ['portfolio/telemetry', {GET: null}],
  ['portfolio/snapshots', {GET: null, POST: z.strictObject({
    accountId: uuid, observedAt: z.iso.datetime({precision: 3}), currency: z.literal('USD'),
    equity: decimal, cash: decimal, realizedPnl: decimal, marginDebit: decimal.refine(value => !value.startsWith('-')),
  })}],
  ['opportunities/list', {GET: null}],
  ['orders/list', {GET: null}],
  ['orders/submit', {GET: null, POST: empty}],
  ['journal', {GET: null, POST: journal}],
  ['journal/:id', {GET: null, PATCH: journalEdit, DELETE: empty}],
  ['journal/list', {GET: null}],
  ['journal/create', {POST: z.strictObject({accountId: uuid, note: text(4000)})}],
  ['alerts', {GET: null, POST: alert}],
  ['alerts/:id', {PATCH: z.strictObject({enabled: z.boolean()}), DELETE: empty}],
  ['alerts/check', {POST: empty}],
  ['alerts/status', {GET: null}],
  ['alerts/test', {POST: empty}],
  ['leaderboard', {GET:null}],
  ['leaderboard/weeks', {GET:null}],
  ['leaderboard/users', {GET: null}],
  ['leaderboard/users/me', {GET: null}],
  ['leaderboard/users/preferences', {PATCH: leaderboardPreferences}],
  ['ranked-paper/account', {GET: null}],
  ['ranked-paper/orders', {POST: rankedOrder}],
  ['admin/leaderboard/users/reconcile', {POST: empty}],
  ['leaderboard/live-quotes', {POST:null}],
  ['leaderboard/refresh', {POST:null}],
  ['leaderboard/settle', {POST:null}],
  ['cron/covered-call-watch', {GET: null}],
  ['backtest', {POST: backtest}],
  ['trades/proposals', {GET: null, POST: proposal}],
  ['trades/proposals/:id', {GET: null}],
  ...Object.entries(proposalActions).map(([action, schema]): [string, Methods] =>
    [`trades/proposals/:id/${action}`, {POST: schema}]),
]);

export function resolveApiRoute(path: string) {
  const alertsPath = alertRoute(path);
  const journalPath = journalEntryRoute(path);
  const templatePath = strategyTemplatePath(path);
  const tradePath = tradeProposalRoute(path);
  const adminUser = path.match(/^admin\/users\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(status|revoke-sessions|trades|ranked)$/);
  let name = path;
  if (alertsPath?.action === 'rule') name = 'alerts/:id';
  else if (journalPath?.id) name = 'journal/:id';
  else if (templatePath?.id) name = 'strategies/:id';
  else if (tradePath?.action) name = `trades/proposals/:id/${tradePath.action}`;
  else if (tradePath?.id) name = 'trades/proposals/:id';
  else if (adminUser) name = 'admin/users/:id/' + adminUser[2];
  else if (path.startsWith('market/options/')) name = 'market/options/:symbol';
  const methods = routes.get(name);
  if (!methods || (name === path && name.includes(':'))) return null;
  return {name, methods, alertsPath, journalPath, templatePath, tradePath, adminUserId: adminUser?.[1]};
}

export type ApiRequest = IncomingMessage & {body?: unknown};

export class InvalidBody extends Error {
  readonly status: 400 | 413;
  constructor(status: 400 | 413, message: string) {
    super(message);
    this.status = status;
  }
}

export async function readApiBody(req: ApiRequest, route: string, schema: NonNullable<Methods[string]>) {
  const limit = route === 'backtest' || route === 'account/state' ? 1024 * 1024 : 32 * 1024;
  const tooLarge = () => new InvalidBody(413, 'Body too large');
  if (Number(req.headers['content-length']) > limit) throw tooLarge();
  let input: unknown;
  try {
    if ('body' in req) {
      // Vercel already parses application/json, including top-level strings.
      input = req.body;
      if (Buffer.byteLength(JSON.stringify(input) ?? '') > limit) throw tooLarge();
    } else {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req.iterator({destroyOnReturn: false})) {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += bytes.length;
        if (size > limit) {
          req.resume();
          throw tooLarge();
        }
        chunks.push(bytes);
      }
      if (size) input = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(Buffer.concat(chunks)));
    }
  } catch (error) {
    if (error instanceof InvalidBody) throw error;
    throw new InvalidBody(400, 'Invalid JSON body');
  }
  const result = schema.safeParse(input === undefined && route !== 'analysis/portfolio' ? {} : input);
  if (!result.success) throw new InvalidBody(400, 'Invalid body');
  return result.data;
}
