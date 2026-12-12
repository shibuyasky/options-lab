import {badge, dateLabel, node} from '../ui.js';
import {sourceLabel} from './chainData.js';
import {usd} from './optionChainTable.js';
import {expiryDays} from './optionMath.js';

// Send only a parseable quote time, normalized so the API accepts it. Anything else is sent as unknown.
const isoTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : '';

export function ticketValues(draft) {
  const [leg] = draft.legs;
  const centPrice = value => value > 0 && value <= 1_000_000 && Number(value.toFixed(2)) === value;
  if (draft.legs.length !== 1 || leg.side !== 'sell' || !centPrice(leg.strike) || !centPrice(leg.limit) ||
      expiryDays(leg.expiration, Date.now()) <= 0) return null;
  const call = leg.kind === 'CALL';
  if (draft.stock.shares !== (call ? leg.qty * 100 : 0)) return null;
  const usableQuote = leg.source !== 'simulated' && (leg.bid === 0 || centPrice(leg.bid)) && centPrice(leg.ask) && leg.bid <= leg.ask;
  return {ticker: draft.symbol, strategy: call ? 'covered-call' : 'cash-secured-put', expiration: leg.expiration,
    contracts: leg.qty, strike: leg.strike, limitPrice: leg.limit, bid: usableQuote ? leg.bid : '', ask: usableQuote ? leg.ask : '',
    quoteAt: usableQuote ? isoTime(leg.quoteAt) : '', earningsDate: ''};
}

export function setupStagedGuardrail(section, {onClose}) {
  const heading = section.querySelector('h2');
  const close = section.querySelector('button');
  const body = section.querySelector('.lab-ticket-body');
  const help = section.querySelector('.lab-ticket-help');
  close.addEventListener('click', onClose);

  function show(draft, ready, signedIn) {
    heading.textContent = draft.symbol + ' · ' + draft.strategy;
    help.textContent = ready ? 'Confirm the account and create a draft below to run account-level checks.' :
      signedIn ? 'This structure is available for review here. Saved paper proposals support covered calls and cash-secured puts.' :
        'Preview review. Sign in and select a synced account to create a supported paper proposal.';
    const table = node('table', undefined, 'lab-staged-table');
    table.append(node('caption', 'Staged option legs', 'sr-only'));
    const columns = table.createTHead().insertRow();
    for (const title of ['Side', 'Qty', 'Expiration', 'Strike', 'Type', 'Limit / sh', 'Quote source']) {
      const cell = node('th', title);
      cell.scope = 'col';
      columns.append(cell);
    }
    const rows = table.createTBody();
    for (const leg of draft.legs) {
      const row = rows.insertRow();
      for (const value of [leg.side === 'buy' ? 'Buy' : 'Sell', leg.qty, dateLabel(leg.expiration), usd(leg.strike),
        leg.kind === 'CALL' ? 'Call' : 'Put', usd(leg.limit), sourceLabel(leg.source)]) row.insertCell().textContent = value;
    }
    const scroll = node('div', undefined, 'lab-staged-scroll');
    scroll.tabIndex = 0;
    scroll.setAttribute('role', 'region');
    scroll.setAttribute('aria-label', 'Staged option legs');
    scroll.append(table);
    const checks = node('ul', undefined, 'lab-stage-checks');
    const {maxLoss, collateral, netCredit, mixed} = draft.analytics;
    const amounts = [netCredit >= 0 ? 'Net credit ' + usd(netCredit) : 'Net debit ' + usd(-netCredit),
      'Max loss ' + (maxLoss === Infinity ? 'unlimited' : Number.isFinite(maxLoss) ? usd(maxLoss) : 'unavailable'),
      'Estimated collateral ' + (collateral === Infinity ? 'unlimited' : Number.isFinite(collateral) ? usd(collateral) : 'unavailable')];
    const days = Math.min(...draft.legs.map(leg => expiryDays(leg.expiration, Date.now())));
    if (days <= 0) checks.append(node('li', 'At least one leg has expired.'));
    else if (days <= 7) checks.append(node('li', 'At least one leg expires within seven days.'));
    if (maxLoss === Infinity) checks.append(node('li', 'The modeled position has unlimited loss potential.'));
    if (mixed) checks.append(node('li', 'Later-dated legs are marked to theoretical value at the first expiry.'));
    if (draft.legs.some(leg => leg.source === 'simulated')) checks.append(node('li', 'This strategy includes simulated quotes.'));
    if (!ready) checks.append(node('li', 'Account coverage and buying power are unverified.'));
    const stock = draft.stock.shares ? node('p', draft.stock.shares + ' shares at ' + usd(draft.stock.basis) + ' cost basis', 'builder-note') : null;
    const simulated = draft.legs.some(leg => leg.source === 'simulated');
    const mode = node('div', undefined, 'builder-actions');
    mode.append(badge('PAPER / SIMULATED', 'warning'));
    if (!simulated && draft.legs.every(leg => leg.source === 'live')) mode.append(badge('LIVE QUOTES', 'positive'));
    body.replaceChildren(mode, scroll, ...(stock ? [stock] : []), node('p', amounts.join(' · '), 'lab-staged-totals'), checks);
    section.hidden = false;
    heading.focus();
  }

  return {show, clear() { section.hidden = true; body.replaceChildren(); }};
}
