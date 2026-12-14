import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PoolClient} from 'pg';
import {tradeProposalRoute, tradeProposals} from '../src/services/tradeProposals.ts';
import type {BrokerPortfolio} from '../src/services/portfolioAnalytics.ts';
import type {TradeRiskReview, TradeTicket} from '../src/services/tradeGuardrails.ts';

const proposalId = '6b9566f2-fa12-4d24-aa56-33197a51395d';
const tenantId = '4b9566f2-fa12-4d24-aa56-33197a51395d';
const root = 'trades/proposals';
const date = Date.parse('2026-07-06T17:00:00Z');
const order = {accountId: 'broker', ticker: 'ABC', strategy: 'cash-secured-put', contracts: 1,
  expiration: '2026-07-17', strike: 75, limitPrice: 1, bid: 0.9, ask: 1.1, quoteAt: new Date(date).toISOString(), earningsDate: '2026-07-20'};

interface Proposal {
  id: string;
  account_id: string;
  ticket: TradeTicket;
  risk_checks: TradeRiskReview;
  status: string;
  confirmationToken?: string | null;
  confirmationExpiresAt?: Date | null;
  submission_mode?: string;
  approved_at?: Date;
  rejected_at?: Date;
  history?: {event: string; details: object}[];
}

function fixture() {
  const journal: {sql: string; values: unknown[]}[] = [];
  const history: NonNullable<Proposal['history']> = [];
  let saved: Proposal | undefined;
  let confirmationHash: string | null = null;
  let confirmationExpiresAt: Date | null = null;
  const state = {
    now: date,
    account: {account_id: 'broker', synced_at: new Date(date), positions: [],
      account: {dataFreshness: {balancesAsOf: new Date(date).toISOString(), positionsAsOf: new Date(date).toISOString()}},
      balances: [{currency: 'USD', cash: '7500', buyingPower: '7500', netValue: '50000'}]} as BrokerPortfolio | null,
  };
  const db = {async query(sql: string, values: unknown[]) {
    if (values[0] !== tenantId) return {rows: []};
    const statement = sql.trim();
    if (statement.includes('FROM broker_portfolios')) {
      return {rows: state.account?.account_id === values[1] ? [state.account] : []};
    }
    if (statement.startsWith('INSERT INTO trade_proposals')) {
      const [, account_id, ticket, risk_checks] = values as [string, string, TradeTicket, TradeRiskReview];
      saved = {id: proposalId, account_id, ticket, risk_checks, status: 'draft'};
      return {rows: [{...saved}]};
    }
    if (statement.startsWith('INSERT INTO trade_proposal_audit')) {
      assert.equal(values[1], proposalId);
      history.push({event: values[2] as string, details: values[3] as object});
      return {rows: []};
    }
    if (statement.includes('FROM trade_proposal_audit')) return {rows: [...history].reverse()};
    if (statement.startsWith('INSERT INTO journal')) { journal.push({sql: statement, values}); return {rows: []}; }
    if (!saved || (values[1] && values[1] !== saved.id)) return {rows: []};
    if (statement.endsWith('FOR UPDATE')) {
      return {rows: [{...saved, confirmation_hash: confirmationHash, confirmation_expires_at: confirmationExpiresAt}]};
    }
    if (statement.startsWith('UPDATE trade_proposals')) {
      if (statement.includes('risk_checks=$3')) {
        saved.risk_checks = values[2] as TradeRiskReview;
        confirmationHash = values[3] as string | null;
        confirmationExpiresAt = values[4] as Date | null;
      } else {
        confirmationHash = confirmationExpiresAt = null;
        saved.status = statement.includes("status='rejected'") ? 'rejected' : values[2] as string;
        if (saved.status === 'approved') saved.approved_at = new Date(state.now);
        if (saved.status === 'rejected') saved.rejected_at = new Date(state.now);
        if (saved.status === 'submitted') saved.submission_mode = 'paper';
      }
      return {rows: [{...saved}]};
    }
    assert.match(statement, /^SELECT .*FROM trade_proposals/s);
    return {rows: [{...saved}]};
  }} as unknown as PoolClient;

  async function request(path = root, input: Record<string, unknown> = {}, session = 'session', tenant = tenantId, method = 'POST') {
    const route = tradeProposalRoute(path);
    assert.ok(route);
    const result = await tradeProposals(db, tenant, session, route, method, input, () => state.now);
    return {status: result.status, data: ('data' in result.body ? result.body.data : undefined) as Proposal,
      error: 'error' in result.body ? result.body.error : undefined};
  }
  const act = (action: string, input?: Record<string, unknown>, session?: string) =>
    request(`${root}/${proposalId}/${action}`, input, session);
  return {state, history, journal, request, act};
}

test('proposal routes expose the intended HTTP methods', () => {
  assert.deepEqual(tradeProposalRoute(root)?.allow, ['GET', 'POST']);
  assert.deepEqual(tradeProposalRoute(`${root}/${proposalId}`)?.allow, ['GET']);
  for (const action of ['review', 'approve', 'reject', 'submit']) {
    assert.deepEqual(tradeProposalRoute(`${root}/${proposalId}/${action}`)?.allow, ['POST']);
  }
  assert.equal(tradeProposalRoute(`${root}/${proposalId}/execute`), null);
});

test('paper lifecycle requires a fresh, one-use confirmation at each transition and records its audit trail', async () => {
  const {request, act, history} = fixture();
  const draft = await request(root, order);
  assert.equal(draft.status, 201);
  assert.equal(draft.data.status, 'draft');
  assert.equal(draft.data.confirmationToken, undefined);
  assert.equal((await act('submit')).status, 409);
  assert.equal((await act('approve')).status, 409);

  const first = await act('review');
  const second = await act('review');
  assert.ok(second.data.confirmationToken);
  assert.notEqual(first.data.confirmationToken, second.data.confirmationToken);
  assert.equal((await act('approve', {confirmationToken: first.data.confirmationToken})).status, 409);
  assert.equal((await act('approve', {confirmationToken: second.data.confirmationToken}, 'another session')).status, 409);
  const approval = await act('approve', {confirmationToken: second.data.confirmationToken});
  assert.equal(approval.data.status, 'approved');
  assert.ok(approval.data.approved_at);
  assert.equal(approval.data.submission_mode, undefined);
  assert.equal((await act('approve', {confirmationToken: second.data.confirmationToken})).status, 409);
  assert.equal((await act('submit', {confirmationToken: second.data.confirmationToken})).status, 409);

  const submissionReview = await act('review');
  const submission = await act('submit', {confirmationToken: submissionReview.data.confirmationToken});
  assert.equal(submission.data.status, 'submitted');
  assert.equal(submission.data.submission_mode, 'paper');
  assert.equal((await act('submit', {confirmationToken: submissionReview.data.confirmationToken})).status, 409);
  assert.equal((await act('reject')).status, 409);
  assert.deepEqual(history.map(entry => entry.event), ['created', 'blocked', 'reviewed', 'reviewed',
    'blocked', 'blocked', 'approved', 'blocked', 'reviewed', 'submitted']);
  const detail = await request(`${root}/${proposalId}`, {}, 'session', tenantId, 'GET');
  assert.equal(detail.data.history?.[0].event, 'submitted');
  assert.doesNotMatch(JSON.stringify(detail.data), /confirmationToken|confirmation_hash/);
  assert.equal((await request(`${root}/${proposalId}`, {}, 'other session', 'other tenant', 'GET')).status, 404);
});

test('hard blocks cannot issue confirmations and risk is rechecked when approval or submission is attempted', async () => {
  const {request, act, state} = fixture();
  assert.equal((await request(root, {...order, accountId: 'foreign-account'})).status, 404);
  assert.equal((await request(root, {...order, strike: 76})).data.risk_checks.canApprove, false);
  assert.equal((await act('review')).data.confirmationToken, null);
  assert.match((await act('approve')).error ?? '', /blocked risk/);

  await request(root, order);
  const reviewed = await act('review');
  assert.ok(state.account);
  state.account.synced_at = new Date(state.now - 100);
  assert.match((await act('approve', {confirmationToken: reviewed.data.confirmationToken})).error ?? '', /risk checks changed/i);
  const refreshed = await act('review');
  assert.equal((await act('approve', {confirmationToken: refreshed.data.confirmationToken})).status, 200);

  const submission = await act('review');
  state.account = null;
  const blocked = await act('submit', {confirmationToken: submission.data.confirmationToken});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.risk_checks.canApprove, false);
});

test('warning acknowledgment is explicit and tokens expire independently of the risk data', async () => {
  const {request, act, state, history} = fixture();
  await request(root, {...order, bid: 0, quoteAt: null, earningsDate: null});
  const review = await act('review');
  assert.ok(review.data.confirmationExpiresAt);
  const confirmationToken = review.data.confirmationToken;
  assert.match((await act('approve', {confirmationToken, acknowledgeWarnings: 'true'})).error ?? '', /acknowledge/i);
  state.now = review.data.confirmationExpiresAt.getTime();
  assert.match((await act('approve', {confirmationToken, acknowledgeWarnings: true})).error ?? '', /valid confirmation/);
  const refreshed = await act('review');
  assert.equal((await act('approve', {confirmationToken: refreshed.data.confirmationToken, acknowledgeWarnings: true})).status, 200);
  const submission = await act('review');
  assert.equal((await act('submit', {confirmationToken: submission.data.confirmationToken})).status, 409);
  assert.equal((await act('submit', {confirmationToken: submission.data.confirmationToken, acknowledgeWarnings: true})).status, 200);
  assert.deepEqual(history.find(entry => entry.event === 'approved')?.details,
    {risk: refreshed.data.risk_checks, acknowledgedWarnings: true});
});

test('stored proposals keep the quote time and a stale quote needs explicit acknowledgment at review', async () => {
  const {request, act, state} = fixture();
  const draft = await request(root, order);
  assert.equal(draft.data.ticket.quoteAt, order.quoteAt);
  const fresh = await act('review');
  assert.equal(fresh.data.risk_checks.checks.find(item => item.code === 'quote_freshness')?.status, 'pass');
  state.now = date + 120_001;
  const stale = await act('review');
  const freshness = stale.data.risk_checks.checks.find(item => item.code === 'quote_freshness');
  assert.equal(freshness?.status, 'warning');
  assert.match(freshness?.message ?? '', /not current/);
  assert.match((await act('approve', {confirmationToken: stale.data.confirmationToken})).error ?? '', /acknowledge/i);
  const unquoted = fixture();
  await unquoted.request(root, {...order, quoteAt: null});
  const review = await unquoted.act('review');
  assert.equal(review.data.risk_checks.checks.find(item => item.code === 'quote_freshness')?.status, 'warning');
});

test('reject records the decision and invalidates outstanding approval or submission confirmations', async () => {
  const {request, act, history} = fixture();
  await request(root, order);
  const review = await act('review');
  const rejection = await act('reject', {reason: 'Risk tolerance'});
  assert.equal(rejection.data.status, 'rejected');
  assert.deepEqual(history.at(-1), {event: 'rejected', details: {reason: 'Risk tolerance', previousStatus: 'draft'}});
  assert.equal((await act('approve', {confirmationToken: review.data.confirmationToken})).status, 409);
  assert.equal((await act('review')).status, 409);

  await request(root, order);
  const approval = await act('review');
  await act('approve', {confirmationToken: approval.data.confirmationToken});
  const submission = await act('review');
  assert.equal((await act('reject')).data.status, 'rejected');
  assert.equal((await act('submit', {confirmationToken: submission.data.confirmationToken})).status, 409);
});

test('explicit live requests never fall through to paper, and only literal true opts into the live gate', async () => {
  const {request, act} = fixture();
  await request(root, order);
  const review = await act('review');
  await act('approve', {confirmationToken: review.data.confirmationToken});
  const submission = await act('review');
  const confirmationToken = submission.data.confirmationToken;
  const previous = process.env.ENABLE_LIVE_TRADING;
  try {
    delete process.env.ENABLE_LIVE_TRADING;
    assert.equal((await act('submit', {mode: 'live', confirmationToken})).status, 403);
    process.env.ENABLE_LIVE_TRADING = 'TRUE';
    assert.equal((await act('submit', {mode: 'live', confirmationToken})).status, 403);
    process.env.ENABLE_LIVE_TRADING = 'true';
    assert.equal((await act('submit', {mode: 'live', confirmationToken})).status, 501);
    assert.equal((await act('submit', {mode: 'paper', confirmationToken})).data.status, 'submitted');
  } finally {
    if (previous === undefined) delete process.env.ENABLE_LIVE_TRADING;
    else process.env.ENABLE_LIVE_TRADING = previous;
  }
});

test('a paper submission auto-creates one journal entry with advice and an empty personal note', async () => {
  const {request, act, journal} = fixture();
  await request(root, order);
  const reviewed = await act('review');
  assert.equal((await act('approve', {confirmationToken: reviewed.data.confirmationToken, acknowledgeWarnings: true})).status, 200);
  assert.equal(journal.length, 0, 'approval alone is not a trade');
  const submissionReview = await act('review');
  assert.equal((await act('submit', {confirmationToken: submissionReview.data.confirmationToken, acknowledgeWarnings: true})).status, 200);
  assert.equal(journal.length, 1);
  const [{sql, values}] = journal;
  assert.match(sql, /VALUES \(\$1, \$2, \$3, \$4, \$9, /);
  assert.equal((values as unknown[])[8], '', 'personal note starts empty');
  assert.match(sql, /ON CONFLICT \(user_id, source_ref\)/);
  // A carried-over note may fill an empty note only; an existing note is never overwritten.
  assert.match(sql.split('DO UPDATE')[1], /note=CASE WHEN journal\.note = '' THEN EXCLUDED\.note ELSE journal\.note END/);
  const [tenant, ticker, strategy, , source, sourceRef, trade, advice] = values as string[];
  assert.deepEqual([tenant, ticker, strategy, source, sourceRef], [tenantId, 'ABC', 'Cash-secured put', 'proposal', 'proposal:' + proposalId]);
  const snapshot = JSON.parse(trade), guidance = JSON.parse(advice);
  assert.equal(snapshot.strike, 75);
  assert.equal(snapshot.credit, 100);
  assert.equal(snapshot.quoteAt, order.quoteAt);
  assert.equal(snapshot.delta, null, 'delta is never invented');
  assert.ok(snapshot.monthlyYieldPct > 0);
  assert.ok(guidance.verdict && guidance.nextStep.includes('50%'));
  assert.ok(Array.isArray(guidance.takeaways) && guidance.takeaways.length >= 2);
});
