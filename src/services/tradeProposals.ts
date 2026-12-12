import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import {text, uuid, ValidationError} from '../security.ts';
import {evaluateTrade, issueTradeConfirmation, parseTradeTicket, validTradeConfirmation} from './tradeGuardrails.ts';
import type {TradeRiskReview, TradeTicket} from './tradeGuardrails.ts';
import type {BrokerPortfolio} from './portfolioAnalytics.ts';
import {proposalJournalEntry, upsertAutoJournal} from './journal.ts';

type Status = 'draft' | 'approved' | 'rejected' | 'submitted';
type Action = 'review' | 'approve' | 'reject' | 'submit';
type ProposalRoute = {allow: string[]; id?: string; action?: Action};

export function tradeProposalRoute(path: string): ProposalRoute | null {
  if (path === 'trades/proposals') return {allow: ['GET', 'POST']};
  const match = /^trades\/proposals\/([^/]+)(?:\/(review|approve|reject|submit))?$/.exec(path);
  if (!match) return null;
  const action = match[2] as Action | undefined;
  return {id: match[1], action, allow: [action ? 'POST' : 'GET']};
}

interface Proposal {
  id: string;
  account_id: string;
  ticket: TradeTicket;
  risk_checks: TradeRiskReview;
  status: Status;
  created_at: Date;
  updated_at: Date;
  approved_at: Date | null;
  rejected_at: Date | null;
  submitted_at: Date | null;
  submission_mode: 'paper' | null;
}
interface LockedProposal extends Proposal {
  confirmation_hash: string | null;
  confirmation_expires_at: Date | null;
}

const fields = 'id, account_id, ticket, risk_checks, status, created_at, updated_at, approved_at, rejected_at, submitted_at, submission_mode';
const missing = {status: 404, body: {error: 'Trade proposal not found.'}};
const conflict = {status: 409, body: {error: 'This action is unavailable for the current proposal status.'}};
const result = (data: unknown, status = 200) => ({status, body: {data}});

async function readAccount(c: PoolClient, tenantId: string, accountId: string) {
  const {rows: [account]} = await c.query<BrokerPortfolio>(
    'SELECT account_id, account, balances, positions, synced_at FROM broker_portfolios WHERE tenant_id=$1 AND account_id=$2 FOR SHARE',
    [tenantId, accountId]);
  return account ?? null;
}

async function audit(c: PoolClient, tenantId: string, proposalId: string,
  event: 'created' | 'reviewed' | 'blocked' | 'approved' | 'rejected' | 'submitted', details: object) {
  await c.query('INSERT INTO trade_proposal_audit(tenant_id, proposal_id, event, details) VALUES($1,$2,$3,$4)',
    [tenantId, proposalId, event, details]);
}

async function saveReview(c: PoolClient, key: string[], risk: TradeRiskReview,
  confirmation?: ReturnType<typeof issueTradeConfirmation>) {
  const {rows: [proposal]} = await c.query<Proposal>(`
    UPDATE trade_proposals SET risk_checks=$3, confirmation_hash=$4, confirmation_expires_at=$5,
      updated_at=statement_timestamp()
    WHERE tenant_id=$1 AND id=$2 RETURNING ${fields}`,
    [...key, risk, confirmation?.confirmationHash ?? null, confirmation?.expiresAt ?? null]);
  return proposal;
}

export async function tradeProposals(c: PoolClient, tenantId: string, sessionHash: string, route: ProposalRoute,
  method: string, input: Record<string, unknown>, now = Date.now) {
  if (!route.id) {
    if (method === 'GET') return result((await c.query<Proposal>(`
      SELECT ${fields} FROM trade_proposals WHERE tenant_id=$1 ORDER BY created_at DESC, id LIMIT 100`, [tenantId])).rows);
    const accountId = text(input.accountId, 128);
    const ticket = parseTradeTicket(input);
    const account = await readAccount(c, tenantId, accountId);
    if (!account) return {status: 404, body: {error: 'Select a synced brokerage account.'}};
    const risk = evaluateTrade(ticket, account, now());
    const {rows: [proposal]} = await c.query<Proposal>(`
      INSERT INTO trade_proposals(tenant_id, account_id, ticket, risk_checks) VALUES($1,$2,$3,$4) RETURNING ${fields}`,
      [tenantId, accountId, ticket, risk]);
    await audit(c, tenantId, proposal.id, 'created', {risk});
    return result(proposal, 201);
  }

  const id = uuid(route.id);
  const key = [tenantId, id];
  if (!route.action) {
    const {rows: [proposal]} = await c.query<Proposal>(`SELECT ${fields} FROM trade_proposals WHERE tenant_id=$1 AND id=$2`, key);
    if (!proposal) return missing;
    const {rows: history} = await c.query(`SELECT event, details, created_at FROM trade_proposal_audit
      WHERE tenant_id=$1 AND proposal_id=$2 ORDER BY created_at DESC, id LIMIT 100`, key);
    return result({...proposal, history});
  }

  const {action} = route;
  const {rows: [proposal]} = await c.query<LockedProposal>(`
    SELECT ${fields}, confirmation_hash, confirmation_expires_at FROM trade_proposals
    WHERE tenant_id=$1 AND id=$2 FOR UPDATE`, key);
  if (!proposal) return missing;
  if (proposal.status !== 'draft' && proposal.status !== 'approved') return conflict;

  if (action === 'reject') {
    const reason = input.reason == null ? null : text(input.reason, 500);
    const {rows: [rejected]} = await c.query<Proposal>(`
      UPDATE trade_proposals SET status='rejected', rejected_at=statement_timestamp(), updated_at=statement_timestamp(),
        confirmation_hash=NULL, confirmation_expires_at=NULL
      WHERE tenant_id=$1 AND id=$2 RETURNING ${fields}`, key);
    await audit(c, tenantId, id, 'rejected', {reason, previousStatus: proposal.status});
    return result(rejected);
  }

  if ((action === 'approve' && proposal.status !== 'draft') ||
      (action === 'submit' && proposal.status !== 'approved')) return conflict;

  if (action === 'submit') {
    if (input.mode === 'live') {
      const optedIn = process.env.ENABLE_LIVE_TRADING === 'true';
      const reason = optedIn ? 'Live submission requires a supported trading connection.' : 'Live trading is disabled.';
      await audit(c, tenantId, id, 'blocked', {action, mode: 'live', reason});
      return {status: optedIn ? 501 : 403, body: {error: reason + ' Paper submission is available.'}};
    }
    if (input.mode !== undefined && input.mode !== 'paper') throw new ValidationError('Choose paper submission.');
  }

  const account = await readAccount(c, tenantId, proposal.account_id);
  const checkedAt = now();
  const risk = evaluateTrade(proposal.ticket, account, checkedAt);
  if (action === 'review') {
    const confirmation = risk.canApprove ? issueTradeConfirmation(sessionHash, checkedAt) : undefined;
    const reviewed = await saveReview(c, key, risk, confirmation);
    await audit(c, tenantId, id, 'reviewed', {risk, status: reviewed.status});
    return result({...reviewed, confirmationToken: confirmation?.confirmationToken ?? null,
      confirmationExpiresAt: confirmation?.expiresAt ?? null});
  }

  let error: string | undefined;
  const sameRisk = isDeepStrictEqual(risk, proposal.risk_checks);
  const hasWarnings = risk.checks.some(check => check.status === 'warning');
  if (!risk.canApprove) error = 'Resolve the blocked risk checks before confirming.';
  else if (!sameRisk) error = 'Risk checks changed. Review the updated results before confirming.';
  else if (!validTradeConfirmation(input.confirmationToken, sessionHash, proposal.confirmation_hash,
    proposal.confirmation_expires_at, checkedAt)) error = 'Review this proposal again to get a valid confirmation.';
  else if (hasWarnings && input.acknowledgeWarnings !== true) error = 'Acknowledge the risk warnings before confirming.';

  if (error) {
    // Keep a valid review available when the user still needs to acknowledge its warnings.
    if (!risk.canApprove || !sameRisk) await saveReview(c, key, risk);
    await audit(c, tenantId, id, 'blocked', {action, risk, reason: error});
    return {status: 409, body: {error, data: {risk_checks: risk}}};
  }

  const approving = action === 'approve';
  const {rows: [updated]} = await c.query<Proposal>(`
    UPDATE trade_proposals SET status=$3, updated_at=statement_timestamp(), confirmation_hash=NULL, confirmation_expires_at=NULL,
      ${approving ? "approved_at=statement_timestamp()" : "submitted_at=statement_timestamp(), submission_mode='paper'"}
    WHERE tenant_id=$1 AND id=$2 RETURNING ${fields}`, [...key, approving ? 'approved' : 'submitted']);
  await audit(c, tenantId, id, approving ? 'approved' : 'submitted',
    {risk, acknowledgedWarnings: hasWarnings, ...(approving ? {} : {mode: 'paper'})});
  // Same transaction: a paper submission and its journal entry commit together.
  if (!approving) await upsertAutoJournal(c, tenantId, proposalJournalEntry(updated, checkedAt));
  return result(updated);
}
