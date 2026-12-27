import {validCallRoll} from './paperLedger.js';
import {strategyLine} from './components/strategyHeader.js';
import {createTradeStats, rollMetrics} from './components/tradeStatsDrawer.js';
import {rollCredit} from './components/spreadNegotiator.js';
import {decisionPanel} from './contractReview.js';
import {eventGuard} from './eventGuard.js';
import {node, money, metricGrid} from './ui.js';
import {calendarDays, CLOCK_SKEW_MS, marketDay, QUOTE_MAX_AGE_MS} from './components/optionMath.js';
import {dividendGuardrail, rollCandidates} from './components/coveredCallPlaybook.js';
import {loadChain} from './components/chainData.js';
import {scanWheelDates, wheelDecision} from './components/wheelSearch.js';
import {sessionHours} from './components/sessionHours.js';
import {earlyExit} from './lib/earlyExit.js';
import {rollCards} from './components/cockpit.js';

const expiry = r => Math.min(...[r.quoteAt,r.asOf,r.retrievedAt].map(Date.parse)) + QUOTE_MAX_AGE_MS;
const markExpiry = t => t.markUntil ?? (t.asOf && t.retrievedAt ? expiry(t) : Date.parse(t.markAt)+QUOTE_MAX_AGE_MS);
export const freshMark = (t,now=Date.now()) => markExpiry(t)>now && Number.isFinite(t.mark) ? t.mark : null;
const label = r => [r.ticker,r.kind,money(r.strike),r.expiration].join(' · ');
const target = t => money(Math.floor(t.bid*50+1e-8)/100);
export function markTrade(t, row, chain) {
  // The last ask seen on an earlier day is kept beside the new one, so a one-day drop can be measured.
  const held = Number.isFinite(t.mark) && Number.isFinite(Date.parse(t.markAt)) ? marketDay(Date.parse(t.markAt)) : null;
  if (held && held < marketDay(Date.parse(row.quoteAt))) t.prior = {mark:t.mark,day:held};
  t.mark = row.ask;
  t.markAt = row.quoteAt;
  t.markUntil = expiry({...chain,quoteAt:row.quoteAt});
  t.latest = {spot:chain.spot,asOf:chain.asOf,retrievedAt:chain.retrievedAt,source:chain.dataSource ?? row.source,bid:row.bid,ask:row.ask,exDividend:row.exDividend ?? chain.exDividend};
}
/** Re-price an open Paper spread or long option from fresh rows: sell what is long at the bid, buy back what is short at the ask. */
export function markSpread(p, chain, now = Date.now()) {
  const rows = p.kind === 'PUT' ? chain.puts : chain.calls;
  const quote = strike => rows.find(r => r.strike === strike && r.kind === p.kind && Number.isFinite(r.bid) && r.bid >= 0 && r.ask >= r.bid &&
    [r.quoteAt,chain.asOf,chain.retrievedAt].every(v => now + CLOCK_SKEW_MS >= Date.parse(v) && now - Date.parse(v) < QUOTE_MAX_AGE_MS));
  const low = quote(p.low), high = p.long ? null : quote(p.high);
  if (!low || !p.long && !high) return;
  p.mark = (Math.round(low.bid*100) - (p.long ? 0 : Math.round(high.ask*100)))*100*p.contracts;
  p.markAt = chain.retrievedAt;
}

/** The last ask of the session right before today's, or null: a drop since any other day is not a one-day drop. */
export function priorMark(t, now = Date.now()) {
  const today = Date.parse(marketDay(now));
  let day = today;
  do day -= 86400000; while (!sessionHours(day));
  return t.prior && Date.parse(t.prior.day) === day && marketDay(Date.parse(t.markAt)) === marketDay(now) ? t.prior.mark : null;
}

/** Early-exit advice for an open Paper short, from the fresh ask only (a stale mark never fires). */
export const paperExit = (t, now = Date.now()) => earlyExit({kind:t.kind,strike:t.strike,entry:t.bid,buyback:freshMark(t,now),priorMark:priorMark(t,now),opened:t.opened,
  expiration:t.expiration,today:marketDay(now),contracts:t.contracts,riskBasis:t.kind === 'PUT' ? t.strike : t.latest?.spot ?? t.spot});
export const exitTitle = e => e.signal === 'PRICE_SHOCK_EXIT' ? 'Price Shock · ' + (e.recommendation === 'CLOSE' ? 'Close' : 'Close or Roll') :
  'Fast Profit · ' + (e.rawDaysHeld < 1 ? '<1d' : e.rawDaysHeld + 'd');
const etTime=t=>new Date(t).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET';
export function attention(trades, now = Date.now()) {
  const alerts = [];
  for (const t of trades) {
    const days = calendarDays(t.expiration,now);
    const stale = freshMark(t,now) === null;
    const reasons = [];
    let priority = 5, exit = null;
    function add(rank,text) {
      priority = Math.min(rank,priority);
      reasons.push(text);
    }
    const row = {...t,...t.latest,intrinsic:undefined,ask:t.mark};
    const risk = dividendGuardrail(row,t.dividend ?? row.exDividend,marketDay(now));
    if (days <= 0) add(0,days < 0 ? 'Expired · review settlement' : 'Expires today');
    else if (days <= 3) add(1,days+' DTE · expiration risk');
    if (stale) add(2,'Stale quote · last ask '+money(t.mark)+' · '+etTime(t.markAt));
    else {
      if (risk) add(risk.tone === 'bad' ? 1 : 4,'R5 · '+risk.label+' · '+risk.detail);
      const cushion = (t.kind === 'PUT' ? row.spot-t.strike : t.strike-row.spot)/row.spot;
      if (row.spot > 0 && cushion <= .02) add(1,cushion <= 0 ? 'ITM / ATM' : 'Within 2% of strike');
      const advice = paperExit(t,now);
      // One card per contract: a velocity or shock signal replaces the plain 50% alert. Snooze hides both until tomorrow.
      if (t.exitSnooze === marketDay(now)) { /* snoozed: no profit card today */ }
      else if (advice?.signal) {
        exit = advice;
        add(1,exitTitle(advice)+' · Remaining '+advice.remainingPace30d.toFixed(1)+'%/30d vs '+advice.entryPace30d.toFixed(1)+'% target');
      } else if (t.profit && t.mark <= t.bid/2) add(3,'50% profit target reached · Target '+target(t)+' · Ask '+money(t.mark));
    }
    if (t.review && days > 0 && days <= 21) add(4,days+' DTE · inside 21-day review window');
    const reason = reasons.join(' · ');
    if (reason && t.held !== reason) alerts.push({t,days,reason,priority,exit,quote:alertQuote(t)});
  }
  return alerts.sort((a,b)=>a.priority-b.priority || a.days-b.days);
}

function action(text,fn) {
  const b = node('button',text);
  b.type = 'button';
  b.onclick = fn;
  return b;
}

function alertQuote(t) {
  return {spot:t.latest?.spot ?? t.spot,bid:t.latest?.bid ?? t.bid,ask:t.mark,asOf:t.latest?.asOf ?? t.asOf};
}

export function quoteDiff(alert,current,trade) {
  if (!alert || (alert.ask === current.ask && alert.spot === current.spot && alert.bid === current.bid)) return '';
  const missed = trade.profit && alert.ask <= trade.bid/2 && current.ask > trade.bid/2;
  return 'Alert '+money(alert.ask)+' → Current '+money(current.ask)+' · Spot '+money(alert.spot)+' → '+money(current.spot)+
    ' · Bid '+money(alert.bid)+' → '+money(current.bid)+' · '+etTime(alert.asOf)+' → '+etTime(current.asOf)+
    (missed ? ' · 50% profit target no longer met' : '');
}

function usable(t,r) {
  const now = Date.now();
  return r && r.kind === t.kind && r.ticker === t.ticker && r.provider === t.provider &&
    r.source === (t.source === 'simulated' ? 'simulated' : 'live') && !r.lastClose &&
    r.multiplier === 100 && r.ask > 0 && r.bid >= 0 && r.ask >= r.bid && r.spot > 0 &&
    [r.ask,r.bid,r.spot].every(Number.isFinite) && expiry(r) > now &&
    [r.quoteAt,r.asOf,r.retrievedAt].every(v=>Date.parse(v)<=now+CLOCK_SKEW_MS) &&
    calendarDays(r.expiration,now) >= 0;
}

const ROLL_LIMIT = 10;
/** The held contract as the roll optimizer reads it. Premium per share covers this cycle only, this contract's credit included. */
export function heldShort(t, current) {
  const shares = t.contracts*100, cycle = t.bid + (t.cyclePnl ?? 0)/100/shares;
  const lots = (t.cover ?? []).map(({lot,count})=>((lot.entry-lot.basis)*count + (lot.remaining ? lot.carry*count/lot.remaining : 0))/100);
  return {kind:t.kind,ticker:t.ticker,strike:t.strike,expiration:t.expiration,contracts:t.contracts,entryCredit:t.bid,ask:current.ask,dte:current.dte,
    netPremiumPerShare:cycle + lots.reduce((sum,n)=>sum+n,0)/shares,
    ...(t.cover ? {lockedLotEntries:t.cover.map(({lot})=>lot.entry/100)} : {})};
}
export function setupManagement(paper,api,active,render,changed,openChart,onRefresh) {
  const queue = document.getElementById('paper-attention');
  const dialog = node('dialog',undefined,'contract-review');
  document.body.append(dialog);
  let request, timer, quoteTimer;
  function cancel() {
    request?.abort();
    clearTimeout(quoteTimer);
    dialog.close();
  }
  dialog.oncancel = cancel;
  function open(title,t,net) {
    const header = node('header');
    const exit = action('×',cancel);
    exit.className = 'review-close';
    exit.setAttribute('aria-label','Dismiss ticket');
    const roll = /roll/i.test(title);
    header.append(exit,title==='Check dividend' ? node('strong','Covered Call · Dividend review') :
      strategyLine(t,paper.snapshot(),roll?'roll':'buy_to_close',net),node('span',t.source === 'simulated' ? 'Practice model' : 'Reported · Paper only','review-source'),
      node('h2',title),node('p',label(t)));
    dialog.setAttribute('aria-label',title);
    dialog.replaceChildren(header);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  const has = t => active() && paper.snapshot().trades.includes(t);
  function ticket(t,current,next,alert) {
    if (!has(t)) return;
    const qty = t.contracts*100;
    const debit = Math.round(current.ask*qty);
    open(next ? 'Review paper roll' : 'Close paper position',t,(next ? Math.round(next.bid*qty) : 0)-debit);
    const message = node('p');
    message.setAttribute('role','status');
    const quoted = node('p',label(current)+' · Est. debit '+money(debit));
    dialog.append(node('h3','Buy to close'),quoted);
    // Rolls move the whole position. Only a close can take part of it.
    const count = !next && t.contracts > 1 ? node('input') : null;
    const chosen = () => count ? count.valueAsNumber : t.contracts;
    const whole = () => Number.isSafeInteger(chosen()) && chosen() >= 1 && chosen() <= t.contracts;
    if (count) {
      Object.assign(count,{type:'number',min:1,max:t.contracts,step:1,value:t.contracts,inputMode:'numeric',required:true});
      const field = node('label','Contracts to close (1 to '+t.contracts+')'), effect = node('p');
      field.append(count);
      const show = () => {
        const ok = whole(), n = ok ? chosen() : 0, cost = Math.round(current.ask*100)*n, left = t.contracts-n;
        count.setAttribute('aria-invalid',String(!ok));
        dialog.querySelector('.strategy-line').replaceWith(strategyLine(t,paper.snapshot(),'buy_to_close',ok ? -cost : undefined));
        quoted.textContent = label(current)+' · Est. debit '+(ok ? money(cost) : '—');
        effect.textContent = !ok ? 'Enter a whole number from 1 to '+t.contracts+'.' :
          'Releases '+(t.kind === 'PUT' ? money(t.strike*100*n)+' of reserved cash' : n*100+' covered shares')+' · '+(left ? left+' stay'+(left === 1 ? 's' : '')+' open' : 'Closes the whole position');
      };
      effect.setAttribute('role','status');
      count.oninput = show;
      dialog.append(field,effect);
      show();
    }
    if (next) {
      const net = Math.round(next.bid*qty)-debit;
      const delta = next.strike-current.strike;
      const put = t.kind === 'PUT';
      const estimate = rollCredit(current,next);
      const metrics = rollMetrics(t,next,current.spot,next.bid-current.ask);
      const replacement = {...next,contracts:t.contracts};
      const basis = t.cover?.reduce((sum,{lot,count})=>sum+lot.basis*count,0)/(qty*100);
      if (estimate) dialog.append(node('p','Negotiated target '+money(estimate.target*qty)+' net · Paper settles BTC at ask and STO at bid.'));
      dialog.append(eventGuard(next),decisionPanel(replacement,paper.snapshot(),next.dte,{
        limit:next.bid,basis:Number.isFinite(basis) ? basis : undefined,closing:{trade:t,price:current.ask}
      }));
      dialog.append(node('h3','Sell to open'),node('p',label(next)+' · Est. credit '+money(Math.round(next.bid*qty))),
        metricGrid([[net >= 0 ? 'Net credit' : 'Net debit',money(Math.abs(net))],
          ['Added DTE',metrics.added],['Annualized roll yield',Number.isFinite(metrics.annualized) ? metrics.annualized.toFixed(2)+'%' : '—'],
          ['Strike improvement',money(put ? -delta : delta)],[put ? 'Collateral change' : 'Upside change',money(delta*qty)]]),
        node('p','Rules carried over · '+([t.review && '21 DTE',t.profit && '50% profit'].filter(Boolean).join(' · ') || 'None')));
    }
    const diff = quoteDiff(alert,current,t);
    let reviewed = !diff;
    const valid = () => dialog.open && paper.snapshot().market.get(t.ticker)?.spot === current.spot && has(t) && current.ask === t.mark && current.strike === t.strike && current.expiration === t.expiration &&
      usable(t,current) && (!next || (usable(t,next) && next.spot === current.spot && next.bid > 0 && !next.researchOnly && (t.kind==='PUT' ? next.strike<=t.strike : validCallRoll(t,next.strike)) && calendarDays(next.expiration,Date.now()) <= 45));
    const confirm = action(next ? 'Confirm paper roll' : 'Confirm paper close',()=>{
      if (!reviewed || !valid()) return expire();
      if (!whole()) return count.focus();
      const closing = chosen(), total = t.contracts;
      const event = paper.close(t.id,current.ask,marketDay(Date.now()),next && {...next,id:'P-'+(paper.snapshot().journal.length+1)},closing);
      if (!event) {
        message.textContent = 'No change. Check available collateral, duplicate contracts and refreshed prices.';
        return;
      }
      cancel();
      changed(t.ticker);
      render();
      document.getElementById('paper-outcome').textContent = t.id+' '+event.type+(closing < total ? ' '+closing+' of '+total+' contracts' : '')+(event.rolledTo ? ' → '+event.rolledTo : '')+' · Realized '+money(event.pnl);
      // With no alerts left the strip has no box of its own, so focus its heading.
      const heading = queue.querySelector('h2');
      heading.tabIndex = -1;
      heading.focus({preventScroll:true});
      window.scrollTo({top:0,behavior:'instant'});
    });
    confirm.className = 'button-primary';
    function expire() {
      message.textContent = 'Quote unavailable or stale. Refresh before trading.';
      confirm.disabled = true;
    }
    if (!valid()) expire();
    else quoteTimer = setTimeout(expire,Math.min(expiry(current),next ? expiry(next) : Infinity)-Date.now());
    const footer = node('footer');
    if (diff) {
      const banner = node('p',diff,'paper-alert');
      banner.setAttribute('role','alert');
      const review = action('Review updated quote',()=>{
        if (!valid()) return expire();
        reviewed = true;
        review.disabled = true;
        confirm.disabled = false;
        confirm.focus();
      });
      confirm.disabled = true;
      dialog.append(banner,review);
    }
    footer.append(action('Cancel',cancel),confirm);
    const stamp = iso => new Date(iso).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET';
    dialog.append(node('small','Buyback quote · '+stamp(current.quoteAt)+(next ? ' · Sale quote · '+stamp(next.quoteAt) : '')),message,footer);
  }
  async function manage(t,mode,alert) {
    if (!has(t)) return;
    cancel();
    const {signal} = request = new AbortController();
    open(mode,t);
    const status = node('p','Refreshing quotes…');
    dialog.append(status);
    const snapshot = paper.snapshot().market.get(t.ticker);
    const reuse = t.source === 'simulated' && snapshot?.source === 'simulated' &&
      freshMark(t) !== null && snapshot.asOf === t.latest?.asOf;
    let referenceSpot = reuse ? snapshot.spot : undefined;
    const load = expiration => loadChain({api,mode:t.source === 'simulated' ? 'paper' : 'live',
      symbol:t.ticker,referenceSpot,expiration,signal});
    try {
      const first = await load(t.expiration);
      // A modeled repricing must not extend the lifetime of its underlying.
      if (reuse) Object.assign(first,{asOf:snapshot.asOf,retrievedAt:snapshot.retrievedAt});
      if (signal.aborted || !has(t)) return;
      const rate = chains => wheelDecision(chains,t.kind,Date.now()).rows;
      const current = rate([first]).find(r=>r.expiration === t.expiration && r.strike === t.strike);
      if (!usable(t,current)) throw Error();
      referenceSpot = first.spot;
      paper.snapshot().markMarket(first);
      markTrade(t,current,first);
      paper.render();
      render();
      if (mode === 'Close') return ticket(t,current,null,alert);
      if (mode === 'Check dividend') {
        const date = node('input'), amount = node('input');
        date.type = 'date';
        amount.type = 'number';
        amount.step = '0.01';
        const dividend = t.dividend ?? t.latest.exDividend;
        date.value = dividend?.date ?? '';
        amount.value = dividend?.amount ?? '';
        const guard = () => dividendGuardrail(current,t.dividend ?? t.latest.exDividend,marketDay(Date.now()));
        status.textContent = guard()?.detail ?? 'No R5 trigger on the refreshed quote.';
        for (const [text,input] of [['Ex-dividend date',date],['Cash dividend per share',amount]]) {
          const field = node('label',text);
          field.append(input);
          dialog.append(field);
        }
        dialog.append(action('Check dividend',()=>{
          if (!has(t) || !usable(t,current) || !date.value || !(amount.valueAsNumber > 0))
            return status.textContent = 'Refresh quotes and enter a date and positive dividend.';
          t.dividend = {date:date.value,amount:amount.valueAsNumber};
          status.textContent = guard()?.detail ?? 'No R5 trigger on the refreshed quote.';
          render();
        }));
        return;
      }
      const [{chains,missing},overview] = await Promise.all([scanWheelDates(first,load,signal),
        t.source === 'simulated' ? null : api('market/overview?includeClosed=true&symbols='+encodeURIComponent(t.ticker),'GET',signal).catch(()=>null)]);
      if (signal.aborted || !has(t)) return;
      const rows = rate(chains).filter(r=>r.spot === current.spot && usable(t,r));
      const netTarget = r => rollCredit(current,r)?.target ?? r.bid-current.ask;
      const choices = (t.kind === 'CALL' ? rollCandidates(current,rows).candidates.filter(i=>!i.issues.length && validCallRoll(t,i.row.strike)).map(i=>i.row) :
        rows.filter(r=>r.expiration > t.expiration && r.strike <= t.strike && !r.reasons.length && r.bid > 0))
          .sort((a,b)=>netTarget(b)-netTarget(a) || Math.abs(a.dte-30)-Math.abs(b.dte-30) || Math.abs(a.strike-t.strike)-Math.abs(b.strike-t.strike));
      status.textContent = (choices.length ? 'Buyback ask '+money(current.ask)+' · Later expirations through 45 DTE' :
        'No later eligible contracts through 45 DTE.')+(missing.length ? ' Some dates unavailable.' : '');
      const items = choices.map((row,i) => {
        row.calendar = overview?.quotes?.[0]?.earnings;
        const {improvement,added,annualized} = rollMetrics(t,row,row.spot,netTarget(row));
        const net = Math.round((row.bid-current.ask)*100*t.contracts);
        const item = node('article',undefined,'paper-alert');
        item.hidden = i >= ROLL_LIMIT;
        item.append(node('strong',label(row)),node('p',(net >= 0 ? 'Credit ' : 'Debit ')+money(Math.abs(net))),
          node('small','Target net '+money(netTarget(row)*100*t.contracts)+' · +'+added+' days · Strike improvement '+money(improvement)+' · Annualized '+annualized.toFixed(2)+'%'),eventGuard(row),
          action('Review paper roll',()=>ticket(t,current,row,alert)));
        return item;
      });
      // Only contracts that already passed the ticket's own checks are ranked, so a card can never offer a roll the ticket refuses.
      dialog.append(rollCards(heldShort(t,current),choices.map(r=>({...r,fresh:true})),{spot:current.spot,
        onPick:pick=>ticket(t,current,choices.find(r=>r.strike===pick.strike && r.expiration===pick.expiration),alert)}));
      if (items.length) dialog.append(node('h3','All eligible rolls'));
      dialog.append(...items);
      if (items.length > ROLL_LIMIT) {
        const more = action('Show all '+items.length+' rolls',()=>{
          const expand = items[ROLL_LIMIT].hidden;
          for (const item of items.slice(ROLL_LIMIT)) item.hidden = !expand;
          more.textContent = expand ? 'Show top 10' : 'Show all '+items.length+' rolls';
          more.setAttribute('aria-expanded',String(expand));
          if (expand) items[ROLL_LIMIT].querySelector('button').focus();
        });
        more.setAttribute('aria-expanded','false');
        more.className = 'roll-show-all';
        dialog.append(more);
      }
    } catch {
      if (!signal.aborted) status.textContent = 'Could not refresh this contract. Check source, expiry and market hours.';
    }
  }
  const stats = createTradeStats({
    paper:{mark:freshMark,prior:priorMark,manage:(t,mode)=>{ if (has(t)) void manage(t,mode,alertQuote(t)); }},
    openChart(ticker,lines) { openChart?.(ticker,lines); }
  });
  function inspect(t) {
    if (!has(t)) return;
    const basis = t.cover?.reduce((sum,{lot,count})=>sum+lot.basis*count,0)/(t.contracts*10000);
    void stats.open({...t,position:t,entry:t.bid,fillBid:t.quotedBid ?? t.bid,fillAsk:t.ask,basis:Number.isFinite(basis) ? basis : null});
  }
  function actions(t,quote=alertQuote(t)) {
    const group = node('div',undefined,'paper-actions');
    group.append(action('Stats',()=>inspect(t)));
    for (const mode of ['Close','Compare rolls',...(t.kind === 'CALL' ? ['Check dividend'] : [])])
      group.append(action(mode,()=>manage(t,mode,quote)));
    return group;
  }
  function refresh() {
    clearTimeout(timer);
    const account = paper.snapshot();
    const alerts = attention(account.trades);
    queue.replaceChildren(node('h2','Needs Attention · '+alerts.length));
    queue.classList.toggle('attention',alerts.length>0);
    for (const {t,days,reason,quote,exit} of alerts) {
      const card = node('article',undefined,'paper-alert');
      if (exit) {
        card.classList.add('exit-alert');
        const buttons = node('div',undefined,'paper-actions');
        const close = action('',()=>manage(t,'Close',quote)), roll = action('',()=>manage(t,'Compare rolls',quote));
        close.append(node('span','Preview ','wide-label'),'Close',node('span',' (BTC)','wide-label'));
        roll.append(node('span','Preview ','wide-label'),'Roll');
        buttons.append(close,roll,
          action('Snooze Today',()=>{ t.exitSnooze = marketDay(Date.now()); refresh(); }),action('Stats',()=>inspect(t)));
        card.append(node('strong',(t.kind==='PUT'?'CSP · ':'CC · ')+label(t)+' · '+days+' DTE'),node('span',exitTitle(exit),'exit-badge'),
          node('p',reason),node('p',exit.reason,'exit-reason'),buttons);
        queue.append(card);
        continue;
      }
      const buttons = actions(t,quote);
      buttons.prepend(action('Hold',()=>{
        t.held = reason;
        document.getElementById('paper-outcome').textContent = t.id+' held. Rules remain active for new alerts.';
        refresh();
      }));
      card.append(node('strong',(t.kind==='PUT'?'CSP · ':'CC · ')+label(t)+' · '+days+' DTE'),node('p',(t.held ? 'Resurfaced after Hold · ' : '')+reason),buttons);
      queue.append(card);
    }
    const released = account.journal.reduce((sum,t)=>sum+(t.kind === 'PUT' && ['Closed','Rolled','Expired'].includes(t.settlement?.type) ? t.strike*100*t.contracts : 0),0);
    const risk = account.net > 0 ? (account.value+account.reserved)/account.net : null;
    const meter = node('meter');
    meter.setAttribute('aria-label','Portfolio risk');
    meter.value = risk ?? 1;
    queue.append(node('span','Portfolio risk '+(risk===null ? 'unavailable' : (risk*100).toFixed(1)+'%')),meter);
    const exposure = new Map(account.holdings.map(h=>[h.ticker,h.price*h.shares]));
    for (const t of account.trades) if (t.kind === 'PUT')
      exposure.set(t.ticker,(exposure.get(t.ticker) ?? 0)+100*t.contracts*t.strike);
    // The exposure breakdown lives on Positions & Risk, so it never pushes the other desk pages down.
    const exposureCard = document.getElementById('paper-risk');
    exposureCard.replaceChildren(node('h2','Exposure'),metricGrid([['Capital deployed',money(account.value+account.reserved)],
      ['Unlocked share lots',account.holdings.reduce((n,h)=>n+h.available,0)],
      ['Active short contracts',account.trades.reduce((n,t)=>n+t.contracts,0)],
      ['Top ticker / net',account.net > 0 ? (100*Math.max(0,...exposure.values())/account.net).toFixed(1)+'%' : '—']]));
    if (released) exposureCard.append(node('span','Released Collateral (gross puts) '+money(released)));
    onRefresh?.(account);
    const now = Date.now();
    if (account.trades.length || account.holdings.length) timer = setTimeout(refresh,Math.min(60000,...account.trades.map(t=>
      markExpiry(t)-now).filter(ms=>ms>0)));
  }
  return {actions,inspect,refresh,reset() { stats.close(); cancel(); clearTimeout(timer); },
    checkDividend(t,current,dividend) {
      if (!has(t) || !usable(t,current)) return;
      paper.snapshot().markMarket({...current,symbol:t.ticker});
      markTrade(t,current,current);
      t.dividend = dividend;
      paper.render();
      render();
    },
    reviewRoll(t,current,row) {
      if (!has(t)) return;
      cancel();
      const alert = alertQuote(t);
      if (!usable(t,current) || !usable(t,row)) return ticket(t,current,row);
      paper.snapshot().markMarket({...current,symbol:t.ticker});
      markTrade(t,current,current);
      paper.render();
      render();
      ticket(t,current,row,alert);
    }};
}
