// "Copy trade plan" export: one Markdown block per contract for a trading journal.
// It repeats only figures already on screen and labels where each quote came from and when.

import {estimatedDelta} from '../csp.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const usd = value => finite(value) ? '$' + value.toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2}) : '—';
const pct = value => finite(value) ? value.toFixed(2) + '%' : '—';
const cell = value => String(value ?? '—').replace(/[|\r\n]+/g, ' ').replace(/\s+/g, ' ').trim() || '—';
const DAY = 86_400_000;

function markdown(plan) {
  const rows = [
    ['Contract', plan.contract], ['Expiration', (plan.expiration ?? '—') + (finite(plan.dte) ? ' (' + plan.dte + ' DTE)' : '')],
    ['Strike', usd(plan.strike)], ['Bid / ask', usd(plan.bid) + ' / ' + usd(plan.ask)], ['Credit', plan.credit],
    ['30-day yield', plan.yield30], [plan.estimated ? 'Est. Δ' : 'Delta', finite(plan.delta) ? plan.delta.toFixed(2) : 'not recorded'],
    ['Break-even', plan.breakEven], ['Quote', plan.quote], ['Guardrails', plan.guardrails],
  ];
  return ['### ' + cell(plan.title), '', ...(plan.banner ? ['> ' + cell(plan.banner), ''] : []), '| Field | Value |', '| --- | --- |',
    ...rows.map(([field, value]) => '| ' + field + ' | ' + cell(value) + ' |'), '', '_Paper planning only · Options Lab · copied ' +
    new Date(plan.copiedAt).toISOString() + '_'].join('\n');
}

/** Plan for a ranked Wheel contract from the Wheel Terminal. */
export function contractPlan(row, {side, symbol, dataSource, provider, costBasis, now = Date.now()} = {}) {
  const put = side === 'PUT';
  const premium = finite(row?.premium) ? row.premium / 100 : null;
  const basis = finite(costBasis) && costBasis > 0 ? costBasis : finite(row?.spot) ? row.spot : null;
  const breakEven = premium === null ? '—' : put ? usd(row.strike - premium) + ' (strike − premium)'
    : basis === null ? '—' : usd(basis - premium) + (basis === costBasis ? ' (cost basis − premium)' : ' (today’s price − premium)');
  const guardrails = [row?.v2 ? 'Wheel Score ' + row.v2.wheelScore : null, row?.score != null ? 'Strict gate: Quality ' + row.score + '%' : null, ...(row?.reasons ?? []),
    row?.earningsFlag ? row.earningsFlag.label + ' ' + row.earningsFlag.date : null].filter(Boolean);
  return markdown({
    title: symbol + ' ' + (put ? 'cash-secured put' : 'covered call') + ' · sell to open', contract: symbol + ' ' + usd(row?.strike) + ' ' + (put ? 'put' : 'call'),
    expiration: row?.expiration, dte: row?.dte, strike: row?.strike, bid: row?.bid, ask: row?.ask,
    credit: finite(row?.premium) ? usd(row.premium) + ' per contract at the bid' : '—', yield30: pct(row?.monthly), delta: row?.delta, estimated: Boolean(row) && estimatedDelta(row),
    breakEven, quote: [row?.provider ?? provider, dataSource, row?.quoteAt ? 'quoted ' + row.quoteAt : 'quote time unavailable'].filter(Boolean).join(' · '),
    guardrails: guardrails.length ? guardrails.join('; ') : 'No quote-check failures',
    banner: dataSource === 'close' ? 'Closing quotes, not live. Re-check bid and ask at the open.' : dataSource === 'simulated' ? 'Simulated practice quotes, not market prices.' : null,
    copiedAt: now,
  });
}

/** Plan for a staged paper proposal, with its server risk checks. */
export function ticketPlan(ticket, checks = [], {now = Date.now(), labels = {}} = {}) {
  const put = ticket.strategy === 'cash-secured-put';
  const dte = /^\d{4}-\d\d-\d\d$/.test(ticket.expiration ?? '') ? Math.round((Date.parse(ticket.expiration + 'T12:00:00Z') - Date.parse(new Date(now).toLocaleDateString('en-CA', {timeZone: 'America/New_York'}) + 'T12:00:00Z')) / DAY) : null;
  const yield30 = put && finite(ticket.limitPrice) && finite(ticket.strike) && ticket.strike > 0 && finite(dte) && dte > 0
    ? pct(100 * ticket.limitPrice / ticket.strike * 30 / dte) + ' on cash reserved' : put ? '—' : 'needs the share price';
  const quoteAge = ticket.quoteAt ? Math.round((now - Date.parse(ticket.quoteAt)) / 1000) : null;
  return markdown({
    title: ticket.ticker + ' ' + (put ? 'cash-secured put' : 'covered call') + ' · ' + ticket.contracts + '× sell to open',
    contract: ticket.ticker + ' ' + usd(ticket.strike) + ' ' + (put ? 'put' : 'call'), expiration: ticket.expiration, dte,
    strike: ticket.strike, bid: ticket.bid ?? null, ask: ticket.ask ?? null,
    credit: usd(ticket.limitPrice) + '/sh limit · ' + usd(Math.round(ticket.limitPrice * 100 * ticket.contracts * 100) / 100) + ' total',
    yield30, delta: null,
    breakEven: put ? usd(ticket.strike - ticket.limitPrice) + ' (strike − limit credit)' : 'your cost basis − ' + usd(ticket.limitPrice),
    quote: ticket.quoteAt ? 'quoted ' + ticket.quoteAt + (finite(quoteAge) && quoteAge >= 0 ? ' (' + quoteAge + 's before copy)' : '') : 'no quote time recorded',
    guardrails: checks.length ? checks.map(check => (labels[check.code] ?? check.code) + ': ' + check.status).join('; ') : 'Not reviewed yet',
    copiedAt: now,
  });
}

/** Copy text; falls back to a hidden textarea where the async clipboard API is unavailable. */
export async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  area.remove();
  return ok;
}

const orderDay = new Intl.DateTimeFormat('en-US', {timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric'});
/** One plain-text order line: "STO 1x FIGR Dec 24 2026 $29.00 Call @ $0.45 Limit (Mid)". A note for the user, never sent anywhere. */
export function limitOrderText({sell = true, contracts = 1, ticker, expiration, strike, kind, limit, mode}) {
  const day = orderDay.format(new Date(expiration + 'T00:00:00Z')).replace(',', '');
  return (sell ? 'STO' : 'BTC') + ' ' + contracts + 'x ' + ticker + ' ' + day + ' $' + Number(strike).toFixed(2) + ' ' +
    (String(kind).toUpperCase() === 'PUT' ? 'Put' : 'Call') + ' @ $' + Number(limit).toFixed(2) + ' Limit' + (mode ? ' (' + mode + ')' : '');
}

/** Names a limit by where it sits: Bid, Mid, Ask, Target or Custom. */
export function limitMode(limit, {bid, ask, target}) {
  const cents = n => Math.round(n * 100);
  if (cents(limit) === cents(target)) return 'Target';
  if (cents(limit) === cents((bid + ask) / 2)) return 'Mid';
  if (cents(limit) === cents(bid)) return 'Bid';
  if (cents(limit) === cents(ask)) return 'Ask';
  return 'Custom';
}
