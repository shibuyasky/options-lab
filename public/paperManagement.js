import {node, money, metricGrid} from './ui.js';
import {calendarDays, CLOCK_SKEW_MS, marketDay, QUOTE_MAX_AGE_MS} from './components/optionMath.js';
import {dividendGuardrail, rollCandidates} from './components/coveredCallPlaybook.js';
import {loadChain} from './components/chainData.js';
import {scanWheelDates, wheelDecision} from './components/wheelSearch.js';

const expiry = r => Math.min(...[r.quoteAt,r.asOf,r.retrievedAt].map(Date.parse)) + QUOTE_MAX_AGE_MS;
const markExpiry = t => t.markUntil ?? (t.asOf && t.retrievedAt ? expiry(t) : Date.parse(t.markAt)+QUOTE_MAX_AGE_MS);
export const freshMark = (t,now=Date.now()) => markExpiry(t)>now && Number.isFinite(t.mark) ? t.mark : null;
const label = r => [r.ticker,r.kind,money(r.strike),r.expiration].join(' · ');
const target = t => money(Math.floor(t.bid*50+1e-8)/100);
export function markTrade(t, row, chain) {
  t.mark = row.ask;
  t.markAt = row.quoteAt;
  t.markUntil = expiry({...chain,quoteAt:row.quoteAt});
  t.latest = {spot:chain.spot,asOf:chain.asOf,retrievedAt:chain.retrievedAt,source:chain.dataSource ?? row.source,bid:row.bid,ask:row.ask,exDividend:row.exDividend ?? chain.exDividend};
}

const etTime=t=>new Date(t).toLocaleString('en-US',{timeZone:'America/New_York'})+' ET';
export function attention(trades, now = Date.now()) {
  const alerts = [];
  for (const t of trades) {
    const days = calendarDays(t.expiration,now);
    const stale = freshMark(t,now) === null;
    const reasons = [];
    let priority = 5;
    function add(rank,text) {
      priority = Math.min(rank,priority);
      reasons.push(text);
    }
    const row = {...t,...t.latest,intrinsic:undefined,ask:t.mark};
    const risk = dividendGuardrail(row,t.dividend ?? row.exDividend,marketDay(now));
    if (days <= 0) add(0,days < 0 ? 'Expired · review settlement' : 'Expires today');
    if (stale) add(2,'Stale quote · last ask '+money(t.mark)+' · '+etTime(t.markAt));
    else {
      if (risk) add(risk.tone === 'bad' ? 1 : 4,'R5 · '+risk.label+' · '+risk.detail);
      if (t.profit && t.mark <= t.bid/2) add(3,'50% profit target reached · Target '+target(t)+' · Ask '+money(t.mark));
    }
    if (t.review && days > 0 && days <= 21) add(4,days+' DTE · inside 21-day review window');
    const reason = reasons.join(' · ');
    if (reason && t.held !== reason) alerts.push({t,days,reason,priority,quote:alertQuote(t)});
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
export function setupManagement(paper,api,active,render,changed) {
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
  function open(title,t) {
    const header = node('header');
    const exit = action('×',cancel);
    exit.className = 'review-close';
    exit.setAttribute('aria-label','Dismiss ticket');
    header.append(exit,node('span',t.source === 'simulated' ? 'Practice model' : 'Reported · Paper only','review-source'),
      node('h2',title),node('p',label(t)));
    dialog.setAttribute('aria-label',title);
    dialog.replaceChildren(header);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  const has = t => active() && paper.snapshot().trades.includes(t);
  function ticket(t,current,next,alert) {
    if (!has(t)) return;
    open(next ? 'Review paper roll' : 'Close paper position',t);
    const qty = t.contracts*100;
    const debit = Math.round(current.ask*qty);
    const message = node('p');
    message.setAttribute('role','status');
    dialog.append(node('h3','Buy to close'),node('p',label(current)+' · Est. debit '+money(debit)));
    if (next) {
      const net = Math.round(next.bid*qty)-debit;
      const delta = next.strike-current.strike;
      const put = t.kind === 'PUT';
      dialog.append(node('h3','Sell to open'),node('p',label(next)+' · Est. credit '+money(Math.round(next.bid*qty))),
        metricGrid([[net >= 0 ? 'Net credit' : 'Net debit',money(Math.abs(net))],
          ['Added DTE',Math.round((Date.parse(next.expiration)-Date.parse(current.expiration))/86400000)],
          ['Strike improvement',money(put ? -delta : delta)],[put ? 'Collateral change' : 'Upside change',money(delta*qty)]]),
        node('p','Rules carried over · '+([t.review && '21 DTE',t.profit && '50% profit'].filter(Boolean).join(' · ') || 'None')));
    }
    const diff = quoteDiff(alert,current,t);
    let reviewed = !diff;
    const valid = () => dialog.open && paper.snapshot().market.get(t.ticker)?.spot === current.spot && has(t) && current.ask === t.mark && current.strike === t.strike && current.expiration === t.expiration &&
      usable(t,current) && (!next || (usable(t,next) && next.spot === current.spot && next.bid > 0 && calendarDays(next.expiration,Date.now()) <= 45));
    const confirm = action(next ? 'Confirm paper roll' : 'Confirm paper close',()=>{
      if (!reviewed || !valid()) return expire();
      const event = paper.close(t.id,current.ask,marketDay(Date.now()),next && {...next,id:'P-'+(paper.snapshot().journal.length+1)});
      if (!event) {
        message.textContent = 'No change. Check available collateral, duplicate contracts and refreshed prices.';
        return;
      }
      cancel();
      changed(t.ticker);
      render();
      document.getElementById('paper-outcome').textContent = t.id+' '+event.type+(event.rolledTo ? ' → '+event.rolledTo : '')+' · Realized '+money(event.pnl);
      queue.focus({preventScroll:true});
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
      const {chains,missing} = await scanWheelDates(first,load,signal);
      if (signal.aborted || !has(t)) return;
      const rows = rate(chains).filter(r=>r.spot === current.spot && usable(t,r));
      // Most relevant first: closest to 30 DTE, then the strike closest to the current one.
      const choices = (t.kind === 'CALL' ? rollCandidates(current,rows).candidates.filter(i=>!i.issues.length).map(i=>i.row) :
        rows.filter(r=>r.expiration > t.expiration && !r.reasons.length && r.bid > 0))
          .sort((a,b)=>Math.abs(a.dte-30)-Math.abs(b.dte-30) || Math.abs(a.strike-t.strike)-Math.abs(b.strike-t.strike));
      status.textContent = (choices.length ? 'Buyback ask '+money(current.ask)+' · Later expirations through 45 DTE' :
        'No later eligible contracts through 45 DTE.')+(missing.length ? ' Some dates unavailable.' : '');
      const items = choices.map((row,i) => {
        const net = Math.round((row.bid-current.ask)*100*t.contracts);
        const item = node('article',undefined,'paper-alert');
        item.hidden = i >= ROLL_LIMIT;
        item.append(node('strong',label(row)),node('p',(net >= 0 ? 'Credit ' : 'Debit ')+money(Math.abs(net))),
          action('Review paper roll',()=>ticket(t,current,row,alert)));
        return item;
      });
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
  function actions(t,quote=alertQuote(t)) {
    const group = node('div',undefined,'paper-actions');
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
    for (const {t,days,reason,quote} of alerts) {
      const card = node('article',undefined,'paper-alert');
      const buttons = actions(t,quote);
      buttons.prepend(action('Hold',()=>{
        t.held = reason;
        document.getElementById('paper-outcome').textContent = t.id+' held. Rules remain active for new alerts.';
        refresh();
      }));
      card.append(node('strong',label(t)+' · '+days+' DTE'),node('p',(t.held ? 'Resurfaced after Hold · ' : '')+reason),buttons);
      queue.append(card);
    }
    const released = account.journal.reduce((sum,t)=>sum+(t.kind === 'PUT' && ['Closed','Rolled'].includes(t.settlement?.type) ? t.strike*100*t.contracts : 0),0);
    const risk = account.net > 0 ? (account.value+account.reserved)/account.net : null;
    const meter = node('meter');
    meter.setAttribute('aria-label','Portfolio risk');
    meter.value = risk ?? 1;
    queue.append(node('span','Portfolio risk '+(risk===null ? 'unavailable' : (risk*100).toFixed(1)+'%')),meter);
    if (released) queue.append(node('span','Released Collateral (gross puts) '+money(released)));
    const now = Date.now();
    if (account.trades.length) timer = setTimeout(refresh,Math.min(60000,...account.trades.map(t=>
      markExpiry(t)-now).filter(ms=>ms>0)));
  }
  return {actions,refresh,reset() { cancel(); clearTimeout(timer); },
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
