import {marketDay} from './components/optionMath.js';
import {dividendGuardrail} from './components/coveredCallPlaybook.js';
import {badge, node} from './ui.js';

// The market overview caches provider calendar data. Never use a synthetic event for a market contract.
export function earningsRisk(expiration, event, today = marketDay(Date.now())) {
  if (event?.status === 'not-applicable') return null;
  const date = event?.date;
  if (!['estimated','confirmed'].includes(event?.status) || !/^\d{4}-\d\d-\d\d$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date || date < today)
    return {text:'Earnings date unverified',inside:false};
  return date <= expiration ? {text:'Earnings Inside DTE', inside:true, detail:date+' · '+event.status} : null;
}

export function eventGuard(row) {
  const result = node('span', undefined, 'event-guard');
  const risk = earningsRisk(row.expiration, row.calendar);
  if (risk?.inside) {
    const pill = badge(risk.text,'warning');
    pill.title = risk.detail;
    result.append(pill);
    result.append(' '+risk.detail);
  } else if (risk) result.append(node('small',risk.text));
  if (row.kind === 'CALL') {
    const guard = dividendGuardrail(row,row.exDividend,marketDay(Date.now()));
    if (guard) result.append(node('small',guard.label+' · '+guard.detail));
    else if (!row.exDividend?.date) result.append(node('small','Ex-dividend date unverified'));
  }
  return result;
}
