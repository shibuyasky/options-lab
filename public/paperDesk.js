import {strategyChip} from './components/strategyHeader.js';
import {vertical} from './paperLedger.js';
import {setupPanels} from './paperPanels.js';
import {stress} from './paperSizer.js';
import {setupManagement, markSpread, markTrade, freshMark, paperExit} from './paperManagement.js';
import {exitBadge} from './lib/earlyExit.js';
import {createReview, cardDetails, decisionPanel} from './contractReview.js';
import {metricGrid,dataTable, feedback, journalSortSelect, money, node} from './ui.js';
import {loadChain} from './components/chainData.js';
import {closeReviewUntil, CLOCK_SKEW_MS, marketDay, calendarDays, QUOTE_MAX_AGE_MS} from './components/optionMath.js';
import {return30dPct, spreadPct, wheelScore, GOOD_SCORE} from './components/wheelScore.js';
import {rowScoreButton, scoreRows} from './components/scoreBreakdown.js';
import {scanWheelDates, wheelDecision, closingComparison, isLastClose} from './components/wheelSearch.js';
import {alignStrike,feedTimes} from './components/wheelTerminal.js';
import {decisionMetrics} from './portfolioImpact.js';
import {snapPrice} from './components/spreadNegotiator.js';
import {expiryCalendar, lifecycleSection, paperCycles, paperPositions, pricesAsOf, stressView} from './components/cockpit.js';

// Tickers the practice model prices; an empty paper account scans these for cash-secured puts.
export const PRACTICE_WATCHLIST = ['SPY', 'QQQ', 'NVDA', 'AAPL', 'AMD'];
const identity = r => [r.ticker,r.kind,r.expiration,r.strike].join('/');
const label = r => [r.ticker,r.kind,r.expiration,money(r.strike)].join(' · ');
const credit = r => Math.round(r.bid * 100) * (r.contracts ?? 1);
// Ticket rows show "NVDA · PUT · Dec 18 · $118"; the ISO expiration stays in the title.
const expiryDay = new Intl.DateTimeFormat('en-US',{month:'short',day:'numeric',timeZone:'UTC'});
export const ticketLabel = r => [r.ticker,r.kind,expiryDay.format(new Date(r.expiration+'T00:00:00Z')),money(r.strike)].join(' · ');
// Compact source pill plus one ET time (stock → option only when they differ). Exact ISO times stay machine-readable.
export function ticketSource(r, now = Date.now()) {
  const box = node('span',undefined,'ticket-source');
  const mode = r.source === 'simulated' ? 'Practice · Simulated Quote' : r.lastClose ? 'Market Closed · Last Close · '+r.provider : 'Live · '+r.provider;
  box.append(node('span',mode,'chip'),node('span',feedTimes(r.asOf,r.quoteAt,now),'ticket-time'));
  box.title = 'Stock '+(r.asOf ?? '—')+' · Option '+(r.quoteAt ?? '—')+(r.lastClose ? ' · Close '+r.closeAt : '');
  box.dataset.asOf = r.asOf ?? '';
  box.dataset.optionTime = r.quoteAt ?? '';
  return box;
}
function ticketDelta(r) {
  const box = node('span',r.delta.toFixed(3));
  if (r.deltaSource === 'modeled') box.append(node('span','modeled','chip chip-tag'));
  return box;
}
const modeName = r => r.source === 'simulated' ? 'Practice model · Simulated Quote · modeled Δ' :
  r.lastClose ? 'Market Closed · Last Close ' + r.closeAt + ' · ' + r.provider + ' · reported Δ' : r.provider + ' · reported Δ';

/** Eligibility is judged on the real bid first. A chosen limit must then be a tradable price inside the quote. */
export function negotiatedFill(trade, limit) {
  const price = limit ?? trade.bid;
  if (limit !== undefined && snapPrice(limit,trade.bid,trade.ask) !== limit) return null;
  return {...trade,bid:price,limit:price,quotedBid:trade.bid};
}

// This sandbox never changes a contract's provenance or the market screener's eligibility.
export function checkPaper(row, account, now = Date.now()) {
  const h = account.holdings.find(item => item.ticker === row.ticker);
  const qty = row.contracts ?? 1;
  if (!Number.isSafeInteger(qty) || qty < 1) return null;
  const market = account.market?.get(row.ticker);
  if (market && market.spot !== row.spot && Date.parse(market.retrievedAt) >= Date.parse(row.retrievedAt)) return null;
  const call = row.kind === 'CALL';
  const dte = calendarDays(row.expiration, now);
  const monthly = return30dPct(row.bid, call ? row.spot : row.strike, dte);
  const spread = spreadPct(row.bid, row.ask);
  const {score} = wheelScore({absDelta:Math.abs(row.delta), return30dPct:monthly, spreadPct:spread,
    openInterest:row.openInterest, volume:row.volume});
  const model = row.source === 'simulated' && row.provider === 'Preview model' && row.deltaSource === 'modeled';
  const reported = row.source === 'live' && row.deltaSource === 'reported' && row.freshUntil > now && !row.reasons?.length;
  // After hours a reported quote can fill at its last-close bid: scored on the close clock, never in the future.
  const lastClose = row.lastClose === true && row.source === 'historical close' && closeReviewUntil(row,now) > now && row.deltaSource === 'reported' && !row.reasons?.length;
  if ((row.lastClose && !lastClose) || (call && !h) || (!model && !reported && !lastClose) || !['PUT','CALL'].includes(row.kind) || row.multiplier !== 100 ||
      ![row.bid,row.ask,row.spot,row.strike,row.delta,row.volume,row.openInterest].every(Number.isFinite) ||
      ![row.asOf,row.retrievedAt,row.quoteAt].every(t => now + CLOCK_SKEW_MS >= Date.parse(t) && (lastClose || now - Date.parse(t) < QUOTE_MAX_AGE_MS)) ||
      !(row.bid > 0 && row.spot > 0 && row.strike > 0 && spread !== null && spread <= 20 && row.volume >= 1 && row.openInterest >= 10) ||
      !(Number.isInteger(dte) && dte >= 1 && dte <= 45 && (call || monthly >= 5) && monthly <= 10 && score >= GOOD_SCORE) ||
      Math.abs(row.delta) > .30 || (call ? row.delta < 0 : row.delta > 0) ||
      (call ? !(row.strike >= row.spot && (account.coverLots ? account.coverLots(row.ticker,row.strike,qty) :
        h.available >= qty && h.shares >= qty*100 && h.basis > 0 && row.strike >= h.basis)) :
        !(row.strike <= row.spot && account.power >= row.strike * 100 * qty)) ||
      account.trades.some(t => identity(t) === identity(row))) return null;
  return {...row, dte, monthly, score};
}

export async function candidates(h, account, reported, api, signal, selected, lookup) {
  // A leaderboard lookup supplies identity only. Never use the snapshot price or Greeks for a fill.
  const target = selected ?? lookup;
  let referenceSpot;
  const load = expiration => loadChain({api, signal, mode:reported ? 'live' : 'paper',
    symbol:h.ticker, referenceSpot, expiration});
  const first = await load(target?.expiration);
  signal.throwIfAborted();
  referenceSpot = first.spot;
  const closed = reported && isLastClose(first);
  if(reported&&!closed&&first.dataSource==='delayed')return {rows:[],delayed:first};
  if (!(reported ? first.dataSource === 'live' || closed : first.dataSource === 'simulated')) throw Error('Wrong source');
  const {chains:loaded, missing} = target ? {chains:[first], missing:[]} : await scanWheelDates(first, load, signal);
  signal.throwIfAborted();
  const chains = loaded.filter(c=>c.spot === first.spot);
  if (chains.length !== loaded.length) missing.push('inconsistent spot');
  account.markMarket(first);
  const now = Date.now();
  const rows = [];
  for (const t of account.trades) {
    if (signal.aborted || t.ticker !== h.ticker || (t.source !== 'simulated') !== reported) continue;
    const chain = chains.find(c => c.expiration === t.expiration && c.provider === t.provider);
    const mark = chain?.[t.kind === 'PUT' ? 'puts' : 'calls'].find(r => r.strike === t.strike && r.kind === t.kind);
    if (Number.isFinite(mark?.ask) && mark.ask >= 0 && mark.ask >= mark.bid &&
        [mark.quoteAt,chain.asOf,chain.retrievedAt].every(v => now + CLOCK_SKEW_MS >= Date.parse(v) && now - Date.parse(v) < QUOTE_MAX_AGE_MS)) {
      markTrade(t,mark,chain);
    }
  }
  for (const p of account.spreads ?? []) {
    const chain = !p.closed && p.ticker === h.ticker && (p.source !== 'simulated') === reported && chains.find(c => c.expiration === p.expiration);
    if (chain) markSpread(p,chain,now);
  }
  for (const kind of ['PUT','CALL']) {
    const key = kind === 'PUT' ? 'puts' : 'calls';
    const own = chains.map(c => ({...c,[key]:c[key].filter(r => r.kind === kind && r.expiration === c.expiration && r.deltaSource === 'reported')}));
    const pool = closed ? closingComparison(own,kind,h.basis).rows : reported ? wheelDecision(own,kind,now,h.basis).rows :
      chains.flatMap(c => c[key].map(r => ({...r, ticker:c.symbol, spot:c.spot, source:c.dataSource,
        provider:c.provider, asOf:c.asOf, retrievedAt:c.retrievedAt})));
    // checkPaper is the gate. The Wheel Score only orders what passes it.
    const best = scoreRows(pool,{account}).filter(r => !target || (identity({...target,ticker:h.ticker}) === identity(r) &&
        (!selected || (selected.bid === r.bid && selected.source === r.source))))
      .map(r => checkPaper(selected ? {...r,contracts:selected.qty ?? 1} : r, account, now)).filter(Boolean).sort((a,b) => b.v2.wheelScore-a.v2.wheelScore || b.score-a.score || b.dte-a.dte)[0];
    if (best) rows.push(best);
  }
  return {rows, partial:missing.length > 0};
}

export function ruleStatus(trade, ask, now = Date.now()) {
  const days = calendarDays(trade.expiration, now);
  return [trade.review && days <= 21 && (days < 0 ? 'Expired' : days+' DTE · inside 21-day review window'),
    trade.profit && Number.isFinite(ask) && ask >= 0 && ask <= trade.bid / 2 && 'Profit target reached'].filter(Boolean).join(' · ');
}

const PAPER_STRATEGY = {PUT:'Cash-secured put', CALL:'Covered call'};
// Older fills have no confirmation time and use their trade date. Display strings are never compared.
const openedAt = t => { const time = Date.parse(t.confirmedAt ?? t.opened); return Number.isFinite(time) ? time : null; };
export function journalStats(entries,realized) {
  const settled=entries.filter(t=>Number.isFinite(t.settlement?.pnl));
  return [['Total trades',entries.length],['Win rate',settled.length?(100*settled.filter(t=>t.settlement.pnl>0).length/settled.length).toFixed(1)+'%':'—'],
    ['Realized P&L',money(realized)],['Commissions / fees','Not simulated · about $0.65 per contract']];
}

/**
 * The Live journal's six sorts for paper fills (newest first in `entries`): the key with NULLS LAST, then creation order.
 * Open trades and assignments have no realized P&L, so they sort last by profit.
 */
export function sortPaperJournal(entries, sort = 'date_desc') {
  const pnl = t => Number.isFinite(t.settlement?.pnl) ? t.settlement.pnl : null;
  const [key, dir] = {date_desc:[openedAt,-1], date_asc:[openedAt,1], pnl_desc:[pnl,-1], pnl_asc:[pnl,1],
    ticker_asc:[t => t.ticker?.toUpperCase() ?? null,1], strategy_asc:[t => (t.strategy??PAPER_STRATEGY[t.kind])?.toLowerCase() ?? null,1]}[sort];
  const newerFirst = sort === 'date_asc' ? -1 : 1; // Index 0 is the newest fill.
  return entries.map((t,i) => ({t,i,k:key(t) ?? null})).sort((a,b) =>
    (a.k === null || b.k === null ? (a.k === null) - (b.k === null) : a.k < b.k ? -dir : a.k > b.k ? dir : 0) ||
    newerFirst * (a.i - b.i)).map(({t}) => t);
}

function settlementText(event) {
  if (['Closed','Rolled','Expired'].includes(event.type)) return event.type+' · '+event.date+
    (event.rolledTo ? ' → '+event.rolledTo : '')+' · Debit '+money(event.amount)+' · Realized '+money(event.pnl);
  const title = event.type + ' · ' + event.date + ' · ' + event.shares + ' shares · ';
  return title + (event.type === 'Assigned' ?
    money(event.amount) + ' paid · basis ' + money(event.basis) + '/share' :
    money(event.amount) + ' received · stock ' + money(event.stock) + ' · combined premiums ' +
      money(event.premium) + ' · realized ' + money(event.pnl));
}

function button(text, action) {
  const b = node('button', text);
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}

export function setupPaperDesk(paper, api, showPaper = () => {}, onPositionChange = () => {}, selectTicker, inspect, liveAccount = () => null, openChart) {
  const el = name => document.getElementById('paper-' + name);
  const source = el('source'), notice = el('notice'), management = el('management'), journal = el('journal');
  const journalSort = journalSortSelect(), journalBody = node('div');
  const tickerFilter=node('select'),strategyFilter=node('select'),csv=node('button','Export CSV');
  tickerFilter.setAttribute('aria-label','Journal ticker');
  strategyFilter.setAttribute('aria-label','Journal strategy');
  tickerFilter.onchange=strategyFilter.onchange=render;
  journalSort.addEventListener('change', render);
  const active = () => !el('workspace').hidden && document.getElementById('workspace')?.hidden !== false;
  let controller, refreshDecisions;
  const eligible = row => !row.reviewOnly && active() && (source.value === 'reported') === (row.source !== 'simulated') &&
    checkPaper(row,paper.snapshot());
  const review = createReview({selectTicker, inspect, openChart, eligible, fill(row, origin, limit) {
    const checked = eligible(row), trade = checked && negotiatedFill(checked,limit);
    if (!trade || origin?.signal.aborted) return false;
    delete trade.v2; // The score explains today's choice. It is not part of the saved fill.
    trade.id = 'P-' + (paper.snapshot().journal.length + 1);
    trade.opened = marketDay(Date.now());
    trade.confirmedAt = new Date().toISOString(); // Exact confirmation time for the chart's trade marker.
    trade.mark = trade.ask;
    trade.markAt = trade.quoteAt;
    if (!paper.record(trade)) return false;
    onPositionChange(trade.ticker);
    if (origin) {
      origin.sell.disabled = true;
      origin.sell.textContent = 'Filled ' + trade.id;
    }
    render();
    selectedButton.hidden = true;
    showPaper();
    feedback(notice,trade.id + ' · ' + label(trade) + ' filled at ' + money(trade.bid) + (trade.bid > trade.quotedBid ? ' (your simulated limit; the bid was ' + money(trade.quotedBid) + ')' : '') + '. Manage alerts in Paper Wheel.');
    return true;
  }});
  const cockpit = setupManagement(paper,api,active,render,ticker=>{
    controller?.abort();
    review.clear();
    el('candidates').replaceChildren();
    document.getElementById('wheel-radar-results').replaceChildren();
    onPositionChange(ticker);
    showPaper();
  },openChart,renderCockpit);
  const selectedButton = document.getElementById('selected-contract');
  function openReview(row, origin) {
    if (active() && checkPaper(row,paper.snapshot())) {
      paper.snapshot().markMarket({...row,symbol:row.ticker});
      paper.render();
      cockpit.refresh();
    }
    review.open(row,active() ? paper.snapshot() : liveAccount() ?? {holdings:row.liveShares ? [{ticker:row.ticker,shares:row.liveShares}] : []},origin);
    selectedButton.hidden = !active();
    selectedButton.textContent = 'Review · Sell to open · '+label(row);
    selectedButton.onclick = () => openReview(review.selectedContract,origin);
  }
  async function prepareLeaderboard({ticker,kind,strike,expiration},signal) {
    const reported=source.value==='reported';
    if (!active()) return null;
    const account=paper.snapshot();
    const holding=account.holdings.find(h=>h.ticker===ticker) ?? {ticker};
    const {rows}=await candidates(holding,account,reported,api,signal,null,{kind,strike,expiration});
    signal.throwIfAborted();
    const row=rows[0];
    if (!row || !eligible(row)) return null;
    return () => openReview(row);
  }
  const shock=el('shock');
  function simulate() {
    const result = stress(paper.snapshot(),Number(shock.value)/100);
    el('stress').value = shock.value+'% · Net liquidity '+money(result.net)+' · Puts assigned '+result.assigned+
      ' · Calls exercised '+result.called+' · Cash shortfall '+money(result.shortfall);
  }
  shock.oninput = simulate;
  // Runs with every alert refresh, so an expired quote leaves these figures too. It must not fold or unfocus what the user opened.
  function redraw(root,parts) {
    const old = root.querySelector('details'), open = old?.open, focused = old?.contains(document.activeElement);
    root.replaceChildren(...parts);
    const next = root.querySelector('details');
    if (next && open) next.open = true;
    if (focused) next?.querySelector('summary').focus({preventScroll:true});
  }
  function renderCockpit(account) {
    redraw(el('lifecycle'),lifecycleSection(paperCycles(account,t=>freshMark(t))));
    const positions = paperPositions(account), left = account.spreads.filter(p=>!p.closed).length;
    redraw(el('shocks'),[stressView({cash:account.cash,positions,notes:[pricesAsOf(account),
      left ? left+' open '+(left===1 ? 'spread or long option is' : 'spreads and long options are')+' left out.' : ''].filter(Boolean)}),expiryCalendar(positions)]);
  }
  const preset=setupPanels({paper,api,active,render,onPositionChange,checkPaper});
  el('results').addEventListener('click',e=>{
    const b=e.target.closest('[data-order]');
    if(b)preset.trade(b.dataset.ticker,b.dataset.order==='call'?1:-1,b.dataset.order==='sell');
  });

  el('practice').onclick=()=>{source.value='paper';source.dispatchEvent(new Event('change'))};
  function fallback(reason){
    el('fallback').hidden=false;
    el('reason').textContent=reason+' Practice uses underlying stock prices and modeled options.';
    feedback(notice,'');
  }
  el('reset').onclick=()=>{
    if (!confirm('Clear all Paper positions and history and restore $100,000?')) return;
    paper.clear();
    reset();
    render();
  };
  /** An expired contract has no quote, so its owner enters the stock's close. Prefilled with the last price Paper saw. */
  function settlement(position) {
    if (calendarDays(position.expiration,Date.now()) >= 0) return [];
    const price = node('input'), field = node('label',position.ticker+' close on '+position.expiration+' $');
    Object.assign(price,{type:'number',step:'.01',min:'.01',value:paper.snapshot().market.get(position.ticker)?.spot ?? position.spot});
    field.append(price);
    return [field,button('Settle Expiration',() => {
      const event = active() && paper.settle(position,price.valueAsNumber,marketDay(Date.now()));
      if (!event) return feedback(notice,'Enter the closing price. Assignment also needs enough cash.','error');
      onPositionChange(position.ticker);
      render();
      el('outcome').textContent = position.ticker+' · '+(event.type ? settlementText(event) : 'Expired · Realized '+money(position.pnl));
    })];
  }
  const rules = t => [t.review && '21 DTE', t.profit && '50% profit'].filter(Boolean).join(' · ') || 'No alerts';
  function render() {
    simulate();
    const account = paper.snapshot();
    refreshDecisions?.(account);
    const {trades,journal:entries} = account;
    cockpit.refresh();
    management.replaceChildren();
    if (!trades.length&&!account.spreads.some(p=>!p.closed)) management.append(node('p','No open contracts.'),button('Search Options →',()=>preset.trade('',0)),button('Scan Watchlist →',()=>el('scan').click()));
    for(const p of account.spreads.filter(p=>!p.closed)){
      const line=node('div',undefined,'desk-actions');
      line.append(node('span',p.key+' · '+(p.long?'Long':'Vertical')+' × '+p.contracts+' · '+calendarDays(p.expiration,Date.now())+' DTE · Entry '+money(p.cost/100)+' · Last mark '+money(p.mark/100)+' · P&L '+money((p.mark-p.cost)/100)),button('Close',()=>preset.closePosition(p)),...settlement(p));
      management.append(line);
    }
    for (const t of trades) {
      const box = node('details');
      box.dataset.trade = t.id;
      box.append(node('summary','Manage ' + t.id + (t.kind === 'PUT' ? ' · CSP · ' : ' · CC · ') + label(t) + ' · Configured · ' + rules(t)));
      const checks = ['Review at 21 DTE','Take profit at 50%'].map((text,i) => {
        const input = node('input'), field = node('label');
        input.type = 'checkbox';
        input.checked = Boolean(i ? t.profit : t.review);
        field.append(input, ' ' + text);
        box.append(field);
        return input;
      });
      const currentMark = freshMark(t);
      box.append(button('Save rules', () => {
        if (!active()) return;
        t.held = null;
        t.review = checks[0].checked;
        t.profit = checks[1].checked;
        paper.changed();
        render();
        feedback(notice, t.id + ' · ' + rules(t) + ' saved. Alerts only.');
      }), node('p', 'Last ask ' + money(t.mark) + ' · buyback target ≤ ' + money(Math.floor(t.bid * 50 + 1e-8)/100) +
        ' · ' + (ruleStatus(t,currentMark) || 'Check on rescan') + ' · ' + new Date(t.markAt).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET'));
      box.append(node('p','Short × '+t.contracts+' · '+calendarDays(t.expiration,Date.now())+' DTE · Entry '+money(t.bid)+' · Mark '+money(t.mark)+' · P&L '+money((t.bid-t.mark)*100*t.contracts)),cockpit.actions(t),...settlement(t));
      box.firstChild.append(node('span',(currentMark===null ? 'Last mark ' : 'Mark ')+money(t.mark)+' · P&L '+money((t.bid-t.mark)*100*t.contracts)+(currentMark===null ? ' · stale' : ''),'phone-only trade-mark'));
      const advice = paperExit(t);
      if (advice?.signal) box.append(Object.assign(button(exitBadge(advice),()=>cockpit.inspect(t)),{className:'exit-badge',title:advice.reason}));
      box.append(button(t.kind === 'PUT' ? 'Simulate Assignment' : 'Simulate Called Away', () => {
        if (!active()) return;
        const event = paper.assign(t.id,marketDay(Date.now()));
        if (!event) return feedback(notice,'Position already closed or collateral unavailable.','error');
        onPositionChange(t.ticker);
        controller?.abort();
        el('candidates').replaceChildren();
        document.getElementById('wheel-radar-results').replaceChildren();
        feedback(document.getElementById('wheel-radar-status'),'');
        render();
        feedback(notice,t.ticker + ' · ' + settlementText(event),'success');
      }));
      management.append(box);
    }
    const deskEntries=entries.map(t=>({...t,strategy:PAPER_STRATEGY[t.kind],cells:[
      t.partOf?t.id+' · part of '+t.partOf:t.rolledFrom?t.id+' ← '+t.rolledFrom:t.id,t.opened,label(t)+(t.partOf||t.contracts>1?' × '+t.contracts:''),money(credit(t)),t.settlement?'Released':t.kind==='PUT'?money(t.strike*100*t.contracts):t.contracts*100+' shares',
      rules(t),modeName(t),t.settlement?settlementText(t.settlement):button('Open · Stats',()=>cockpit.inspect(t))]}));
    for(const t of [...account.stockFills,...account.spreads]){
      const stock=t.quantity!=null;
      const strategy=stock?(t.quantity>0?'Buy stock':'Sell stock'):(t.long?'Long ':'Bull ')+t.kind+(t.long?'':' spread');
      const opened=new Date(t.confirmedAt).toLocaleString('en-US',{timeZone:'America/New_York'});
      deskEntries.push({...t,strategy,opened,settlement:{pnl:t.pnl},cells:[strategy,opened,stock?t.ticker+' × '+Math.abs(t.quantity):t.key+' × '+t.contracts,
        money(stock?-t.price*t.quantity:-t.cost/100),stock||t.closed?'—':money(t.reserve/100),'—',stock?'Paper':t.source,
        Number.isFinite(t.pnl)?'Realized '+money(t.pnl):stock?'Filled':'Open']});
    }
    const stats=metricGrid(journalStats(deskEntries,account.realized));
    for(const [field,key] of [[tickerFilter,'ticker'],[strategyFilter,'strategy']]){
      const previous=field.value;
      field.replaceChildren(new Option(key==='strategy'?'All strategies':'All tickers',''),...[...new Set(deskEntries.map(t=>t[key]))].map(v=>new Option(v,v)));
      field.value=previous; if(field.selectedIndex<0)field.selectedIndex=0;
    }
    const list=sortPaperJournal(deskEntries.filter(t=>(!tickerFilter.value||t.ticker===tickerFilter.value)&&(!strategyFilter.value||t.strategy===strategyFilter.value)),journalSort.value);
    const headers=['Trade','Opened','Contract','Cash flow','Reserved','Alerts','Source','Settlement'];
    csv.onclick=()=>{
      const lines=[[...headers,'Ticker','Strategy'],...list.map(t=>[...t.cells,t.ticker,t.strategy])].map(row=>row.map(value=>'"'+String(value instanceof Node ? value.textContent : value).replaceAll('"','""')+'"').join(','));
      const a=node('a');a.href=URL.createObjectURL(new Blob([lines.join('\r\n')],{type:'text/csv'}));a.download='paper-journal.csv';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),1000);
    };
    if(!journal.contains(journalSort)){
      const toolbar=node('div',undefined,'desk-actions journal-toolbar');
      toolbar.setAttribute('role','toolbar');
      toolbar.setAttribute('aria-label','Journal filters');
      toolbar.append(journalSort,tickerFilter,strategyFilter,csv);
      journal.replaceChildren(toolbar,journalBody);
    }
    const empty=node('p','No matching fills. Trades appear here after execution.');
    if(!list.length&&(tickerFilter.value||strategyFilter.value)){
      const clear=node('button','Clear filters');clear.type='button';
      clear.onclick=()=>{tickerFilter.value='';strategyFilter.value='';render();};
      empty.append(' ',clear);
    }
    const log=list.length?dataTable('Paper Trade Journal',headers,list.map(t=>t.cells)):empty;
    for(const cell of log.querySelectorAll('td'))if(cell.textContent==='—')cell.className='cell-empty'; // phones leave these out
    journalBody.replaceChildren(stats,log);
  }
  async function scan(tickers, target = el('candidates'), status = notice, selected, onlyKind) {
    if (!active()) return;
    review.clear();
    controller?.abort();
    refreshDecisions = null;
    controller = new AbortController();
    const signal = controller.signal;
    const reported = source.value === 'reported';
    if(target===el('candidates')){
      preset.go('scanner');
      el('fallback').hidden=true;
    }
    const account = paper.snapshot(), rows = [], unavailable = [], delayed=[];
    const radar = document.getElementById('wheel-radar-results');
    const other = target === radar ? el('candidates') : radar;
    other.replaceChildren();
    feedback(target === radar ? notice : document.getElementById('wheel-radar-status'),'');
    target.replaceChildren();
    feedback(status,'Scanning practice tickers…');
    for (const ticker of tickers) {
      try {
        // No shares: puts only, priced from the practice model's own reference.
        const h = account.holdings.find(item => item.ticker === ticker) ?? {ticker};
        const result = await candidates(h,account,reported,api,signal,selected);
        if (signal.aborted) return;
        if(result.delayed){
          const c=result.delayed;
          for(const q of [...c.puts,...c.calls].sort((a,b)=>Math.abs(a.strike-c.spot)-Math.abs(b.strike-c.spot)).slice(0,4)){
            const at=new Date(q.quoteAt??c.asOf);
            if(Number.isFinite(+at)&&q.bid>=0&&q.ask>=q.bid)delayed.push([ticker,c.expiration,q.kind,money(q.strike),money(q.bid),money(q.ask),at.toLocaleString('en-US',{timeZone:'America/New_York'})+' ET']);
          }
        }
        rows.push(...result.rows.filter(r => !onlyKind || r.kind === onlyKind));
        if (result.partial) unavailable.push(ticker + ' partial');
      } catch (error) {
        if (signal.aborted) return;
        if(reported && target===el('candidates') && [401,403,429,503].includes(error.status))
          return fallback(({401:'Session expired.',403:'Feed access denied.',429:'Quote request limit reached.',503:'Option provider unavailable.'})[error.status]);
        if ([401,403,429].includes(error.status)) {
          return feedback(status, error.status === 429 ? 'Quote limit reached. Wait before rescanning.' :
            'Reported quotes are unavailable for this account.', 'error');
        }
        unavailable.push(ticker + ' unavailable');
      }
    }
    if (signal.aborted || !active()) return;
    if(delayed.length){
      target.append(dataTable('Delayed · nearest strikes · read only',['Ticker','Expiry','Side','Strike','Bid','Ask','As of'],delayed));
      if(!rows.length)return feedback(status,'Delayed quotes are read only. Switch to Practice Model for simulated trades.');
    }
    if(reported && target===el('candidates') && !rows.length) return fallback(unavailable.length?'Reported chains unavailable.':'No eligible reported contracts. Check expiry, delta and liquidity.');
    feedback(status,(reported ? 'Reported quotes' : 'Practice only · modeled prices and delta') + ' · ' +
      rows.length + ' in-target put / call setups. Practice gate · puts 5–10%, calls up to 10% per 30 days (IV Rank is not checked). ' + (!rows.length ? 'No eligible ticket. Check price, DTE, delta, coverage and access. ' : '') + unavailable.join(', '));
    paper.render();
    render();
    if (!rows.length) return;
    const table = dataTable('Paper tickets · puts 5–10%, calls up to 10% per 30 days · |Δ| ≤ 0.30',
      ['Contract','Bid / Ask','Credit','Reserve','DTE','Term / 30d','Delta','Wheel Score','Source','Action'],
      rows.map(r => {
        const sell = button('Review trade', () => {
          if (active() && !signal.aborted) openReview(r,{sell,signal});
        });
        sell.replaceChildren('Review',node('span',' trade','wide-label'));
        sell.className = 'button-primary';
        sell.dataset.ticket = JSON.stringify(r);
        const term = decisionMetrics(r,r.dte).term;
        return [ticketLabel(r),money(r.bid)+' / '+money(r.ask),money(credit(r)),r.kind === 'PUT' ? money(r.strike*100) : '100 shares',
          r.dte,(Number.isFinite(term) ? term.toFixed(2)+'%' : '—')+' / '+r.monthly.toFixed(2)+'%',ticketDelta(r),rowScoreButton(r),ticketSource(r),sell];
      }),{numeric:[1,2,3,4,5,6,7]});
    table.classList.add('review-radar');
    const ticketRows = [...table.querySelectorAll('tbody tr')];
    ticketRows.forEach((tr,i) => {
      const r = rows[i];
      tr.className = 'ticket-row m-card';
      tr.cells[0].title = r.expiration;
      alignStrike(tr,r);
      tr.cells[0].append(strategyChip(r.kind));
      // Decision metrics get their own full-width row instead of stretching the Action cell.
      const strip = document.createElement('tr');
      strip.className = 'ticket-metrics';
      strip.insertCell().colSpan = tr.cells.length;
      tr.after(strip);
      const tag = r.source === 'simulated' ? 'Practice model' : r.lastClose ? 'Last close' : 'Live';
      tr.cells[0].append(node('span',' · '+tag+' · '+r.dte+' DTE','review-mobile'));
      tr.cells[1].append(node('span','Spread '+money(r.ask-r.bid),'review-mobile'));
      tr.cells[9].prepend(cardDetails(r));
    });
    target.append(table);
    refreshDecisions = snapshot => {
      if (!table.isConnected) return;
      ticketRows.forEach((tr,i)=>{
        const strip = tr.nextElementSibling, cell = strip.cells[0], row = rows[i];
        const previous = cell.querySelector('.decision-panel');
        strip.hidden = snapshot.trades.some(t=>identity(t) === identity(row));
        if (strip.hidden) {
          previous?.remove();
          return;
        }
        const panel = decisionPanel(row,snapshot,row.dte,{strip:true});
        if (previous) {
          panel.querySelector('details').open = previous.querySelector('details').open;
          previous.replaceWith(panel);
        } else cell.prepend(panel);
      });
    };
    refreshDecisions(paper.snapshot());
    if (selected) openReview(rows[0],{signal,sell:table.querySelector('[data-ticket]')});
  }
  function reset(signedIn = false) {
    shock.value=0;
    simulate();
    refreshDecisions = null;
    cockpit.reset();
    el('outcome').textContent = '';
    if (active()) cockpit.refresh();
    review.clear();
    controller?.abort();
    source.value = signedIn ? 'reported' : 'paper';
    el('fallback').hidden=true;
    for(const name of ['management','journal','candidates','notice'])el(name).replaceChildren();
    preset.reset();
    if(active())render();
  }
  source.addEventListener('change', () => {
    review.clear();
    controller?.abort();
    el('candidates').replaceChildren();
    document.getElementById('wheel-radar-results').replaceChildren();
    feedback(document.getElementById('wheel-radar-status'),'');
    el('scan').click();
  });
  el('scan').addEventListener('click', () => scan([...new Set([...paper.snapshot().holdings.map(h => h.ticker), ...paper.snapshot().trades.map(t => t.ticker), ...PRACTICE_WATCHLIST])]));
  function stage(draft, root) {
    const [leg] = draft.legs;
    if (draft.legs.length===2) {
      const quote=vertical(draft);
      if (!quote) return;
      const closing=paper.snapshot().spreads.some(p=>!p.closed && p.key===quote.key);
      const help=root.querySelector('.lab-ticket-help');
      help.textContent=quote.key+' · '+quote.contracts+' contracts · '+(closing?'Liquidation value '+money(quote.mark/100):
        'Max loss '+money(quote.loss/100)+' · '+preset.value.join('/')+(quote.kind==='PUT'?' · Crisis Magnet · overlapping downside':''));
      const action=button(closing?'Confirm paper close':'Confirm paper spread',()=>{
        if (!active() || !paper.spread(draft,preset.value)) {
          help.textContent='Unavailable. Check current quotes, closed-profit budget, IV Rank and stock exposure.';
          return;
        }
        action.disabled=true;
        render();
        showPaper();
        el('outcome').textContent=quote.key+(closing?' closed.':' opened. Restage the same legs and quantity to close.');
      });
      root.querySelector('.lab-ticket-body').append(action);
      return;
    }
    if (draft.legs.length !== 1 || leg.side !== 'sell' || !Number.isSafeInteger(leg.qty) || leg.qty<1) return;
    root.querySelector('.lab-ticket-help').textContent = 'Check this exact contract against paper cash, available shares and Wheel limits. The paper sale uses the bid.';
    root.querySelector('.lab-ticket-body').append(button('Review paper trade at bid · ' + money(leg.bid), () => {
      if (!active()) return;
      showPaper();
      void scan([draft.symbol],el('candidates'),notice,leg);
      el('desk').scrollIntoView();
    }));
  }
  el('call').addEventListener('click', () => {
    void scan([el('ticker').value],el('candidates'),notice,null,'CALL');
    el('desk').scrollIntoView();
  });
  return {scan,reset,stage,prepareLeaderboard,trade:preset.trade,openReview,review,reviewRoll:cockpit.reviewRoll,checkDividend:cockpit.checkDividend};
}
