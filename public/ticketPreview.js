import {badge, dateLabel, metricGrid, money, node, number} from './ui.js';
import {calendarDays, contractSize, marketDay} from './components/optionMath.js';

export const checkLabels = {
  account_snapshot: 'Account snapshot',
  buying_power: 'Buying power',
  share_coverage: 'Share coverage',
  concentration: 'Concentration cap',
  spread: 'Bid–ask spread width',
  earnings: 'Earnings proximity',
  expiration: 'Expiration proximity',
  quote_freshness: 'Quote freshness',
};
const labels = checkLabels;
const states = {
  pass: ['Pass', 'positive'],
  warning: ['Warning', 'warning'],
  blocked: ['Blocked', 'negative'],
  pending: ['Pending review', ''],
};

export const coverageCode = strategy => strategy === 'covered-call' ? 'share_coverage' : 'buying_power';
export const collateralLabel = ticket => ticket.strategy === 'covered-call'
  ? number(ticket.contracts * contractSize) + ' shares'
  : money(Math.round(ticket.strike * contractSize) * ticket.contracts) + ' cash';
export const credit = ticket => Math.round(ticket.limitPrice * contractSize) * ticket.contracts;
export const hasQuote = ({bid, ask}) => Number.isFinite(bid) && Number.isFinite(ask) && bid >= 0 && ask > 0 && ask >= bid;

export function legSummary(ticket) {
  return ['Sell to open', Number.isFinite(ticket.contracts) ? ticket.contracts + '×' : '',
    ticket.ticker, Number.isFinite(ticket.strike) ? money(ticket.strike) : '',
    ticket.strategy === 'covered-call' ? 'Call' : 'Put',
    ticket.expiration ? dateLabel(ticket.expiration) : ''].filter(Boolean).join(' · ');
}

export function checklist(ticket, reviewed) {
  const coverage = coverageCode(ticket.strategy);
  const pending = code => ({code, status: 'pending',
    message: reviewed ? 'Sync the account and refresh the review to verify this check.' : 'Verified against the synced account when the draft is staged.'});
  const now = Date.now();
  const dte = calendarDays(ticket.expiration, now);
  const spread = hasQuote(ticket) ? 200 * (ticket.ask - ticket.bid) / (ticket.ask + ticket.bid) : null;
  const today = marketDay(now);
  const earningsKnown = ticket.earningsDate && ticket.earningsDate >= today && ticket.expiration;
  const estimates = {
    account_snapshot: pending('account_snapshot'),
    [coverage]: pending(coverage),
    concentration: pending('concentration'),
    spread: {status: spread === null || spread > 20 ? 'warning' : 'pass',
      message: spread === null ? 'Enter a valid bid and ask to estimate the spread.' : spread.toFixed(1) + '% of midpoint · 20% warning threshold.'},
    earnings: {status: earningsKnown && ticket.earningsDate > ticket.expiration ? 'pass' : 'warning',
      message: earningsKnown ? 'Supplied earnings date ' + dateLabel(ticket.earningsDate) + '.' : 'Upcoming earnings date unverified.'},
    expiration: {status: !Number.isFinite(dte) ? 'pending' : dte < 0 ? 'blocked' : dte <= 7 ? 'warning' : 'pass',
      message: Number.isFinite(dte) ? 'New York calendar DTE ' + dte + '.' : 'Select an expiration to check proximity.'},
  };
  const result = node('section', undefined, 'ticket-checklist');
  const list = node('ul', undefined, 'check-list');
  const checks = new Map(reviewed?.map(check => [check.code, check]));
  for (const code of new Set([...Object.keys(estimates), ...checks.keys()])) {
    const {status, message} = checks.get(code) ?? estimates[code];
    const item = node('li');
    const detail = node('div');
    detail.append(node('strong', labels[code] ?? 'Risk check'), node('p', message, 'builder-note'));
    item.append(badge(...states[status]), detail);
    list.append(item);
  }
  result.append(node('h3', 'Pre-Trade Safety Checklist'), list);
  return result;
}

export function preview(ticket) {
  const hasCollateral = Number.isFinite(ticket.contracts) &&
    (ticket.strategy === 'covered-call' || Number.isFinite(ticket.strike));
  return [
    node('h3', 'Order leg'),
    node('p', legSummary(ticket), 'ticket-leg'),
    metricGrid([['Estimated credit', money(credit(ticket))],
      ['Est. buying power impact', hasCollateral ? collateralLabel(ticket) : '—']]),
    checklist(ticket),
  ];
}
