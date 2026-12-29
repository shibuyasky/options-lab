import {ticketHeader} from './components/strategyHeader.js';
import {eventGuard} from './eventGuard.js';
import {committed, decisionMetrics, impactAtLimit} from './portfolioImpact.js';
import {node, money} from './ui.js';
import {symbolName} from './tickerSuggest.js';
import {closeReviewUntil, calendarDays, QUOTE_MAX_AGE_MS} from './components/optionMath.js';
import {wheelScore, spreadPct} from './components/wheelScore.js';
import {feedTimes} from './components/wheelTerminal.js';
import {priceNegotiator, targetPrice} from './components/priceNegotiator.js';

const format = (n, digits = 3) => Number.isFinite(n) ? n.toFixed(digits) : '—';
const greeks = r => [[r.deltaSource === 'estimated_bs' ? 'Est. Δ (Black-Scholes)' : 'Delta',format(r.delta)], ['Theta',format(r.theta)],
  ['IV',Number.isFinite(r.iv) ? (100*r.iv).toFixed(1)+'%' : '—'], ['OI',r.openInterest ?? '—'],
  // Hourly on Tradier, so a live bid can stand beside a delta that is up to an hour old.
  ...(r.greeksAt && r.deltaSource !== 'estimated_bs' ? [['Greeks updated',new Date(r.greeksAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'America/New_York'})+' ET']] : [])];

function metrics(items) {
  const list = node('dl', undefined, 'review-metrics');
  for (const [name, value] of items) {
    const pair = node('div');
    pair.append(node('dt', name), node('dd', value));
    list.append(pair);
  }
  return list;
}

const percent = value => Number.isFinite(value) ? format(value,2)+'%' : '—';

// strip: a ticket row already shows DTE, term / 30d yield and score in its columns, so the strip leaves them out.
export function decisionPanel(r,account,dte = r.dte,{strip = false, limit = r.bid, basis, closing} = {}) {
  const {term,monthly,spread,confidence,score} = decisionMetrics(r,dte);
  const impact = impactAtLimit(r,account,limit,closing);
  const panel = node('div',undefined,'decision-panel');
  const chip = (text,extra = '') => node('span',text,('chip '+extra).trim());
  const source = r.source === 'simulated' ? 'Modeled · ' : r.lastClose ? 'Last close · ' : '';
  if (!strip) panel.append(node('strong','At the bid · '+percent(term)+' over '+dte+' DTE · '+percent(monthly)+' / 30d'),chip('Strict gate '+score+'/100'));
  if (r.source === 'simulated') panel.append(chip('IV Rank unknown · Practice gate'));
  panel.append(chip('Capital committed '+(impact ? percent(impact.allocation) : '· unavailable')),
    chip('Spread '+(spread === null ? '—' : money(r.ask-r.bid)+' ('+percent(spread)+' of mid)')),
    chip(source+'Liquidity: '+confidence));
  const details = node('details');
  details.className = 'impact-stress';
  details.append(node('summary',strip ? 'Portfolio Impact' : 'Portfolio Impact & Stress'));
  if (impact) {
    const {concentration,assignment,down10,down20,warnings} = impact;
    const change = n => Number.isFinite(n) ? money(n)+(account.net > 0 ? ' ('+percent(100*n/account.net)+')' : '') : '—';
    const cost = r.kind === 'PUT' ? r.strike : basis ?? r.heldBasis ?? r.spot;
    const netPrice = limit - (closing?.price ?? 0);
    const termAtLimit = 100*netPrice/(r.kind === 'PUT' ? r.strike : r.spot);
    const days = closing ? calendarDays(r.expiration, Date.parse(closing.trade.expiration+'T16:00:00Z')) : dte;
    const stress = drop => {
      const spot = r.spot*(1-drop);
      const pnl = r.kind === 'PUT' ? Math.min(0,spot-r.strike) : Math.min(spot,r.strike)-cost;
      return money(Math.round((netPrice+pnl)*10000)*(r.contracts ?? 1)/100);
    };
    if (warnings.length) panel.append(chip(warnings.join(' · '),'impact-warning'));
    details.append(metrics([
      [closing ? 'Incremental return' : 'Holding-period return',percent(termAtLimit)],
      ['30-day pace',days > 0 ? percent(termAtLimit*30/days) : '—'],
      ['Annualized pace',days > 0 ? percent(termAtLimit*365/days) : '—'],
      ['Breakeven after net premium',money(cost-netPrice)],
      ['Available cash after trade',money(impact.remaining)],
      ...(account.shorts ? [['Est. buying power after trade',money(impact.buyingPower)]] : []),
      ['Position −10%',stress(.1)],['Position −20%',stress(.2)],
      [r.ticker+' after assignment',percent(concentration)],
      ['All put assignments',money(assignment)],['−10% '+r.ticker,change(down10)],['−20% '+r.ticker,change(down20)]]),
      node('small','Shares at spot after all '+r.ticker+' puts assign'+(r.kind === 'CALL' ? ' and this call delivers shares' : '')+
        ', divided by current equity. All puts use gross strike cost. Stress uses intrinsic value at expiry for this ticker only, including shares and open options.'),
      node('small','Position P&L includes net premium and any covering shares at '+money(cost)+'. Warnings above 25% concentration or below 10% free cash. Buying power assumes cash security, before broker margin adjustments.'));
  } else details.append(node('small','A complete synced USD snapshot or Paper account is required to estimate portfolio impact.'));
  details.append(node('small','Volume '+(r.volume ?? '—')+' · OI '+(r.openInterest ?? '—')+
    (r.source === 'simulated' ? ' · Modeled inputs cannot verify market liquidity.' : ' · Liquidity estimates do not guarantee a fill.')));
  panel.append(details);
  return panel;
}

export function cardDetails(r) {
  const details = node('details', undefined, 'review-details');
  const {parts} = wheelScore({absDelta:Math.abs(r.delta), return30dPct:r.monthly,
    spreadPct:spreadPct(r.bid,r.ask), volume:r.volume, openInterest:r.openInterest});
  details.append(node('summary','Greeks & strict gate · '+r.score+'/100'),
    metrics([...greeks(r), ['Gamma',format(r.gamma,4)], ['Vega',format(r.vega)], ['Rho',format(r.rho)],
      ['Volume',r.volume ?? '—'], ['Delta / 35',format(parts.delta,1)],
      ['Efficiency / 45',format(parts.efficiency,1)], ['Liquidity / 20',format(parts.liquidity,1)]]));
  return details;
}

export function reviewValues(r, account) {
  const put = r.kind === 'PUT';
  const contracts = r.contracts ?? 1;
  const cover = !put && account.coverLots?.(r.ticker,r.strike,contracts);
  const basis = cover ? cover.reduce((sum,{lot,count}) => sum + lot.basis*count,0)/(10000*contracts) : !put ? r.heldBasis : undefined;
  const credit = Math.round(r.bid * 100) * contracts;
  const reserve = put ? r.strike * 100 * contracts : 0;
  const allocation = account.net > 0 ? committed(r) / account.net * 100 : null;
  const payoff = price => credit + 100 * contracts * (put ? Math.min(0,price-r.strike) : Math.min(price,r.strike)-(basis ?? r.spot));
  return {credit, allocation, reserve, remaining:(account.power ?? account.freeCash ?? NaN) + credit - reserve, payoff, basis};
}

// A dismissed review retains the selection for other tabs, but cannot authorize a fill.
export function contractSelection() {
  let selectedContract = null, open = false;
  return {
    get selectedContract() { return selectedContract; },
    select(row) {
      open = true;
      selectedContract = Object.freeze({...row});
      return selectedContract;
    },
    close() { open = false; },
    clear() { open = false; selectedContract = null; },
    confirm(row, fill) {
      if (!open || row !== selectedContract || !fill(row)) return false;
      open = false;
      return true;
    },
  };
}

function payoffPlot(spot, payoff) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 300 72');
  svg.setAttribute('aria-hidden','true');
  const values = Array.from({length:61},(_,i) => payoff(spot*(70+i)/100));
  const high = Math.max(0,...values), low = Math.min(0,...values);
  const y = value => 6 + 60*(high-value)/(high-low || 1);
  function draw(tag, attributes) {
    const element = document.createElementNS(svg.namespaceURI,tag);
    for (const [name,value] of Object.entries(attributes)) element.setAttribute(name,value);
    svg.append(element);
    return element;
  }
  draw('path',{d:'M5 '+y(0)+'h290 M150 0v72',stroke:'var(--control)'});
  const x = i => 5+i*290/60;
  draw('polyline',{points:values.map((value,i)=>x(i)+','+y(value)).join(' '),stroke:'var(--mint)','stroke-width':2,fill:'none'});
  const point = draw('circle',{r:4,fill:'var(--ink)'});
  return {svg, move(i) {
    point.setAttribute('cx',x(i));
    point.setAttribute('cy',y(values[i]));
  }};
}

export function watchQuote(r, badge, confirm, message) {
  if (r.source !== 'live' && !r.lastClose && r.source !== 'simulated' && !r.freshUntil) return;
  const deadline = r.lastClose ? closeReviewUntil(r,Date.now()) : r.source === 'delayed' ? r.freshUntil : Math.min(r.freshUntil ?? Infinity,
    ...[r.quoteAt,r.asOf,r.retrievedAt].map(Date.parse).filter(Number.isFinite).map(t => t + QUOTE_MAX_AGE_MS));
  function expire() {
    badge.textContent = 'Stale quote';
    confirm.disabled = true;
    message.textContent = 'Quote, eligibility or coverage changed. Rescan before trading.';
  }
  const delay = deadline - Date.now();
  if (!(delay > 0 && Number.isFinite(delay))) return expire();
  if (!r.lastClose && r.source === 'live') badge.textContent = 'Live quote';
  return setTimeout(expire,delay);
}

import {sizeContracts} from './paperSizer.js';

export function createReview({selectTicker, inspect, openChart, eligible, fill}) {
  const dialog = node('dialog', undefined, 'contract-review');
  document.body.append(dialog);
  const selection = contractSelection();
  let expiry, shownBasis;
  function dismiss() {
    clearTimeout(expiry);
    selection.close();
    dialog.close();
  }
  dialog.oncancel = dismiss;
  function clear() {
    selection.clear();
    document.getElementById('selected-contract').hidden = true;
    dismiss();
  }
  function open(row, account, origin) {
    clearTimeout(expiry);
    selectTicker(row.ticker);
    const r = selection.select(row);
    const put = r.kind === 'PUT', dte = calendarDays(r.expiration, Date.now());
    const contracts = r.contracts ?? 1, shares = contracts*100+' shares';
    // Paper starts at the bid, which fills at once. Live starts at the suggested target, because nothing is ordered here.
    let limit = r.limit ?? (account.trades ? r.bid : targetPrice(r));
    const {basis} = reviewValues(r,account);
    shownBasis = basis;
    const negotiator = priceNegotiator({...r,dte,contracts,avgCostBasis:basis ?? r.heldBasis},{price:limit,onPrice(price){limit=price;draw();}});
    limit = negotiator.price ?? r.bid;
    const ticket = ticketHeader({...r,dte,contracts},account,dismiss);
    const {title,header,obligation} = ticket;
    title.id = 'review-title';
    dialog.setAttribute('aria-label',ticket.label);
    const source = r.source === 'simulated' ? 'Practice model' : r.lastClose ? 'Last close' : r.source === 'delayed' ? 'Delayed · '+r.provider : 'Quote unavailable';
    const meta = node('div',undefined,'ticket-meta');
    const badge = node('span',source,'review-source');
    const company = symbolName(r.ticker);
    meta.append(badge, node('small',(company ? r.ticker+' · '+company+' · ' : '')+r.expiration+' · '+r.provider), eventGuard(r));
    if (r.reviewOnly) meta.append(node('strong', (r.repair ? 'Repair call · ' : '') +
      (r.watch ? 'Watchlist · needs 100 sh' : r.needsCoverage ? 'Requires 100 free shares' : contracts + (contracts === 1 ? ' contract' : ' contracts')) + ' · Review only'));
    const terms = node('div'), preview = node('section',undefined,'review-payoff');
    const slider = node('input');
    slider.type = 'range';
    slider.min = -30;
    slider.max = 30;
    slider.value = 0;
    slider.setAttribute('aria-label','Underlying change at expiration, percent');
    const output = node('output');
    const owned = account.holdings.find(h=>h.ticker === r.ticker)?.shares ?? 0;
    // Every dollar figure follows the chosen limit. Eligibility and the panel below keep the bid.
    let decision;
    function draw() {
    ticket.update(limit);
    const next = decisionPanel(r,account,dte,{limit,basis});
    next.querySelector('details').open = decision?.querySelector('details').open ?? false;
    decision?.replaceWith(next);
    decision = next;
    const {credit, reserve, remaining, payoff} = reviewValues({...r,bid:limit},account);
    const plot = payoffPlot(r.spot,payoff);
    slider.oninput = () => {
      plot.move(Number(slider.value)+30);
      const price = r.spot * (1 + Number(slider.value)/100);
      output.textContent = slider.value+'% · '+money(price)+' → '+money(payoff(price));
      slider.setAttribute('aria-valuetext',output.textContent);
    };
    slider.oninput();
    // The price panel above already shows these three; without it (no usable quote) they appear here.
    terms.replaceChildren(metrics([...(negotiator.ok ? [] : [['Bid / Ask',money(r.bid)+' / '+money(r.ask)],['Credit at '+money(limit),money(credit)],
      ['Collateral',put ? money(reserve) : shares]]),['Volume',r.volume ?? '—'],
      [put ? 'Basis if assigned' : 'Sale price incl. credit',money(r.strike+(put ? -1 : 1)*limit)],
      ...greeks(r)]));
    preview.replaceChildren(node('strong','Expiration P/L'+(put ? '' : basis ? ' · including shares' : ' · shares at spot')),output,plot.svg,slider,
      metrics([['If underlying falls 10%',money(payoff(r.spot*.9))],['If assigned',(put ? 'Buy ' : 'Sell ')+shares],
        ['Total shares after assignment',r.watch || r.needsCoverage ? 'Requires shares' : owned+(put ? 1 : -1)*contracts*100],
        ['Remaining available cash',Number.isFinite(remaining) ? money(remaining) : 'Paper only'],['Spot',money(r.spot)]]));
    if (put) preview.append(node('small','Post-assignment: '+shares+' · eligible for '+contracts+' covered call'+(contracts === 1 ? '' : 's')+' at ≥ '+money(r.strike-limit)));
    }
    draw();
    const message = node('p');
    message.setAttribute('role','status');
    const full = node('button','Full chain'), confirm = node('button','Confirm paper trade','button-primary');
    full.onclick = () => {
      if (selection.selectedContract !== r) return;
      dismiss();
      inspect(r,basis);
    };
    if (!eligible(r)) {
      confirm.disabled = true;
      message.textContent = r.reviewOnly ? 'Review only. No order can be placed.' : 'Paper fill unavailable. Check Paper mode, quote age, coverage and Wheel limits.';
    }
    expiry = watchQuote(r,badge,confirm,message);
    confirm.onclick = () => {
      if (!dialog.open) return;
      if (!selection.confirm(r, row => fill(row,origin,limit))) {
        confirm.disabled = true;
        message.textContent = 'Quote, eligibility or coverage changed. Rescan before trading.';
        return;
      }
      dismiss();
    };
    const actions = node('div',undefined,'desk-actions');
    actions.append(full);
    if (openChart) {
      const chart = node('button','Open Chart');
      chart.onclick = () => { dismiss(); openChart(r.ticker,{...r,limit},basis); };
      actions.append(chart);
    }
    const footer = node('footer',undefined,'ticket-footer');
    if (!account.trades) confirm.textContent = 'Review Only (Live)';
    footer.append(confirm);
    if (negotiator.copy) footer.append(negotiator.copy);
    const times = node('small','Stock / option · '+feedTimes(r.asOf,r.quoteAt));
    times.title = 'Stock '+(r.asOf ?? '—')+' · Option '+(r.quoteAt ?? '—');
    if (account.trades) negotiator.root.append(node('small','Paper fills at the limit you choose. The bid is the only price someone is offering now; a real order at a higher limit may wait or never fill.'));
    dialog.replaceChildren(header,obligation,meta,negotiator.root,actions,terms,decision,preview,times,message,footer);
    if (account.trades) {
      const {count,reason}=sizeContracts(r,account);
      const controls=node('div',undefined,'desk-actions');
      const step=(label,n)=>{
        const button=node('button',label);
        button.disabled=n<1 || (n>contracts && !eligible({...r,contracts:n}));
        button.onclick=()=>open({...r,contracts:n,limit},account,origin);
        return button;
      };
      controls.append(step('−',contracts-1),node('strong',contracts+' contracts'),step('+',contracts+1),
        step('Suggested '+count,count),node('small',reason));
      meta.after(controls);
    }
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  return {open,clear,get selectedContract(){return selection.selectedContract;},get basis(){return shownBasis;}};
}
