import {calendarDays, quotesFresh, CLOCK_SKEW_MS, QUOTE_MAX_AGE_MS} from './components/optionMath.js';
import {money, node, timeLabel, metricGrid} from './ui.js';

export function attentionReasons(t, chain, now = Date.now()) {
  const days = calendarDays(t.expiration, now);
  const reasons = days < 0 ? ['Expired · sync'] : days <= 3 ? [days ? days+' DTE' : 'Expires today'] : [];
  if (days < 0 || chain?.symbol !== t.ticker || chain.expiration !== t.expiration ||
      chain.dataSource !== 'live' || chain.marketState === 'closed' || !quotesFresh(chain, now)) return reasons;
  const {spot} = chain;
  if (spot > 0) {
    const cushion = (t.kind === 'CALL' ? t.strike - spot : spot - t.strike) / spot;
    if (cushion <= .02) reasons.push(cushion <= 0 ? 'ITM / ATM' : 'Within 2%');
  }
  const quote = (t.kind === 'CALL' ? chain.calls : chain.puts)?.find(q => q.strike === t.strike && (q.multiplier ?? 100) === 100);
  const age = now - Date.parse(quote?.quoteAt);
  if (age >= -CLOCK_SKEW_MS && age <= QUOTE_MAX_AGE_MS && quote.ask > 0 && quote.ask >= quote.bid &&
      t.entry > 0 && quote.ask <= t.entry/2) reasons.push(Math.floor(100*(1-quote.ask/t.entry))+'% captured at ask');
  return reasons;
}

export function setupAttention(root, api, inspect) {
  let request, timer, expiry;
  function clear() {
    request?.abort();
    clearTimeout(timer);
    clearTimeout(expiry);
    root.hidden = true;
    root.replaceChildren();
  }
  function update(state) {
    clear();
    if (!state.accounts.length) return;
    const {signal} = request = new AbortController();
    root.hidden = false;
    const queue = node('div', undefined, 'attention-queue');
    const stamp = state.syncedAt ? timeLabel(state.syncedAt) : 'time unknown';
    root.append(node('h2','Needs Attention'),queue,metricGrid([
      ['Capital deployed',money(state.deployed)],['Unlocked share lots',state.lots],
      ['Active short contracts',state.complete ? state.contracts : '—'],
      ['Top ticker / net',state.net > 0 && state.top != null ? (100*state.top/state.net).toFixed(1)+'%' : '—']
    ]),node('small','USD broker snapshot · '+stamp+' · Shares at market value plus gross put collateral. Profit and strike alerts require fresh live quotes.'));
    const key = t => t.ticker+'|'+t.expiration, chains = new Map(), delayed = new Set();
    let shown;
    function render() {
      if (signal.aborted) return;
      clearTimeout(expiry);
      const now = Date.now();
      let deadline = Infinity;
      const alerts = [];
      for (const t of state.shorts) {
        const chain = chains.get(key(t));
        const reasons = attentionReasons(t, chain, now);
        if (chain?.dataSource === 'live') {
          const quote = (t.kind === 'CALL' ? chain.calls : chain.puts)?.find(q=>q.strike===t.strike);
          for (const time of [chain.asOf,chain.retrievedAt,quote?.quoteAt]) {
            const end = Date.parse(time)+QUOTE_MAX_AGE_MS+1;
            if (end>now) deadline = Math.min(deadline,end);
          }
        }
        if (!reasons.length) continue;
        alerts.push([t.ticker+' '+money(t.strike)+' '+t.kind+' · '+t.expiration+' · '+reasons.join(' · ')+' → Stats',t]);
      }
      if (Number.isFinite(deadline)) expiry = setTimeout(render,Math.max(1,deadline-Date.now()));
      // Redraw only when the words change, so a focused alert keeps focus.
      const text = alerts.map(([label])=>label).join('\n');
      if (text === shown) return;
      shown = text;
      queue.replaceChildren(...alerts.map(([label,t])=>{const action=node('button',label);action.onclick=()=>inspect(t);return action;}));
      if (!alerts.length) queue.append(node('span','No active short-option alerts.'));
    }
    render();
    const read = async () => {
      for (const t of new Map(state.shorts.map(t => [key(t),t])).values()) {
        if (signal.aborted) return;
        // Only a live chain can raise a price alert. A delayed one is not asked for again until the next sync.
        if (calendarDays(t.expiration,Date.now()) < 0 || delayed.has(key(t))) continue;
        try {
          const params = new URLSearchParams({symbol:t.ticker,expiration:t.expiration,marketOnly:'true',includeClosed:'true'});
          const chain = await api('market/chain?'+params,'GET',signal);
          chains.set(key(t),chain);
          if (chain.dataSource !== 'live') delayed.add(key(t));
        } catch (error) {
          chains.delete(key(t));
          if (error?.status === 429) { render(); return; }
        }
        render();
      }
    };
    if (state.shorts.length) {
      const poll = async () => {
        if (signal.aborted) return;
        render();
        if (!document.hidden && root.offsetWidth) await read();
        if (!signal.aborted) timer = setTimeout(poll,60000);
      };
      poll();
    }
  }
  return {clear,update};
}
