import {ticketHeader} from './components/strategyHeader.js';
import {decisionPanel} from './contractReview.js';
import {eventGuard} from './eventGuard.js';
// Contract Details drawer for the Options Scanner: four plain-English cards. It never places or fills anything.
import {quoteBadge} from './csp.js';
import {wholeMoney} from './scannerPortfolio.js';
import {dateLabel, money, node, number} from './ui.js';
import {accountFit} from './components/scoreBreakdown.js';
import {pricedAt, priceNegotiator, targetPrice} from './components/priceNegotiator.js';

const pct = n => Number.isFinite(n) ? n.toFixed(2) + '%' : '—';
export const contractTitle = r => r.ticker + ' ' + wholeMoney(r.strike) + (r.kind === 'CALL' ? ' Call' : ' Put');
export const breakeven = r => r.bid == null ? null : (r.kind === 'CALL' ? r.spot : r.strike) - (r.limit ?? r.bid);

/** Keep the bid verdict visible when the chosen limit crosses a boundary of the user's band. */
export function yieldComparison(r) {
  if (!Number.isFinite(r.monthly) || !Number.isFinite(r.bidMonthly) || r.limit === r.bid) return null;
  const band = value => value < r.targetLow ? -1 : value > r.targetHigh ? 1 : 0;
  if (band(r.monthly) === band(r.bidMonthly)) return null;
  return pct(r.monthly) + (r.limit === targetPrice(r) ? ' at target' : ' at limit') + ' · ' + pct(r.bidMonthly) + ' at the bid';
}

export function maxLabel(label, row, account) {
  const fit = accountFit(account, row);
  if (!fit || account.partial || !(row.collateral > 0) || !Number.isFinite(fit.tickerExposure)) return label;
  const guide = Math.max(0, Math.floor((.20 * fit.equity - fit.tickerExposure) / row.collateral));
  return label + ' · 20% guide: ' + guide;
}

/** One pill per contract. A row that cannot be picked never shows a target verdict. */
export function statusPill(r) {
  if (r.reasons.length) return ['Filtered Out', ''];
  if (r.pick && r.gap === 0) return ['Top Pick', 'positive'];
  return [r.status === 'In target' ? 'In Target' : r.status === 'Above target' ? 'Above Target' : 'Below Target', ''];
}

export const WIDE_SPREAD = 15;
export const liquidity = spread => !Number.isFinite(spread) ? ['Unknown', 'warning'] :
  spread <= 5 ? ['Good', 'positive'] : spread <= WIDE_SPREAD ? ['Fair', ''] : ['Wide', 'warning'];

const filterNames = {maxDelta: 'delta', spread: 'spread', oi: 'open interest', volume: 'volume', minDays: 'days to expiration'};
/** Short plain-English verdict, plus warnings for real risks only. */
export function takeaway(r, basis = null) {
  const call = r.kind === 'CALL', gap = r.strike - r.spot, warnings = [];
  const target = r.monthly === null ? 'Return cannot be compared with your target.' : r.status === 'In target' ? 'Within your target yield.' : r.status.replace(' target', ' your target') + ' yield.';
  const strike = !(r.spot > 0) ? 'Current price unknown.' : 'Strike is ' + (gap === 0 ? 'at the' : money(Math.abs(gap)) + (gap > 0 ? ' above' : ' below')) + ' current price (' + money(r.spot) + ').';
  if (call && basis > 0 && r.strike < basis) warnings.push('Strike is below your average cost (' + money(basis) + '). You could sell your shares at a loss.');
  if (r.intrinsic > 0) warnings.push('Already in the money, so assignment is likely.');
  if (!(r.bid > 0) || r.spread === null || r.spread < 0) warnings.push('No usable bid and ask right now.');
  else if (r.spread > WIDE_SPREAD) warnings.push('Wide spread (' + r.spread.toFixed(1) + '%). You may not get the price shown.');
  if (r.dte === 0) warnings.push('Expires today.');
  if (r.multiplier !== 100) warnings.push('This may not be a standard 100-share contract.');
  if (r.reasons.some(reason => /older than|timestamp|Modeled quote/.test(reason))) warnings.push('Quote is out of date. Scan again before relying on it.');
  if (!Number.isFinite(r.delta)) warnings.push('No delta available, so the chance of assignment is unknown.');
  if (r.failed.length) warnings.push('Outside your filters: ' + r.failed.map(key => filterNames[key]).join(', ') + '.');
  return {text: target + ' ' + strike, warnings};
}

/** actions(row) returns the footer buttons; context(row) returns {position, snapshot, history}. */
export function createContractDetails({actions, context}) {
  let current = null, picked = false;
  const dialog = node('dialog', undefined, 'contract-review scan-review');
  dialog.setAttribute('aria-label', 'Contract details');
  document.body.append(dialog);
  // Emptied on close so a hidden drawer never duplicates ids or buttons of the Paper review.
  // The close event arrives late: by then another contract may already be open.
  dialog.onclose = () => { if (!dialog.open) dialog.replaceChildren(); };
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };

  function card(title, items, ...extra) {
    const section = node('section', undefined, 'scan-review-card'), list = node('dl', undefined, 'review-metrics');
    for (const [label, value] of items) {
      const pair = node('div');
      pair.append(node('dt', label), node('dd', value));
      list.append(pair);
    }
    section.append(node('h3', title), ...(items.length ? [list] : []), ...extra);
    return section;
  }
  /** The cards and buttons that depend on the chosen limit. */
  function priced(r) {
    const {position: p, snapshot, history, account} = context(r), call = r.kind === 'CALL';
    const profit = card('Your Profit Upfront', [
      ['Credit collected', p.credit === null ? '—' : wholeMoney(p.credit) + (p.count > 1 ? ' (' + p.count + ' × ' + wholeMoney(r.premium) + ')' : '')],
      ['Return', pct(r.actual) + ' this trade' + (r.monthly === null ? '' : ' · ' + (yieldComparison(r) ?? r.monthly.toFixed(1) + '% 30-day pace'))],
      [call ? 'Breakeven from today’s price' : 'Breakeven', money(breakeven(r))]]);

    const held = p.shares ? number(p.shares) + ' shares' + (p.basis > 0 ? ' · Avg ' + money(p.basis) : '') : '0 shares held';
    const holdings = card('Your Holdings & Total Upside', [['You own', held],
      [call ? 'Calls you can sell' : 'Puts your cash covers', p.contracts === null ? 'Unknown' : String(p.contracts)],
      ...(call ? [['Max total profit if called away', p.maxProfit === null ? '—' : wholeMoney(p.maxProfit)]] :
        [['Max total profit', p.credit === null ? '—' : wholeMoney(p.credit)], ['Cash needed per contract', wholeMoney(r.collateral)]])],
    ...(call && !p.owned ? [node('p', 'Assumes 100 shares at today’s price (' + wholeMoney(r.spot * 100) + ').')] : []),
    ...(history ? [node('p', 'Your past ' + r.ticker + ' puts: ' + history.closed + ' closed, ' + history.wins + ' gains, ' + history.losses + ' losses, ' + money(history.net) + ' net.')] : []),
    ...(snapshot ? [node('small', snapshot)] : []));
    if (account && r.bid>0 && r.ask>=r.bid) holdings.append(decisionPanel({...r,contracts:p.count},account,r.dte,{basis:p.basis,limit:r.limit ?? r.bid}));
    const footer = node('footer', undefined, 'ticket-footer');
    footer.append(...actions(r, () => dialog.close()));
    const chart = footer.querySelector('button:not(.button-primary)');
    if (chart) holdings.append(chart);
    return [profit, holdings, footer];
  }
  function render(r) {
    const {position:p,account} = context(r);
    const ticket = ticketHeader({...r,contracts:p.count},account,()=>dialog.close());
    dialog.setAttribute('aria-label',ticket.label);
    const [status, tone] = statusPill(r), pill = node('span', status, 'badge');
    pill.dataset.tone = tone;

    // The profit, upside and ticket follow the limit. The takeaway, filters and ranking keep the bid.
    const negotiator = priceNegotiator({...r,contracts:p.count, kind: r.kind ?? 'PUT', avgCostBasis: p.basis}, {price: r.limit ?? r.bid, onPrice(price) { picked = true; current = pricedAt(r, price); draw(); }});
    let shown = priced(current);
    function updateTicket() {
      ticket.update(negotiator.price);
      if (negotiator.copy) shown[2].append(negotiator.copy);
    }
    updateTicket();
    function draw() {
      const next = priced(current), details = next[1].querySelector('.impact-stress');
      if (details) details.open = shown[1].querySelector('.impact-stress')?.open ?? false;
      shown.forEach((element, i) => element.replaceWith(next[i]));
      shown = next;
      updateTicket();
    }
    const {text, warnings} = takeaway(r, p.basis);
    const simple = card('Simple Takeaway', [], node('p', text, 'scan-takeaway'), ...warnings.map(warning => node('p', warning, 'scan-warning')));

    const [grade, gradeTone] = liquidity(r.spread), badge = node('span', grade, 'badge'), quote = quoteBadge(r);
    badge.dataset.tone = gradeTone;
    const source = node('small', quote.feed + ' · ' + quote.time);
    source.title = quote.title;
    const market = card('Market & Liquidity Check', [], badge, node('p', 'Spread ' + (Number.isFinite(r.spread) ? r.spread.toFixed(1) + '%' : '—') + ' · OI ' + number(r.openInterest) + ' · Vol ' + number(r.volume)),
      node('p', 'Bid ' + money(r.bid) + ' · Ask ' + money(r.ask) + (r.iv > 0 ? ' · IV ' + (100 * r.iv).toFixed(0) + '%' : '')),
      eventGuard(r), source);

    const [profit, holdings, footer] = shown;
    dialog.replaceChildren(ticket.header, ticket.obligation, pill, negotiator.root, profit, holdings, simple, market, footer);
  }
  const same = (a, b) => a && ['ticker', 'kind', 'expiration', 'strike'].every(key => a[key] === b[key]);
  return {
    open(r) { current = r; picked = false; render(r); if (!dialog.open) dialog.showModal(); dialog.scrollTop = 0; },
    /** Redraws an open drawer after a re-rank, or closes it when its contract is gone. */
    refresh(r) { if (dialog.open) { if (!r) return dialog.close();
      // A re-rank keeps the price the user picked while it still sits inside the new quote.
      const kept = picked && same(current, r) && current.limit >= r.bid && current.limit <= r.ask ? pricedAt(r, current.limit) : r;
      current = kept; render(kept); } },
    close() { if (dialog.open) dialog.close(); },
    get isOpen() { return dialog.open; },
  };
}
