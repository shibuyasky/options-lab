import type {PoolClient} from 'pg';
import {calendarDay, underlyingTicker, uuid, ValidationError} from '../security.ts';
import {logBrokerError, marketQuotes} from './snaptrade.ts';
import {DAY_MS, marketDate} from '../market-date.ts';

type AlertCondition = {ticker: string; expiration: string; enabled: boolean} & (
  {kind: 'expiration'; daysBefore: number} |
  {kind: 'itm'; optionType: 'CALL' | 'PUT'; strike: number; thresholdPercent: number}
);
type AlertRule = AlertCondition & {id: string};
const daysRemaining = (expiration: string, today: string) => (Date.parse(expiration) - Date.parse(today)) / DAY_MS;

export function alertTrigger(rule: AlertCondition, today: string, spot?: number) {
  const daysToExpiration = daysRemaining(rule.expiration, today);
  if (!rule.enabled || !Number.isFinite(daysToExpiration) || daysToExpiration < 0) return null;
  if (rule.kind === 'expiration') {
    return daysToExpiration <= rule.daysBefore ? {daysToExpiration, spot: null} : null;
  }
  if (spot === undefined || !Number.isFinite(spot) || spot <= 0) return null;
  const distance = rule.optionType === 'CALL' ? spot - rule.strike : rule.strike - spot;
  const threshold = rule.strike * rule.thresholdPercent / 100;
  const tolerance = Math.max(spot, rule.strike) * Number.EPSILON * 2;
  return distance > 0 && distance + tolerance >= threshold ? {daysToExpiration, spot} : null;
}

export function alertRoute(path: string) {
  if (path === 'alerts') return {action: 'rules', allow: ['GET', 'POST']} as const;
  if (path === 'alerts/check') return {action: 'check', allow: ['POST']} as const;
  const match = /^alerts\/([a-f0-9-]{36})$/i.exec(path);
  if (match) return {action: 'rule', id: match[1], allow: ['PATCH', 'DELETE']} as const;
  return null;
}

const ruleFields = `r.id, r.kind, r.ticker, r.expiration::text, r.days_before AS "daysBefore",
  r.option_type AS "optionType", r.strike::float8, r.threshold_percent::float8 AS "thresholdPercent",
  r.enabled, r.created_at AS "createdAt"`;

function rangedNumber(value: unknown, min: number, max: number, label: string, integer = false) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
      (integer && !Number.isInteger(value))) {
    throw new ValidationError(`Enter ${label} between ${min} and ${max}.`);
  }
  return value;
}

export async function listAlerts(c: PoolClient, userId: string) {
  const {rows: rules} = await c.query(`SELECT ${ruleFields}, h.triggered_at AS "triggeredAt"
    FROM alert_rules r LEFT JOIN alert_history h ON (h.tenant_id, h.rule_id) = (r.tenant_id, r.id)
    WHERE r.tenant_id=$1 AND r.deleted_at IS NULL ORDER BY r.created_at DESC, r.id`, [userId]);
  const {rows: history} = await c.query(`SELECT h.rule_id AS "ruleId", h.triggered_at AS "triggeredAt", r.kind,
      r.ticker, r.expiration::text, r.option_type AS "optionType", r.strike::float8,
      h.days_to_expiration AS "daysToExpiration", h.spot::float8
    FROM alert_history h JOIN alert_rules r ON (r.tenant_id, r.id) = (h.tenant_id, h.rule_id)
    WHERE h.tenant_id=$1 ORDER BY h.triggered_at DESC, h.rule_id LIMIT 100`, [userId]);
  return {rules, history};
}

export const MAX_ALERT_RULES = 200;

export async function createAlert(c: PoolClient, userId: string, body: Record<string, unknown>) {
  const {kind} = body;
  if (kind !== 'expiration' && kind !== 'itm') throw new ValidationError('Choose an expiration or in-the-money alert.');
  const ticker = underlyingTicker(body.ticker);
  const expiration = calendarDay(body.expiration, 'expiration date');
  const daysBefore = kind === 'expiration' ? rangedNumber(body.daysBefore, 0, 365, 'whole days', true) : null;
  const optionType = kind === 'itm' ? body.optionType : null;
  if (kind === 'itm' && optionType !== 'CALL' && optionType !== 'PUT') throw new ValidationError('Choose call or put.');
  const strike = kind === 'itm' ? rangedNumber(body.strike, 0.01, 1_000_000, 'a strike') : null;
  const threshold = kind === 'itm' ? rangedNumber(body.thresholdPercent ?? 0, 0, 100, 'an ITM percentage') : null;
  // Delivery checks every rule inside one function run, so the count is capped (SEC-13).
  const {rows: [{count}]} = await c.query('SELECT count(*)::int AS count FROM alert_rules WHERE tenant_id=$1 AND deleted_at IS NULL', [userId]);
  if (count >= MAX_ALERT_RULES) throw new ValidationError('You can keep at most ' + MAX_ALERT_RULES + ' alerts. Delete one to add another.');
  const {rows: [rule]} = await c.query(`INSERT INTO alert_rules AS r
    (tenant_id, kind, ticker, expiration, days_before, option_type, strike, threshold_percent)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${ruleFields}`,
    [userId, kind, ticker, expiration, daysBefore, optionType, strike, threshold]);
  return rule;
}

export async function updateAlert(c: PoolClient, userId: string, id: string, method: string, body: Record<string, unknown>) {
  uuid(id);
  if (method === 'DELETE') {
    const {rows: [rule]} = await c.query(`UPDATE alert_rules SET enabled=false, deleted_at=statement_timestamp()
      WHERE tenant_id=$1 AND id=$2 AND deleted_at IS NULL RETURNING id`, [userId, id]);
    return rule ?? null;
  }
  if (typeof body.enabled !== 'boolean') throw new ValidationError('Provide an enabled or paused state.');
  const {rows: [rule]} = await c.query(`UPDATE alert_rules AS r SET enabled=$3
    WHERE r.tenant_id=$1 AND r.id=$2 AND r.deleted_at IS NULL RETURNING ${ruleFields}`, [userId, id, body.enabled]);
  return rule ?? null;
}

export async function alertMarketQuotes(c: PoolClient, userId: string, tickers: string[]) {
  const prices = new Map<string, number>();
  for (let index = 0; index < tickers.length; index += 10) {
    try {
      const result = await marketQuotes(c, userId, tickers.slice(index, index + 10).join(','));
      if (!result.available) break;
      for (const quote of result.quotes) {
        if (typeof quote.last === 'number' && Number.isFinite(quote.last) && quote.last > 0) {
          prices.set(quote.ticker.toUpperCase(), quote.last);
        }
      }
    } catch (error) {
      logBrokerError('alerts.marketQuotes', error);
      break;
    }
  }
  return prices;
}

export async function checkAlerts(c: PoolClient, userId: string,
  getQuotes: (tickers: string[]) => Promise<ReadonlyMap<string, number>>, now = Date.now()) {
  const today = marketDate(now);
  const {rows: rules} = await c.query<AlertRule>(`SELECT ${ruleFields} FROM alert_rules r
    WHERE r.tenant_id=$1 AND r.enabled AND r.deleted_at IS NULL AND r.expiration >= $2::date
    AND NOT EXISTS (SELECT 1 FROM alert_history h WHERE h.tenant_id=r.tenant_id AND h.rule_id=r.id)
    ORDER BY r.id`, [userId, today]);
  const tickers = [...new Set(rules.filter(rule => rule.kind === 'itm').map(rule => rule.ticker))];
  const quotes = tickers.length ? await getQuotes(tickers) : new Map<string, number>();
  const missingQuotes = tickers.filter(ticker => {
    const price = quotes.get(ticker);
    return price === undefined || !Number.isFinite(price) || price <= 0;
  });
  const triggers = rules.flatMap(rule => {
    const trigger = alertTrigger(rule, today, quotes.get(rule.ticker));
    return trigger ? [{ruleId: rule.id, ...trigger}] : [];
  });
  if (!triggers.length) return {triggered: 0, missingQuotes};

  // Lock eligible rules in a stable order so a concurrent pause/delete and check have a clear ordering.
  const {rowCount} = await c.query(`WITH eligible AS (
      SELECT r.tenant_id, r.id, t."daysToExpiration", t.spot
      FROM alert_rules r JOIN jsonb_to_recordset($2::jsonb)
        AS t("ruleId" uuid, "daysToExpiration" integer, spot numeric) ON r.id=t."ruleId"
      WHERE r.tenant_id=$1 AND r.enabled AND r.deleted_at IS NULL ORDER BY r.id FOR SHARE OF r
    ) INSERT INTO alert_history (tenant_id, rule_id, days_to_expiration, spot)
      SELECT tenant_id, id, "daysToExpiration", spot FROM eligible ON CONFLICT (tenant_id, rule_id) DO NOTHING`,
    [userId, JSON.stringify(triggers)]);
  return {triggered: rowCount ?? 0, missingQuotes};
}
