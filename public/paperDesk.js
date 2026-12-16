import {vertical} from './paperLedger.js';
import {tickerForm} from './tickerSuggest.js';
import {presets,allocate} from './profitAllocator.js';
import {stress} from './paperSizer.js';
import {setupManagement, markTrade, freshMark} from './paperManagement.js';
import {createReview, cardDetails, decisionPanel} from './contractReview.js';
import {metricGrid,dataTable, feedback, journalSortSelect, money, node} from './ui.js';
import {loadChain} from './components/chainData.js';
import {closeReviewUntil, CLOCK_SKEW_MS, marketDay, calendarDays, QUOTE_MAX_AGE_MS} from './components/optionMath.js';
import {return30dPct, spreadPct, wheelScore, GOOD_SCORE} from './components/wheelScore.js';
import {scanWheelDates, wheelDecision, closingComparison, isLastClose} from './components/wheelSearch.js';
import {alignStrike,feedTimes} from './components/wheelTerminal.js';
import {decisionMetrics} from './portfolioImpact.js';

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
      !(Number.isInteger(dte) && dte >= 1 && dte <= 45 && monthly >= 5 && monthly <= 10 && score >= GOOD_SCORE) ||
      Math.abs(row.delta) > .30 || (call ? row.delta < 0 : row.delta > 0) ||
      (call ? !(row.strike >= row.spot && (account.coverLots ? account.coverLots(row.ticker,row.strike,qty) :
        h.available >= qty && h.shares >= qty*100 && h.basis > 0 && row.strike >= h.basis)) :
        !(row.strike <= row.spot && account.power >= row.strike * 100 * qty)) ||
      account.trades.some(t => identity(t) === identity(row))) return null;
  return {...row, dte, monthly, score};
}

export async function candidates(h, account, reported, api, signal, selected) {
  let referenceSpot;
  const load = expiration => loadChain({api, signal, mode:reported ? 'live' : 'paper',
    symbol:h.ticker, referenceSpot, expiration});
  const first = await load(selected?.expiration);
  signal.throwIfAborted();
  referenceSpot = first.spot;
  const closed = reported && isLastClose(first);
  if (!(reported ? first.dataSource === 'live' || closed : first.dataSource === 'simulated')) throw Error('Wrong source');
  const {chains:loaded, missing} = selected ? {chains:[first], missing:[]} : await scanWheelDates(first, load, signal);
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
  for (const kind of ['PUT','CALL']) {
    const key = kind === 'PUT' ? 'puts' : 'calls';
    const own = chains.map(c => ({...c,[key]:c[key].filter(r => r.kind === kind && r.expiration === c.expiration && r.deltaSource === 'reported')}));
    const pool = closed ? closingComparison(own,kind,h.basis).rows : reported ? wheelDecision(own,kind,now,h.basis).rows :
      chains.flatMap(c => c[key].map(r => ({...r, ticker:c.symbol, spot:c.spot, source:c.dataSource,
        provider:c.provider, asOf:c.asOf, retrievedAt:c.retrievedAt})));
    const best = pool.filter(r => !selected || (identity({...selected,ticker:h.ticker}) === identity(r) && selected.bid === r.bid && selected.source === r.source))
      .map(r => checkPaper(selected ? {...r,contracts:selected.qty ?? 1} : r, account, now)).filter(Boolean).sort((a,b) => b.score-a.score || b.dte-a.dte)[0];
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
/**
 * The Live journal's six sorts for paper fills (newest first in `entries`): the key with NULLS LAST, then creation order.
 * Open trades and assignments have no realized P&L, so they sort last by profit.
 */
export function sortPaperJournal(entries, sort = 'date_desc') {
  const pnl = t => Number.isFinite(t.settlement?.pnl) ? t.settlement.pnl : null;
  const [key, dir] = {date_desc:[t => t.opened,-1], date_asc:[t => t.opened,1], pnl_desc:[pnl,-1], pnl_asc:[pnl,1],
    ticker_asc:[t => t.ticker?.toUpperCase() ?? null,1], strategy_asc:[t => PAPER_STRATEGY[t.kind]?.toLowerCase() ?? null,1]}[sort];
  const newerFirst = sort === 'date_asc' ? -1 : 1; // Index 0 is the newest fill.
  return entries.map((t,i) => ({t,i,k:key(t) ?? null})).sort((a,b) =>
    (a.k === null || b.k === null ? (a.k === null) - (b.k === null) : a.k < b.k ? -dir : a.k > b.k ? dir : 0) ||
    newerFirst * (a.i - b.i)).map(({t}) => t);
}

function settlementText(event) {
  if (event.type === 'Closed' || event.type === 'Rolled') return event.type+' · '+event.date+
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

export function setupPaperDesk(paper, api, showPaper = () => {}, onPositionChange = () => {}, selectTicker, inspect) {
  const el = name => document.getElementById('paper-' + name);
  const source = el('source'), notice = el('notice'), management = el('management'), journal = el('journal');
  const journalSort = journalSortSelect(), journalBody = node('div');
  journalSort.addEventListener('change', render);
  const active = () => !el('workspace').hidden && document.getElementById('workspace').hidden;
  let controller, refreshDecisions;
  const eligible = row => active() && (source.value === 'reported') === (row.source !== 'simulated') &&
    checkPaper(row,paper.snapshot());
  const review = createReview({selectTicker, inspect, eligible, fill(row, origin) {
    const trade = eligible(row);
    if (!trade || origin?.signal.aborted) return false;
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
    feedback(notice,trade.id + ' · ' + label(trade) + ' filled. Manage alerts in Paper Wheel.');
    return true;
  }});
  const cockpit = setupManagement(paper,api,active,render,ticker=>{
    controller?.abort();
    review.clear();
    el('candidates').replaceChildren();
    document.getElementById('wheel-radar-results').replaceChildren();
    onPositionChange(ticker);
    showPaper();
  });
  const selectedButton = document.getElementById('selected-contract');
  function openReview(row, origin) {
    if (active() && checkPaper(row,paper.snapshot())) {
      paper.snapshot().markMarket({...row,symbol:row.ticker});
      paper.render();
      cockpit.refresh();
    }
    review.open(row,active() ? paper.snapshot() : {holdings:[]},origin);
    selectedButton.hidden = !active();
    selectedButton.textContent = 'Review · '+label(row);
    selectedButton.onclick = () => openReview(review.selectedContract,origin);
  }
  const shock = el('shock'), stock = el('stock-dialog'), symbol = el('symbol'), shares = el('shares');
  function simulate() {
    const result = stress(paper.snapshot(),Number(shock.value)/100);
    el('stress').value = shock.value+'% · Net liquidity '+money(result.net)+' · Puts assigned '+result.assigned+
      ' · Calls exercised '+result.called+' · Cash shortfall '+money(result.shortfall);
  }
  shock.oninput = simulate;
  let quote, request;
  function invalidate() {
    request?.abort();
    quote = null;
    el('quote').textContent = '';
    el('buy').disabled=el('sell').disabled=true;
  }
  symbol.addEventListener('input',invalidate);
  tickerForm(el('lookup'),symbol,async ticker=>{
    invalidate();
    symbol.value=ticker;
    request=new AbortController();
    const {signal}=request;
    try {
      const tape=await api('market/tape?symbols='+encodeURIComponent(ticker),'GET',signal);
      if (signal.aborted || !stock.open) return;
      const row=tape.quotes.find(q=>q.symbol===ticker);
      if (!Number.isFinite(row?.price) || row.price<=0) throw Error();
      quote={ticker,price:row.price,until:Date.now()+60000};
      el('quote').textContent=ticker+' · '+money(row.price)+' · '+(row.dataSource ?? tape.dataSource ?? 'Delayed')+' · simulated fill';
      el('buy').disabled=el('sell').disabled=false;
    } catch {
      if (!signal.aborted) el('quote').textContent='Quote unavailable. Try again.';
    }
  },{note:text=>el('quote').textContent=text});
  el('stock').onclick=()=>{
    invalidate();
    symbol.value='';
    shares.value='100';
    stock.showModal();
    symbol.focus();
  };
  el('cancel').onclick=()=>stock.close();
  stock.onclose=invalidate;
  el('lot').onclick=()=>shares.value=Number(shares.value)+100;
  for (const [name,pct] of [['ten',.1],['twenty',.2]]) el(name).onclick=()=>{
    if (quote) shares.value=Math.floor(paper.snapshot().power*pct/quote.price);
  };
  for (const side of ['buy','sell']) el(side).onclick=()=>{
    if (!active() || !quote || quote.ticker!==symbol.value || Date.now()>=quote.until) {
      invalidate();
      el('quote').textContent='Refresh the quote before trading.';
      return;
    }
    if (!shares.checkValidity() || !paper.stock(quote.ticker,Number(shares.value)*(side==='buy'?1:-1),quote.price)) {
      el('quote').textContent='Check share quantity, free cash and unlocked shares.';
      return;
    }
    stock.close();
    review.clear();
    onPositionChange(quote.ticker);
    render();
    el('outcome').textContent='Paper '+side+' · '+shares.value+' '+quote.ticker+' at '+money(quote.price);
  };
  const preset=el('preset');
  for (const name of Object.keys(presets)) preset.append(node('option',name));
  preset.onchange=()=>{
    const amounts=allocate(paper.snapshot(),preset.value,null);
    el('buckets').replaceChildren(metricGrid(['T-Bills / Cash','SPY','Bull Call Debit Spread','Guarded Bull Put'].map((name,i)=>[name,money(amounts[i])])));
  };
  el('profit').onclick=()=>{preset.onchange();el('allocation').showModal();};
  el('done').onclick=()=>el('allocation').close();
  el('reset').onclick=()=>{
    if (!confirm('Clear all Paper positions and history and restore $100,000?')) return;
    paper.open();
    reset(!source.querySelector('option[value="reported"]').disabled);
    render();
  };
  const rules = t => [t.review && '21 DTE', t.profit && '50% profit'].filter(Boolean).join(' · ') || 'No alerts';
  function render() {
    simulate();
    const account = paper.snapshot();
    refreshDecisions?.(account);
    const {trades,journal:entries} = account;
    cockpit.refresh();
    management.replaceChildren();
    if (trades.length) management.append(node('h3','Manage open paper trades'));
    for (const t of trades) {
      const box = node('details');
      box.dataset.trade = t.id;
      box.append(node('summary','Manage ' + t.id + ' · ' + label(t) + ' · Configured · ' + rules(t)));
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
        render();
        feedback(notice, t.id + ' · ' + rules(t) + ' saved. Alerts only.');
      }), node('p', 'Last ask ' + money(t.mark) + ' · buyback target ≤ ' + money(Math.floor(t.bid * 50 + 1e-8)/100) +
        ' · ' + (ruleStatus(t,currentMark) || 'Check on rescan') + ' · ' + t.markAt));
      box.append(cockpit.actions(t));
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
    // The sort control stays attached across renders so it keeps focus.
    if (journal.firstChild !== journalSort) journal.replaceChildren(journalSort, journalBody);
    journalSort.hidden = !entries.length;
    journalBody.replaceChildren(entries.length ? dataTable('Paper Trade Journal',
      ['Trade','Opened','Contract','Credit','Reserved','Alerts','Source','Settlement'],sortPaperJournal(entries,journalSort.value).map(t =>
        [t.rolledFrom ? t.id+' ← '+t.rolledFrom : t.id,t.opened,label(t),money(credit(t)),t.settlement ? 'Released' : t.kind === 'PUT' ? money(t.strike*100*t.contracts) : t.contracts*100+' shares',
          rules(t),modeName(t),t.settlement ? settlementText(t.settlement) : 'Open'])) :
      node('p','No Wheel fills this session.'));
    if (account.stockFills.length) journalBody.append(dataTable('Stock fills',['Ticker','Shares','Price','Confirmed ET'],
      account.stockFills.map(t=>[t.ticker,t.quantity,money(t.price),new Date(t.confirmedAt).toLocaleString('en-US',{timeZone:'America/New_York'})])));
    if (account.spreads.length) journalBody.append(dataTable('Vertical spreads',['Contract','Qty','Max loss','Status'],
      account.spreads.map(p=>[p.key,p.contracts,money(p.loss/100),p.closed?'Closed · '+money(p.pnl):'Open · restage to close'])));

  }
  async function scan(tickers, target = el('candidates'), status = notice, selected, onlyKind) {
    if (!active()) return;
    review.clear();
    controller?.abort();
    refreshDecisions = null;
    controller = new AbortController();
    const signal = controller.signal;
    const reported = source.value === 'reported';
    const account = paper.snapshot(), rows = [], unavailable = [];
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
        rows.push(...result.rows.filter(r => !onlyKind || r.kind === onlyKind));
        if (result.partial) unavailable.push(ticker + ' partial');
      } catch (error) {
        if (signal.aborted) return;
        if ([401,403,429].includes(error.status)) {
          return feedback(status, error.status === 429 ? 'Quote limit reached. Wait before rescanning.' :
            'Sign in with authorized market data access to scan reported quotes.', 'error');
        }
        unavailable.push(ticker + ' unavailable');
      }
    }
    if (signal.aborted || !active()) return;
    feedback(status,(reported ? 'Reported quotes' : 'Practice only · modeled prices and delta') + ' · ' +
      rows.length + ' in-target put / call setups. Practice gate · 5–10% yield (IV Rank needs sign-in). ' + (!rows.length ? 'No eligible ticket. Check price, DTE, delta, coverage and access. ' : '') + unavailable.join(', '));
    paper.render();
    render();
    if (!rows.length) return;
    const table = dataTable('Paper tickets · 5–10% per 30 days · |Δ| ≤ 0.30',
      ['Contract','Bid / Ask','Credit','Reserve','DTE','Term / 30d','Delta','Score','Source','Action'],
      rows.map(r => {
        const sell = button('Review trade', () => {
          if (active() && !signal.aborted) openReview(r,{sell,signal});
        });
        sell.className = 'button-primary';
        sell.dataset.ticket = JSON.stringify(r);
        const term = decisionMetrics(r,r.dte).term;
        return [ticketLabel(r),money(r.bid)+' / '+money(r.ask),money(credit(r)),r.kind === 'PUT' ? money(r.strike*100) : '100 shares',
          r.dte,(Number.isFinite(term) ? term.toFixed(2)+'%' : '—')+' / '+r.monthly.toFixed(2)+'%',ticketDelta(r),r.score,ticketSource(r),sell];
      }),{numeric:[1,2,3,4,5,6,7]});
    table.classList.add('review-radar');
    const ticketRows = [...table.querySelectorAll('tbody tr')];
    ticketRows.forEach((tr,i) => {
      const r = rows[i];
      tr.className = 'ticket-row';
      tr.cells[0].title = r.expiration;
      alignStrike(tr,r);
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
    const reported = source.querySelector('option[value="reported"]');
    reported.disabled = !signedIn;
    reported.textContent = signedIn ? 'Reported quotes · read only' : 'Reported quotes · sign in first';
    for (const name of ['management','journal','candidates','notice']) el(name).replaceChildren();
    journal.hidden = true;
    el('journal-toggle').setAttribute('aria-expanded','false');
  }
  source.addEventListener('change', () => {
    review.clear();
    controller?.abort();
    el('candidates').replaceChildren();
    document.getElementById('wheel-radar-results').replaceChildren();
    feedback(document.getElementById('wheel-radar-status'),'');
    feedback(notice,'Source changed. Scan again.');
  });
  el('scan').addEventListener('click', () => scan([...new Set([...paper.snapshot().holdings.map(h => h.ticker), ...paper.snapshot().trades.map(t => t.ticker), ...PRACTICE_WATCHLIST])]));
  el('journal-toggle').addEventListener('click', () => {
    journal.hidden = !journal.hidden;
    el('journal-toggle').setAttribute('aria-expanded',String(!journal.hidden));
    render();
  });
  function stage(draft, root) {
    const [leg] = draft.legs;
    if (draft.legs.length===2) {
      const quote=vertical(draft);
      if (!quote) return;
      const closing=paper.snapshot().spreads.some(p=>!p.closed && p.key===quote.key);
      const help=root.querySelector('.lab-ticket-help');
      help.textContent=quote.key+' · '+quote.contracts+' contracts · '+(closing?'Liquidation value '+money(quote.mark/100):
        'Max loss '+money(quote.loss/100)+' · '+preset.value+(quote.kind==='PUT'?' · Crisis Magnet · overlapping downside':''));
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
  return {scan,reset,stage,openReview,review,reviewRoll:cockpit.reviewRoll,checkDividend:cockpit.checkDividend};
}
