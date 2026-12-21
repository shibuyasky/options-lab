import {classifyStrategy} from '../lib/strategyLabel.js';
import {cspCash} from '../csp.js';
import {dateLabel, money, node, timeLabel} from '../ui.js';

// A research category is not evidence that the account covers the trade.
export function strategyChip(kind) {
  const call = kind === 'CALL';
  const chip = node('span', call ? 'CC' : 'CSP', 'strategy-chip');
  chip.title = (call ? 'Covered call' : 'Cash-secured put') + ' candidate · verify coverage in review';
  return chip;
}

export function strategyLine(trade, account, side = 'sell_to_open', net) {
  const lot = account?.holdings?.find(h => h.ticker === trade.ticker);
  const mode = account?.trades ? 'paper' : account ? 'live' : 'preview';
  // Do not pool fractional lots split across brokerage accounts.
  const shares = lot?.unlockedShares ?? (lot ? lot.shares - (lot.lockedShares ?? 0) : mode === 'preview' ? null : 0);
  const contracts = trade.contracts ?? 1;
  // One contract cannot be secured with cash from two different brokerages.
  const balances = (account?.accounts ?? []).map(cspCash).filter(Number.isFinite);
  const cash = account?.power ?? account?.freeCash;
  const availableCash = balances.length && Number.isFinite(cash) ? Math.min(cash, Math.max(...balances)) : cash;
  const result = classifyStrategy({
    mode, side, net, contracts, strike:trade.strike, optionType:trade.kind === 'CALL' ? 'call' : 'put',
    availableCash,
    heldUnlockedShares:lot?.capacity < contracts ? Math.min(shares, lot.capacity * 100 + shares % 100) : shares
  });
  const line = node('div', undefined, 'strategy-line');
  line.dataset.tone = result.tone;
  line.append(node('strong', result.action + ' · ' + result.strategy + (result.tone === 'negative' ? ' ⚠' : '')),
    node('span', result.badge));
  if (mode === 'live' && side === 'sell_to_open') {
    const stamp = account.syncedAt;
    const current = stamp && stamp <= Date.now() && Date.now() - stamp <= 600000;
    line.append(node('small', 'Broker snapshot · ' + (stamp ? timeLabel(stamp) : 'time unknown') +
      (current ? '' : ' · Verify with a fresh sync')));
  }
  return line;
}

export function ticketHeader(trade, account, dismiss, {snapshot = false} = {}) {
  const {ticker, strike, expiration, dte, contracts = 1} = trade;
  const call = trade.kind === 'CALL', qty = 100 * contracts;
  const header = node('header', undefined, 'ticket-heading');
  const line = strategyLine(trade, account);
  const mode = !account ? 'Preview' : account.trades ? 'Paper' : 'Live Review';
  const close = node('button', '×', 'review-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close review');
  close.onclick = dismiss;
  const date = dateLabel(expiration);
  const title = node('h2', ticker + ' ' + money(strike) + (call ? ' Call' : ' Put') + ' · ' + date +
    (Number.isFinite(dte) ? ' (' + dte + ' DTE' + (snapshot ? ' at snapshot' : '') + ')' : ''));
  const obligation = node('p', undefined, 'ticket-duty');
  header.append(close, line, node('span', mode, 'ticket-mode'), title);
  function update(limit) {
    const credit = Number.isFinite(limit) ? 'At this limit, collect ' + money(limit * qty) + ' upfront' : 'Credit unavailable';
    const covered = line.dataset.tone === 'positive';
    if (call) {
      obligation.textContent = credit + (covered ? ' against ' + qty + ' held shares. Upside capped at ' + money(strike) + ' if called away.'
        : '. You must deliver ' + qty + ' shares at ' + money(strike) + ' if assigned. Uncovered losses can be unlimited.');
    } else {
      obligation.textContent = credit + '. ' + (covered ? 'Reserve ' : 'Full coverage requires ') + money(strike * qty) +
        ' cash. If assigned, buy ' + qty + ' ' + ticker + ' shares at ' + money(strike) +
        (Number.isFinite(limit) ? ' (' + money(strike - limit) + ' effective cost).' : '.');
    }
  }
  update(trade.limit ?? trade.bid);
  return {header, title, obligation, update, label:line.firstChild.textContent+' · '+title.textContent+' · '+mode};
}
