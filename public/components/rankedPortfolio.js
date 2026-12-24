// One Ranked Paper account as nodes: figures, open positions and trade journal. Shared by Top 10 Traders and Users (Owner).
import {badge, dateLabel, metricGrid, money, node, timeLabel} from '../ui.js';

const STRATEGIES = {csp: 'Cash-secured put', cc: 'Covered call', shares: 'Shares', bull_put_spread: 'Bull put spread', bear_call_spread: 'Bear call spread', bull_call_spread: 'Bull call spread',
  bear_put_spread: 'Bear put spread', iron_condor: 'Iron condor', pmcc_diagonal: 'PMCC diagonal', long_call: 'Long call', long_put: 'Long put'};
const EVENTS = {open: 'Opened', adjust: 'Adjusted', close: 'Closed', settle: 'Settled'};
const ACTIONS = {BTO: 'Buy to open', STO: 'Sell to open', STC: 'Sell to close', BTC: 'Buy to close', SETTLE: 'Settled', EXPIRE: 'Expired', ASSIGN: 'Assigned', CALLED: 'Called away'};
const lots = n => n + (n === 1 ? ' contract' : ' contracts');
const toned = value => value == null ? '—' : [(value > 0 ? '+' : '') + money(value), value > 0 ? 'positive' : value < 0 ? 'negative' : ''];
const netLabel = net => net > 0 ? 'Net credit' : net < 0 ? 'Net debit' : 'Net';
const strategyName = type => STRATEGIES[type] ?? 'Option strategy';
export const contractName = p => p.ticker + ' ' + money(p.strike) + ' ' + p.kind.toLowerCase() + ' · ' + dateLabel(p.expiration);

/** Label and value pairs. A value may be [text, tone]. */
export function facts(pairs, css) {
  const list = node('dl', undefined, css);
  for (const [label, value] of pairs) {
    const pair = node('div'), [text, tone] = [value].flat(), shown = node('dd', text);
    if (tone) shown.dataset.tone = tone;
    pair.append(node('dt', label), shown);
    list.append(pair);
  }
  return list;
}
/** The source is in the title: the badge says only that the quote was not live. */
export function quoteTag(source, delayed) {
  const tag = badge(delayed ? 'Delayed' : source ?? 'No quote yet', delayed ? 'warning' : '');
  if (delayed) tag.title = source ?? '';
  return tag;
}
/** How old the ranked net liquidity is. An older server does not say, so it reads as an estimate. */
export function valueNote({status, netLiqAsOf: asOf, netLiqEstimated: estimated}) {
  if (status === 'not_opened' || (estimated === false && !asOf)) return '';
  return asOf ? (estimated === false ? 'As of ' : 'Estimated · as of ') + dateLabel(asOf) + ' close' : asOf === null ? 'Based on fill prices' : 'Estimated';
}
/** Title and detail of one ledger line. An expiration or assignment has no price and no fee. */
export function fillText(f) {
  const shares = f.contracts * 100 + ' shares at ' + money(f.strike), done = {EXPIRE: ['Expired', f.contracts + ' × ended worthless'], ASSIGN: ['Assigned', 'Bought ' + shares], CALLED: ['Called away', 'Sold ' + shares]}[f.type];
  return [(done?.[0] ?? f.type) + ' ' + contractName(f), (done?.[1] ?? f.contracts + ' × ' + money(f.price) + ' · fee ' + money(f.fee)) + ' · ' + timeLabel(f.at)];
}
/** Title and detail of a dividend, a split or a strike lowered by a special dividend. */
export const actionText = e => e.settledAt != null ? [e.ticker + ' settled in cash', (e.type === 'SPLIT' ? 'Split or spin-off' : 'Special dividend') + ' on ' + dateLabel(e.date) + ' · shares and options closed at the ' + money(e.settledAt) + ' close before it'] :
  e.type === 'SPLIT' ? [e.ticker + ' split ' + e.ratio + ' for 1', dateLabel(e.date)] :
  e.type === 'ADJUST' ? [e.ticker + ' strikes lowered by ' + money(e.strikeCut), 'Special dividend · ' + dateLabel(e.date)] :
  [e.ticker + ' dividend', e.shares + ' shares · +' + money(e.cash) + ' · ' + dateLabel(e.date)];

const legText = (action, leg) => action + ' ' + leg.contracts + ' × ' + money(leg.strike) + ' ' + leg.kind.toLowerCase() + ' · ' + dateLabel(leg.expiration);
function legList(legs, action, price) {
  const list = node('ul', undefined, 'leg-list');
  for (const leg of legs) {
    const row = node('li');
    row.append(node('span', legText(action(leg), leg)), node('span', price(leg)));
    list.append(row);
  }
  return list;
}
function strategyItem(s) {
  const item = node('li');
  item.append(node('strong', strategyName(s.type) + ' · ' + s.ticker), node('span', lots(s.contracts) + ' · opened ' + timeLabel(s.openedAt)),
    legList(s.legs, leg => leg.side === 'SHORT' ? 'Short' : 'Long', leg => 'Entry ' + money(leg.entryPrice) + ' · Mark ' + money(leg.mark)),
    facts([[netLabel(s.net), money(Math.abs(s.net))], ['Max risk', money(s.maxRisk)], ['Current value', money(s.mark)], ['Unrealized P&L', toned(s.unrealized)], ['Fees', money(s.fees)]], 'ranked-facts'));
  return item;
}
function journalItem(e) {
  const item = node('li');
  // A share entry may be a dividend or a split, so its quantity is left to the reason.
  item.append(node('strong', (EVENTS[e.event] ?? 'Recorded') + ' · ' + strategyName(e.strategy) + ' · ' + e.ticker),
    node('span', [...(e.strategy === 'shares' ? [] : [lots(e.contracts)]), timeLabel(e.at), 'Quotes: ' + (e.quoteSource ?? '—')].join(' · ')));
  if (e.legs.length) item.append(legList(e.legs, leg => ACTIONS[leg.action] ?? leg.action, leg => ['EXPIRE', 'ASSIGN', 'CALLED'].includes(leg.action) ? 'At expiration' : 'Price ' + money(leg.price)));
  item.append(facts([[netLabel(e.net), money(Math.abs(e.net))], ['Fees', money(e.fees)], ['Realized P&L', toned(e.realized)]], 'ranked-facts'));
  if (e.reason) item.append(node('span', 'Reason: ' + e.reason));
  return item;
}
function history(title, items) {
  const past = node('details'), list = node('ul', undefined, 'ranked-list');
  list.append(...items);
  past.append(node('summary', title + ' (' + items.length + ')'), list);
  return past;
}
const lineItem = ([title, detail]) => {
  const item = node('li');
  item.append(node('strong', title), node('span', detail));
  return item;
};

export function accountFigures(account) {
  const parts = [metricGrid([['Net liquidity', money(account.netLiq)], ['Buying power', money(account.buyingPower)], ['Cash', money(account.cash)],
    [account.bot || account.strategies?.length ? 'Held as collateral' : 'Held for puts', money(account.reserved)]])];
  const note = valueNote(account);
  if (note) parts.push(node('small', 'Net liquidity: ' + note));
  if (account.paused) parts.push(node('p', 'This account is paused. ' + account.paused, 'impact-warning'));
  return parts;
}
/** Positions, then what happened before. controls(position) adds the order controls of a person's own account. */
export function accountBook(account, controls = () => []) {
  const list = node('ul', undefined, 'ranked-list'), {strategies = [], journal = [], corporateActions = []} = account; // Missing on an older server.
  list.append(...strategies.map(strategyItem));
  for (const p of account.positions) {
    const item = lineItem([contractName(p), lots(p.contracts) + ' sold at ' + money(p.entryPrice)]);
    const net = p.entryPrice * 100 * p.contracts;
    if (account.bot) item.append(facts([['Net credit', money(net)], ['Max risk', p.kind === 'PUT' ? money(p.strike * 100 * p.contracts - net) : 'Covered by shares'], ['Mark', money(p.mark)], ['Unrealized P&L', toned(p.unrealized)]], 'ranked-facts'));
    item.append(...controls(p));
    list.append(item);
  }
  for (const s of account.shares) {
    const item = lineItem([s.ticker + ' shares', s.shares + ' held · ' + s.available + ' free for calls · cost ' + money(s.costBasis)]);
    if (account.bot) item.append(facts([['Mark', money(s.mark)], ['Unrealized P&L', toned(s.unrealized)]], 'ranked-facts'));
    list.append(item);
  }
  const parts = [node('h3', 'Open positions'), list.childElementCount ? list : node('p', account.status !== 'not_opened' ? 'No open position.' :
    account.bot ? 'Not opened yet.' : 'Not opened yet. Your first accepted order opens it with ' + money(account.startingCash) + '.')];
  if (account.bot || strategies.length) {
    const past = history('Trade journal', journal.map(journalItem));
    past.className = 'trade-journal';
    past.open = true;
    parts.push(journal.length ? past : node('p', 'No trade recorded yet.'));
  } else if (account.recent.length) parts.push(history('Recent fills', account.recent.map(f => lineItem(fillText(f)))));
  if (corporateActions.length) parts.push(history('Dividends and splits', corporateActions.map(e => lineItem(actionText(e)))));
  return parts;
}
