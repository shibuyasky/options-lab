import {strategyLine} from './strategyHeader.js';
import {eventGuard} from '../eventGuard.js';
import {decisionPanel} from '../contractReview.js';
// Stats for one open short option: P&L, fill quality, safety and the next step. Review only: it never places, closes or rolls anything.
import {chainContract, quoteBadge} from '../csp.js';
import {accountLabel} from '../formatters.js';
import {dateLabel, money, node} from '../ui.js';
import {loadChain} from './chainData.js';
import {calendarDays, marketDay, probOtm, quotesFresh, CLOCK_SKEW_MS, PROB_OTM_NOTE, QUOTE_MAX_AGE_MS} from './optionMath.js';
import {earlyExit} from '../lib/earlyExit.js';
import {rollCards} from './cockpit.js';
import {priceNegotiator, signedMoney} from './priceNegotiator.js';
import {limitMetrics, negotiate, rollCredit} from './spreadNegotiator.js';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const pct = value => finite(value) ? value.toFixed(2) + '%' : '—';
const cents = value => Math.round(value * 100);

/** Reads "FIGR:2026-12-24:29:C:0.45" (contracts may follow), or returns null. */
export function parseInspect(text) {
  const match = /^([A-Z][A-Z0-9.-]{0,14}):(\d{4}-\d{2}-\d{2}):(\d{1,5}(?:\.\d{1,3})?):([CP]):(\d{1,4}(?:\.\d{1,2})?)(?::(\d{1,3}))?$/.exec(String(text ?? '').trim().toUpperCase());
  if (!match) return null;
  const [, ticker, expiration, strike, side, entry, contracts] = match, day = new Date(expiration);
  if (!(Number(strike) > 0) || !(Number(entry) > 0) || contracts && !(Number(contracts) > 0) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== expiration) return null;
  return {ticker, expiration, strike: Number(strike), kind: side === 'C' ? 'CALL' : 'PUT', entry: Number(entry), contracts: Number(contracts ?? 1), source: 'manual'};
}

/**
 * The synced short option matching a contract: {trade, basis}. Without accountId, the same contract in several accounts is added up.
 * Basis is the average cost of the shares in the accounts that hold the option. With no match it is used only when one account owns the stock.
 */
export function syncedTrade(accounts, {ticker, kind, strike, expiration, accountId}) {
  const searched = accounts.filter(item => !accountId || item.account_id === accountId);
  const short = p => p.kind === 'option' && p.ticker === ticker && p.putCall?.toUpperCase() === kind && Number(p.strike) === strike && p.expiration === expiration &&
    Number(p.quantity) < 0 && p.currency === 'USD' && Number(p.multiplier) === 100;
  const shares = item => item.positions.filter(p => p.kind === 'equity' && p.ticker === ticker && p.currency === 'USD' && Number(p.quantity) > 0);
  const average = lots => {
    const total = lots.reduce((sum, p) => sum + Math.abs(Number(p.quantity)), 0);
    return lots.length && lots.every(p => Math.abs(Number(p.averageCost)) > 0) ? lots.reduce((sum, p) => sum + Math.abs(Number(p.averageCost) * Number(p.quantity)), 0) / total : null;
  };
  const holders = searched.filter(item => item.positions.some(short)), legs = holders.flatMap(item => item.positions.filter(short));
  const owners = holders.length ? holders : searched.filter(item => shares(item).length), entry = average(legs);
  return {basis: holders.length || owners.length === 1 ? average(owners.flatMap(shares)) : null,
    trade: legs.length ? {contracts: legs.reduce((sum, p) => sum - Number(p.quantity), 0), account: holders.length > 1 ? holders.length + ' accounts' : accountLabel(holders[0].account), ...(entry ? {entry} : {})} : null};
}

/** The quote saved when a sync first saw today's sale, or {} unless it covers exactly the contracts held. */
export function nearFill(quotes, {ticker, kind, strike, expiration, accountId, contracts}) {
  const sales = (quotes ?? []).filter(q => q.ticker === ticker && q.kind === kind && q.strike === strike && q.expiration === expiration && (!accountId || q.accountId === accountId));
  const total = sales.reduce((sum, q) => sum + q.contracts, 0), mean = side => sales.reduce((sum, q) => sum + q[side] * q.contracts, 0) / total;
  return total > 0 && total === contracts ? {fillBid: mean('bid'), fillAsk: mean('ask'), fillAt: sales.map(q => q.at).sort().at(-1)} : {};
}

/**
 * trade: {kind, strike, expiration, contracts, entry per share, basis, fillBid, fillAsk}; quote: {bid, ask, spot, delta, deltaSource} or null.
 * Dollars cover all contracts. Anything that needs a missing input is null, never zero.
 */
export function tradeStats(trade, quote, now = Date.now()) {
  const {kind, strike, entry, contracts = 1, basis = null} = trade, call = kind === 'CALL', sold = finite(entry) && entry > 0;
  const {bid, ask, spot, delta} = quote ?? {}, quoted = finite(bid) && finite(ask) && bid >= 0 && ask > 0 && ask >= bid, dte = calendarDays(trade.expiration, now);
  const mark = quoted ? (bid + ask) / 2 : null, total = sold ? cents(entry) * contracts : null;
  const pnlAt = price => sold && finite(price) ? Math.round((entry - price) * 10000) / 100 * contracts : null;
  const worth = sold ? limitMetrics(entry, {kind, spot, strike, avgCostBasis: basis, dte, contracts, bid, ask}) : null;
  const cushion = finite(spot) && spot > 0 ? (call ? strike - spot : spot - strike) : null;
  // The quote at the fill is the fair comparison. Without it, today's quote is used and labelled as such.
  const atFill = finite(trade.fillBid) && finite(trade.fillAsk) && trade.fillAsk >= trade.fillBid;
  const [low, high] = atFill ? [trade.fillBid, trade.fillAsk] : quoted ? [bid, ask] : [null, null];
  const openPnl = pnlAt(mark), captured = openPnl === null ? null : 100 * openPnl / total, absDelta = finite(delta) ? Math.abs(delta) : null;
  const stats = {
    dte, entryCredit: total, mark, openPnl, pnlAtAsk: quoted ? pnlAt(ask) : null, pctCaptured: captured,
    cushion, cushionPct: cushion === null ? null : 100 * cushion / spot, delta: finite(delta) ? delta : null,
    deltaEstimated: quote?.deltaSource === 'estimated_bs' || quote?.deltaSource === 'modeled', probOtm: quote ? probOtm({kind, spot, strike, iv: quote.iv, dte, delta}) : null,
    termReturnPct: worth?.termReturnPct ?? null, monthlyPct: worth?.monthlyPct ?? null, breakeven: worth?.breakeven ?? null, maxProfit: worth?.maxProfit ?? null,
    basisSource: worth?.basisSource ?? null, pnlAt,
    edge: sold && low !== null ? {atFill, bid: low, ask: high, vsBid: Math.round((entry - low) * 10000) / 100 * contracts,
      vsBidPct: low > 0 ? 100*(entry-low)/low : null,
      vsMid: Math.round((entry - (low + high) / 2) * 10000) / 100 * contracts, position: high > low ? 100 * (entry - low) / (high - low) : null} : null,
  };
  const testing = cushion !== null && (cushion <= 0 || stats.cushionPct < 2) || absDelta !== null && absDelta >= .45;
  stats.next = dte < 0 ? {key: 'expired', label: 'Expired', tone: 'warning', text: 'This contract has expired. Sync your broker to see the outcome.'} :
    testing ? {key: 'roll', label: 'Testing Strike — Consider Roll', tone: 'warning', text: (cushion <= 0 ? 'The stock is past your strike, so assignment is likely. ' : 'The stock is close to your strike. ') +
      (call ? 'Compare rolling up and out for a net credit with letting the shares go at ' + money(strike) + '.' : 'Compare rolling down and out for a net credit with buying the shares at ' + money(strike) + '.')} :
      captured !== null && captured >= 50 ? {key: 'profit', label: 'Take-Profit Window', tone: 'positive', text: 'You have kept ' + captured.toFixed(0) + '% of the credit. Closing now frees the ' + (call ? 'shares' : 'cash') + ' for the next sale.'} :
        captured === null ? {key: 'unknown', label: 'Quote needed', tone: '', text: 'A current bid and ask are needed before suggesting a next step.'} :
          {key: 'track', label: 'On Track', tone: 'positive', text: 'Nothing to do yet. Look again at 50% profit (buy back at ' + money(entry / 2) + ' or less)' + (dte > 21 ? ' or at 21 days to expiration.' : '.')};
  return stats;
}

export function rollMetrics(trade, next, spot, netPrice) {
  const call = trade.kind === 'CALL';
  const days = (Date.parse(next.expiration)-Date.parse(trade.expiration))/86400000;
  const capital = call ? spot : next.strike;
  return {added:days, improvement:(call ? 1 : -1)*(next.strike-trade.strike),
    annualized:days > 0 && capital > 0 && finite(netPrice) ? netPrice*36500/(capital*days) : null};
}

function currentMarket(chain,row,now) {
  if (!chain.provider || !row) return false;
  const age = now-Date.parse(row.quoteAt);
  return chain.dataSource === 'live' && chain.marketState !== 'closed' && quotesFresh(chain,now) &&
    age >= -CLOCK_SKEW_MS && age <= QUOTE_MAX_AGE_MS;
}

/** Later expirations at the same strike or better, best target credit first. Each needs a bid and |delta| at most 0.40. */
export function rollChoices(trade, current, chains, now = Date.now()) {
  const call = trade.kind === 'CALL';
  return chains.flatMap(chain => (call ? chain.calls : chain.puts).filter(row => currentMarket(chain,row,now) && row.expiration > trade.expiration && (!call || !(trade.basis > 0) || row.strike >= trade.basis) && (call ? row.strike >= trade.strike && row.strike > chain.spot : row.strike <= trade.strike && row.strike < chain.spot) &&
    (row.multiplier ?? 100) === 100 && !row.researchOnly && !['modeled','estimated_bs'].includes(row.deltaSource) && finite(row.delta) && (call ? row.delta > 0 : row.delta < 0) && Math.abs(row.delta) <= .4).map(row => ({row, spot:chain.spot, dte: calendarDays(row.expiration, now), credit: rollCredit(current, row)})))
    .filter(choice => choice.credit && choice.dte > 0).sort((a, b) => b.credit.target - a.credit.target || a.dte - b.dte).slice(0, 4);
}

/**
 * lookup(trade) returns what the last broker sync knows about the contract, or null. openChart(trade, lines) draws the lines.
 * sync() refreshes the broker and may be absent when none is connected.
 */
export function createTradeStats({api, account, paper, lookup = () => null, openChart, sync, canSync = () => false}) {
  const dialog = node('dialog', undefined, 'contract-review trade-stats');
  dialog.setAttribute('aria-label', paper ? 'Paper trade stats' : 'Live trade stats');
  document.body.append(dialog);
  let request, trade = null;
  // The close event arrives late: another trade may already be open by then.
  dialog.onclose = () => { if (!dialog.open) { request?.abort(); dialog.replaceChildren(); } };
  dialog.onclick = event => { if (event.target === dialog) dialog.close(); };
  const button = (text, run, css) => { const b = node('button', text, css); b.type = 'button'; b.onclick = run; return b; };
  const badge = (text, tone = '') => { const b = node('span', text, 'badge'); b.dataset.tone = tone; return b; };

  function card(title, items, ...extra) {
    const section = node('section', undefined, 'scan-review-card'), list = node('dl', undefined, 'review-metrics');
    for (const [label, value, key, tone, help] of items) {
      const pair = node('div'), dd = node('dd', value);
      if (key) dd.dataset.stat = key;
      if (tone) dd.dataset.sign = tone;
      if (help) pair.title = help;
      pair.append(node('dt', label), dd);
      list.append(pair);
    }
    section.append(node('h3', title), ...(items.length ? [list] : []), ...extra);
    return section;
  }
  function frame(title, subtitle, ...badges) {
    const header = node('header'), close = button('×', () => dialog.close(), 'review-close');
    close.setAttribute('aria-label', 'Close trade stats');
    const line = node('div', undefined, 'trade-stats-badges');
    line.append(...badges);
    header.append(close, line, node('h2', title), node('p', subtitle));
    return header;
  }

  function captureBar(value) {
    const bar = node('div', undefined, 'capture-bar'), fill = node('i'), scale = node('div', undefined, 'capture-scale');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', value === null ? 'Profit captured unknown' : value.toFixed(0) + '% of max profit captured. Take-profit zones start at 50% and 75%.');
    fill.style.width = Math.max(0, Math.min(100, value ?? 0)) + '%';
    bar.dataset.zone = value >= 75 ? '75' : value >= 50 ? '50' : '';
    bar.append(fill);
    scale.append(...['0%', '50%', '75%', '100%'].map(text => node('span', text)));
    const box = node('div');
    box.append(bar, scale);
    return box;
  }

  async function showRolls(box, chain, row, signal) {
    box.replaceChildren(node('p', 'Comparing later expirations…'));
    if (!currentMarket(chain,row,Date.now())) return box.replaceChildren(node('p','No later strike verified. Rolls require fresh broker quotes and reported delta.'));
    const later = chain.expirations.filter(e => e.date > trade.expiration), window = later.filter(e => { const days = calendarDays(e.date, Date.now()), added = days - calendarDays(trade.expiration, Date.now()); return days >= 21 && days <= 45 || added >= 7 && added <= 21; });
    const dates = (window.length ? window : later).slice(0, 3);
    const loaded = (await Promise.allSettled(dates.map(e => loadChain({api, signal, mode: 'live', symbol: trade.ticker, expiration: e.date})))).flatMap(r => r.status === 'fulfilled' ? [r.value] : []);
    if (signal.aborted) return;
    const choices = currentMarket(chain,row,Date.now()) ? rollChoices(trade, row,
      loaded.filter(c => c.provider === chain.provider && c.dataSource === chain.dataSource)) : [];
    // Live never knows which share lots cover a call, so its safe strike cannot be set: the cards say so. Review only, no ticket.
    const side = trade.kind === 'CALL' ? 'calls' : 'puts';
    const cards = rollCards({kind:trade.kind, ticker:trade.ticker, strike:trade.strike, expiration:trade.expiration, contracts:trade.contracts, entryCredit:trade.entry, ask:row.ask,
      dte:calendarDays(trade.expiration, Date.now())}, loaded.flatMap(c => c[side].filter(r => !r.researchOnly && (r.multiplier ?? 100) === 100 && !['modeled','estimated_bs'].includes(r.deltaSource))
      .map(r => ({...r, dte:calendarDays(r.expiration, Date.now()), fresh:c.provider === chain.provider && currentMarket(c,r,Date.now())}))), {spot:chain.spot});
    if (!choices.length) return box.replaceChildren(...(loaded.length ? [cards] : []), node('p', loaded.length ? 'No later strike verified. Rolls require fresh broker quotes, reported |Δ| ≤ 0.40 and a safe strike.' : 'Later expirations could not be loaded. Try again shortly.'));
    const list = node('ul', undefined, 'roll-list');
    for (const {row: next, spot, dte, credit} of choices) {
      const item = node('li'), net = credit.target * 100 * trade.contracts, natural = credit.natural * 100 * trade.contracts;
      item.append(strategyLine(trade,null,'roll',net),node('strong', money(next.strike) + (trade.kind === 'CALL' ? ' call · ' : ' put · ') + dateLabel(next.expiration) + ' · ' + dte + ' DTE'),
        node('span', (net >= 0 ? 'Net credit ' : 'Net debit ') + money(Math.abs(net)) + ' at target prices · ' + signedMoney(natural) + ' at bid and ask'));
      const {added,improvement,annualized} = rollMetrics(trade,next,spot,credit.target);
      const closePrice = negotiate({...row,side:'buy_to_close'}).target;
      const openPrice = negotiate(next).target;
      const proposal = {...next,kind:trade.kind,ticker:trade.ticker,contracts:trade.contracts,spot,calendar:trade.calendar};
      item.append(node('span','BTC '+money(closePrice)+' · STO '+money(openPrice)+' · +'+added+' DTE · Strike improvement '+money(improvement)+' · Annualized roll yield '+pct(annualized)),
        eventGuard(proposal));
      const state = account?.();
      const held = state?.shorts.find(t=>t.ticker===trade.ticker && t.expiration===trade.expiration && t.kind===trade.kind &&
        t.strike===trade.strike && t.accountId===trade.accountId && t.contracts===trade.contracts);
      if (held) item.append(decisionPanel(proposal,state,dte,{limit:openPrice,basis:trade.basis,closing:{trade:held,price:closePrice}}));
      list.append(item);
    }
    const stamps = [chain,...loaded.filter(c=>choices.some(choice=>choice.row.expiration===c.expiration))].flatMap(c=>[c.asOf,c.retrievedAt]);
    const deadline = Math.min(...[...stamps,row.quoteAt,...choices.map(c=>c.row.quoteAt)].map(Date.parse))+QUOTE_MAX_AGE_MS;
    const expiry = setTimeout(()=>box.replaceChildren(node('p','Roll quotes expired. Refresh before comparing.')),Math.max(0,deadline-Date.now()));
    signal.addEventListener('abort',()=>clearTimeout(expiry),{once:true});
    box.replaceChildren(cards, list, node('p', 'Buys back at the ask side and sells at the bid side, each at its negotiated target. Review only: nothing is ordered.'));
  }

  function render(chain, row, failure, signal) {
    const quote = row ? {...row, spot: chain.spot} : null, s = tradeStats(trade, quote), call = trade.kind === 'CALL';
    if (s.next.key === 'profit' && ((!paper && !currentMarket(chain,row,Date.now())) || !(row.ask <= trade.entry/2))) {
      s.next = {label:'Check buyback ask',tone:'warning',text:'The midpoint is indicative. A profit alert requires a fresh live ask at or below half the entry credit.'};
    }
    const source = paper ? badge('Paper position · simulated fill','warning') : trade.source === 'synced' ? badge('Synced position', 'positive') : badge(trade.source === 'manual' ? 'Manual / Unsynced Preview' : 'Not in the latest sync', 'warning');
    const feed = row ? quoteBadge({...chainContract(chain, row, trade.kind), lastClose: chain.marketState === 'closed' || chain.dataSource === 'close'}) : null;
    const quoteChip = feed ? badge(feed.text, feed.tone) : badge('No current quote', 'warning');
    if (feed) quoteChip.title = feed.title;
    const header = frame(trade.ticker + ' ' + money(trade.strike) + (call ? ' Call' : ' Put'), dateLabel(trade.expiration) + ' · ' + trade.contracts + (trade.contracts === 1 ? ' contract' : ' contracts') +
      (trade.account ? ' · ' + trade.account : ''), source, quoteChip);

    const closure = price => strategyLine(trade,null,'buy_to_close',finite(price) ? -price*100*trade.contracts : null);
    let side = closure(row?.ask);
    header.querySelector('.review-close').after(side);
    const sign = value => value === null ? '' : value < 0 ? 'negative' : 'positive';
    const pnl = card(paper ? 'Paper P&L & Profit Capture' : 'Live P&L & Profit Capture', [['Entry credit', money(s.entryCredit), 'entry'], ['Current mark (mid)', s.mark === null ? '—' : money(s.mark) + ' / sh', 'mark'],
      ['Open P&L', s.openPnl === null ? '—' : signedMoney(s.openPnl), 'pnl', sign(s.openPnl), 'At the midpoint. Before fees.'], ['If closed at the ask', s.pnlAtAsk === null ? '—' : signedMoney(s.pnlAtAsk), 'pnl-ask', sign(s.pnlAtAsk)],
      ['Profit captured', s.pctCaptured === null ? '—' : s.pctCaptured.toFixed(1) + '%', 'captured']], captureBar(s.pctCaptured));
    const footer = node('footer',undefined,'ticket-footer');
    if (row) {
      const buyback = priceNegotiator({...row, ticker:trade.ticker, expiration:trade.expiration, spot: chain.spot, strike: trade.strike, kind: trade.kind, side: 'buy_to_close', contracts: trade.contracts}, {
      onPrice(price) { const next = closure(price); side.replaceWith(next); side = next; },
      extra: price => [['P&L at this price', s.entryCredit === null ? '—' : signedMoney(s.pnlAt(price)), 'pnl-limit'], ['Profit kept', s.entryCredit === null ? '—' : (100 * s.pnlAt(price) / s.entryCredit).toFixed(0) + '%', 'kept']]});
      const initial = closure(buyback.price);
      side.replaceWith(initial);
      side = initial;
      pnl.append(buyback.root);
      if (buyback.copy) footer.append(buyback.copy);
    }
    if (failure) pnl.append(node('p', failure, 'scan-warning'));

    const e = s.edge, edge = card('Negotiation & Execution Edge', e ? [['Your fill', money(trade.entry) + ' / sh', 'fill'], [e.atFill ? trade.fillAt ? 'Quote near your fill' : 'Quote at your fill' : 'Quote now', money(e.bid) + ' – ' + money(e.ask), 'fill-quote'],
      ['Price improvement vs bid', signedMoney(e.vsBid), 'edge-bid', sign(e.vsBid)], ['Improvement %', pct(e.vsBidPct), 'edge-pct'], ['Versus midpoint', signedMoney(e.vsMid), 'edge-mid', sign(e.vsMid)]] : [['Your fill', finite(trade.entry) ? money(trade.entry) + ' / sh' : '—', 'fill']],
    node('p', !e ? 'A quote and your fill price are needed to measure this.' : e.atFill ? trade.fillAt ? 'Measured against the quote of ' + new Date(trade.fillAt).toLocaleString('en-US', {timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short'}) + ' ET, when a sync first saw this sale. It includes any price move between the two.' : 'Measured against the quote at the time you sold.' : 'Your broker does not send the quote from the moment you sold, so this compares your fill with the quote now. It also includes any price move since.'));

    const safety = card('Safety, Greeks & Outcome', [['Stock price', money(quote?.spot), 'spot'], ['OTM cushion', s.cushion === null ? '—' : signedMoney(s.cushion) + ' (' + s.cushionPct.toFixed(1) + '%)', 'cushion', sign(s.cushion)],
      ['Days left', finite(s.dte) ? String(s.dte) : '—', 'dte'], [s.deltaEstimated ? 'Est. Δ' : 'Delta', s.delta === null ? '—' : s.delta.toFixed(2), 'delta', '', s.deltaEstimated ? 'The feed sends no Greeks. Black-Scholes from its implied volatility.' : ''],
      ['Est. prob. OTM', s.probOtm === null ? '—' : s.probOtm.toFixed(0) + '%', 'prob', '', PROB_OTM_NOTE], ['Term return', pct(s.termReturnPct), 'term'],
      ['30-day pace', pct(s.monthlyPct), 'pace', '', 'Your credit scaled from the days left today, because the fill date may be unknown.'], ['Effective breakeven', money(s.breakeven), 'breakeven'],
      [call ? 'Max total profit if called away' : 'Max total profit', money(s.maxProfit), 'max-profit']],
    ...(call && s.basisSource ? [node('p', 'Breakeven and max profit use ' + (s.basisSource === 'average cost' ? 'your average cost of ' + money(trade.basis) : 'today’s price, because no single share cost is synced') + '.')] : []));

    safety.append(eventGuard({...trade,spot:quote?.spot,bid:row?.bid,exDividend:chain?.exDividend}));
    // Paper reads its fresh ask; Live only a current market ask. Brokers send no open date, so Live velocity stays "—".
    const advice = earlyExit({kind:trade.kind,strike:trade.strike,entry:trade.entry,contracts:trade.contracts,expiration:trade.expiration,today:marketDay(Date.now()),
      opened:paper ? trade.opened : null,priorMark:paper?.prior(trade.position),buyback:row && (paper || currentMarket(chain,row,Date.now())) ? row.ask : null,riskBasis:call ? quote?.spot : trade.strike});
    const velocity = card('Early Exit & Profit Velocity', [['Velocity pace', advice?.velocityRatio == null ? '—' : advice.velocityRatio.toFixed(1) + '×', 'velocity'],
      ['Remaining 30d yield', advice ? pct(advice.remainingPace30d) : '—', 'remaining-pace'], ['Entry 30d pace', pct(advice?.entryPace30d ?? null), 'entry-pace']],
      ...(advice?.signal ? [badge(advice.signal === 'PRICE_SHOCK_EXIT' ? 'Price Shock' : 'Fast Profit', 'positive'),
        node('p','Captured '+advice.profitCapturedPct.toFixed(0)+'% in '+(advice.rawDaysHeld < 1 ? '<1' : advice.rawDaysHeld)+'d ('+advice.velocityRatio.toFixed(1)+'× pace) · Holding pays '+
          advice.remainingPace30d.toFixed(1)+'%/30d vs. '+advice.entryPace30d.toFixed(1)+'%/30d entry'), node('p', advice.reason, 'exit-reason')] : []));
    velocity.classList.add('exit-card');
    if (advice?.signal) velocity.dataset.signal = advice.signal;
    const rolls = node('div', undefined, 'trade-rolls'), next = card('Next Step', [], badge(s.next.label, s.next.tone), node('p', s.next.text), rolls);
    next.querySelector('.badge').dataset.stat = 'guidance';
    const actions = node('div', undefined, 'trade-stats-actions');
    if (openChart) actions.append(button('Open Chart (Strike & Breakeven Lines)', () => {
      const lines = [{price: trade.strike, title: (call ? 'CC ' : 'CSP ') + trade.strike}, ...(s.breakeven === null ? [] : [{price: s.breakeven, title: 'BE'}])];
      if (trade.basis > 0) lines.push({price:trade.basis,title:'Avg cost'});
      dialog.close();
      openChart(trade.ticker, lines);
    }));
    if (paper) {
      const manage = mode => { dialog.close(); paper.manage(trade.position,mode); };
      actions.append(button('Preview Roll',()=>manage('Compare rolls')));
      footer.prepend(button('Close position',()=>manage('Close'),'button-primary'));
      if (advice?.signal) velocity.append(button('Close Position (BTC)',()=>manage('Close'),'button-primary'),button('Preview Roll',()=>manage('Compare rolls')));
      dialog.replaceChildren(header,pnl,velocity,edge,safety,next,actions,node('p','Practice only · Both legs of a roll require Paper confirmation.'),footer);
      dialog.dataset.state='ready';
      return;
    }
    const roll = button('Preview Roll Candidates', () => { roll.disabled = true; void showRolls(rolls, chain, row, signal).finally(() => { roll.disabled = false; }); });
    roll.disabled = !row || s.dte < 0;
    if (roll.disabled) roll.title = 'Needs a current quote for this contract.';
    const refresh = button(canSync() ? 'Sync / Refresh Broker' : 'Refresh quote', async () => {
      refresh.disabled = true;
      refresh.textContent = canSync() ? 'Syncing…' : 'Refreshing…';
      if (canSync()) await sync();
      if (dialog.open) void open(trade);
    });
    actions.append(roll, refresh, button('Inspect Any Trade', () => form(trade)));
    if (advice?.signal) velocity.append(badge('Review Only · Copy Order','warning'),button('Close Position (BTC)',()=>pnl.querySelector('.negotiator')?.scrollIntoView({block:'center'})),
      button('Preview Roll',()=>roll.click()));
    const review = button('Review Only (Live)',null,'button-primary');
    review.disabled = true;
    footer.prepend(review);
    const note = node('p', 'Review only. Options Lab never sends an order to your broker.', 'trade-stats-note');
    const top = dialog.scrollTop;
    dialog.replaceChildren(header, pnl, velocity, edge, safety, next, actions, note, footer);
    dialog.scrollTop = top;
    dialog.dataset.state = 'ready';
    if (trade.previewRoll) { roll.click(); next.scrollIntoView({block:'start'}); }
  }

  async function open(input) {
    request?.abort();
    request = new AbortController();
    const {signal} = request, known = lookup(input);
    // A typed trade stays what the user typed. The broker only confirms it and supplies the share cost.
    trade = {...input, ...(known?.trade ?? {}), entry: input.source === 'manual' ? input.entry : known?.trade?.entry ?? input.entry ?? null,
      contracts: input.source === 'manual' ? input.contracts : known?.trade?.contracts ?? input.contracts ?? 1, basis: known?.basis ?? input.basis ?? null,
      source: known?.trade ? 'synced' : input.source === 'manual' ? 'manual' : 'unmatched'};
    dialog.dataset.state = 'loading';
    if (!dialog.open) { dialog.replaceChildren(frame(trade.ticker, 'Loading the current quote…')); dialog.showModal(); dialog.scrollTop = 0; }
    if (paper) {
      const t = input.position;
      const mark = paper.mark(t);
      const quote = mark == null ? null : {...t,...t.latest,bid:t.latest?.bid ?? t.quotedBid ?? t.bid,ask:mark,quoteAt:t.markAt};
      render(quote && {...quote,symbol:t.ticker,dataSource:t.source},quote,quote ? '' : 'Stale quote · refresh the Paper scan to update this mark.',signal);
      return;
    }
    let chain = null, row = null, failure = '';
    try {
      const [loaded, overview, ledger] = await Promise.all([
        loadChain({api, signal, mode:'live',symbol:trade.ticker,expiration:trade.expiration}),
        api('market/overview?includeClosed=true&symbols='+encodeURIComponent(trade.ticker),'GET',signal).catch(()=>null),
        known?.trade && trade.source === 'synced' ? api('wheel','GET',signal).catch(()=>null) : null
      ]);
      if (signal.aborted) return;
      chain = loaded;
      Object.assign(trade, {fillBid:undefined,fillAsk:undefined,fillAt:undefined}, nearFill(ledger?.data?.fillQuotes, trade));
      trade.calendar = overview?.quotes?.[0]?.earnings;
      row = (trade.kind === 'CALL' ? chain.calls : chain.puts).find(r => r.strike === trade.strike) ?? null;
      if (!row) failure = 'The feed does not list this strike, so live values are unavailable.';
    } catch (error) {
      if (signal.aborted) return;
      failure = error.status === 401 ? 'Sign in to load the current quote.' : 'Current quote unavailable: ' + error.message;
    }
    if (!signal.aborted && dialog.open) render(chain, row, failure, signal);
  }

  /** Fallback for a trade the broker has not synced yet. */
  function form(values = null) {
    request?.abort();
    const header = frame('Inspect any trade', 'Type a short option you sold. It stays in this window and is not saved.', badge('Manual / Unsynced Preview', 'warning'));
    const box = node('form', undefined, 'trade-stats-form'), field = (label, name, input) => { const wrap = node('label', label); input.name = name; input.required = true; wrap.append(input); box.append(wrap); return input; };
    const input = attributes => Object.assign(node('input'), attributes);
    field('Ticker', 'ticker', input({value: values?.ticker ?? '', maxLength: 15, autocomplete: 'off'}));
    field('Expiration', 'expiration', input({type: 'date', value: values?.expiration ?? ''}));
    field('Strike', 'strike', input({type: 'number', min: .01, step: 'any', value: values?.strike ?? ''}));
    const kind = field('Type', 'kind', node('select'));
    kind.append(new Option('Covered call', 'C'), new Option('Cash-secured put', 'P'));
    if (values?.kind === 'PUT') kind.value = 'P';
    field('Credit per share', 'entry', input({type: 'number', min: .01, step: .01, value: values?.entry ?? ''}));
    field('Contracts', 'contracts', input({type: 'number', min: 1, max: 999, step: 1, value: values?.contracts ?? 1}));
    const message = node('p', undefined, 'scan-warning');
    message.setAttribute('role', 'alert');
    const submit = node('button', 'Show stats', 'button-primary');
    box.append(submit, message);
    box.onsubmit = event => {
      event.preventDefault();
      const get = name => box.elements.namedItem(name).value.trim(), parsed = parseInspect([get('ticker'), get('expiration'), Number(get('strike')), get('kind'), get('entry'), get('contracts')].join(':'));
      if (!parsed) { message.textContent = 'Check the ticker, date, strike and credit.'; return; }
      dialog.close();
      void open(parsed);
    };
    dialog.dataset.state = 'form';
    dialog.replaceChildren(header, box);
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  return {open, form, close() { if (dialog.open) dialog.close(); }};
}
