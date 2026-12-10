import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {text, uuid, ValidationError} from '../security.ts';

const columns = {
  name: 'name',
  minDte: 'min_dte',
  maxDte: 'max_dte',
  targetDelta: 'target_delta',
  targetOtmPct: 'target_otm_pct',
  minAnnualizedYieldPct: 'min_annualized_yield_pct',
  maxAssignmentRiskPct: 'max_assignment_risk_pct',
  tickerAllowlist: 'ticker_allowlist',
  tickerDenylist: 'ticker_denylist',
} as const;
const fields = Object.keys(columns) as (keyof typeof columns)[];
const projection = [
  'id', 'core_key AS "coreKey"', 'created_at AS "createdAt"', 'updated_at AS "updatedAt"',
  ...fields.map(field => `${columns[field]} AS "${field}"`),
].join(', ');

function numberInRange(value: unknown, label: string, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max ||
      (integer && !Number.isInteger(value))) {
    throw new ValidationError(`${label} must be ${integer ? 'a whole number' : 'a number'} between 0 and ${max}.`);
  }
  return value;
}

function tickers(value: unknown, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) {
    throw new ValidationError(`${label} must be a list of up to 100 tickers.`);
  }
  const normalized = value.map(ticker => typeof ticker === 'string' ? ticker.trim().toUpperCase() : '');
  if (normalized.some(ticker => !/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker))) {
    throw new ValidationError(`${label} contains an invalid ticker.`);
  }
  return [...new Set(normalized)];
}

export function validateStrategyTemplate(body: Record<string, unknown>, existing?: Record<string, unknown>) {
  if (Object.keys(body).some(field => !Object.hasOwn(columns, field))) {
    throw new ValidationError('Unknown strategy template field.');
  }
  if (existing && !Object.keys(body).length) throw new ValidationError('Provide at least one field to update.');
  const rules = {...existing, ...body};
  const name = text(rules.name, 100);
  if (name.includes('\0')) throw new ValidationError('Invalid template name.');
  const minDte = numberInRange(rules.minDte, 'Minimum DTE', 2147483647, true);
  const maxDte = numberInRange(rules.maxDte, 'Maximum DTE', 2147483647, true);
  if (maxDte < minDte) throw new ValidationError('Maximum DTE must be at least the minimum DTE.');
  const targetDelta = rules.targetDelta == null ? null : numberInRange(rules.targetDelta, 'Target absolute delta', 1);
  const targetOtmPct = rules.targetOtmPct == null ? null : numberInRange(rules.targetOtmPct, 'Target OTM percentage', 100);
  if (targetDelta === null && targetOtmPct === null) throw new ValidationError('Provide a delta or OTM target.');
  const minAnnualizedYieldPct = numberInRange(rules.minAnnualizedYieldPct, 'Minimum annualized yield', Number.MAX_VALUE);
  const maxAssignmentRiskPct = numberInRange(rules.maxAssignmentRiskPct, 'Maximum assignment risk percentage', 100);
  const tickerAllowlist = tickers(rules.tickerAllowlist, 'Ticker allowlist');
  const tickerDenylist = tickers(rules.tickerDenylist, 'Ticker denylist');
  if (tickerAllowlist.some(ticker => tickerDenylist.includes(ticker))) {
    throw new ValidationError('A ticker cannot be in both lists.');
  }
  return {name, minDte, maxDte, targetDelta, targetOtmPct, minAnnualizedYieldPct,
    maxAssignmentRiskPct, tickerAllowlist, tickerDenylist};
}

export function strategyTemplatePath(path: string) {
  if (path === 'strategies') return {id: null, allow: ['GET', 'POST']};
  const id = /^strategies\/([^/]+)$/.exec(path)?.[1];
  if (!id || ['list', 'create', 'version', 'payoff'].includes(id)) return null;
  return {id, allow: ['GET', 'PATCH', 'DELETE']};
}

export async function strategyTemplates(c: PoolClient, userId: string, method: string,
  id: string | null, body: Record<string, unknown>): Promise<unknown> {
  if (id === null) {
    if (method === 'GET') {
      return (await c.query(`SELECT ${projection} FROM public.strategy_templates
        WHERE user_id IS NULL OR user_id = $1 ORDER BY user_id NULLS FIRST, name, id`, [userId])).rows;
    }
    const rules = validateStrategyTemplate(body);
    const {rows: [created]} = await c.query(`INSERT INTO public.strategy_templates
      (user_id, ${fields.map(field => columns[field]).join(', ')})
      VALUES ($1, ${fields.map((_, i) => '$' + (i + 2)).join(', ')}) RETURNING ${projection}`,
    [userId, ...fields.map(field => rules[field])]);
    await audit(c, userId, 'strategy_template_created', {id: created.id});
    return created;
  }

  const templateId = uuid(id);
  if (method === 'GET') {
    return (await c.query(`SELECT ${projection} FROM public.strategy_templates
      WHERE id = $1 AND (user_id IS NULL OR user_id = $2)`, [templateId, userId])).rows[0] ?? null;
  }
  if (method === 'DELETE') {
    if (Object.keys(body).length) throw new ValidationError('Send an empty body to delete a template.');
    const {rowCount} = await c.query('DELETE FROM public.strategy_templates WHERE id = $1 AND user_id = $2',
      [templateId, userId]);
    if (!rowCount) return null;
    await audit(c, userId, 'strategy_template_deleted', {id: templateId});
    return {id: templateId};
  }

  const {rows: [existing]} = await c.query(`SELECT ${projection} FROM public.strategy_templates
    WHERE id = $1 AND user_id = $2 FOR UPDATE`, [templateId, userId]);
  if (!existing) return null;
  const rules = validateStrategyTemplate(body, existing);
  const {rows: [updated]} = await c.query(`UPDATE public.strategy_templates
    SET ${fields.map((field, i) => `${columns[field]} = $${i + 3}`).join(', ')},
        updated_at = statement_timestamp()
    WHERE id = $1 AND user_id = $2 RETURNING ${projection}`, [templateId, userId, ...fields.map(field => rules[field])]);
  await audit(c, userId, 'strategy_template_updated', {id: templateId});
  return updated;
}
