import {dataTable, dateLabel, feedback, metricGrid, money, node, number} from './ui.js';

import {createPaperLedger} from './paperLedger.js';

// Every paper account and paper preview starts with exactly $100,000.00 cash.
const PAPER_STARTING_CASH = 100_000;
export function setupPaperWorkspace(onAccount, onSellCall) {
  const filter = document.getElementById('paper-ticker');
  const call = document.getElementById('paper-call');
  const status = document.getElementById('paper-status');
  let ledger = createPaperLedger(PAPER_STARTING_CASH);
  // Set only for a signed-in account: its saved trades, and where changes go.
  let saved, onSave;
  function changed() {
    if (onSave) onSave(saved = JSON.parse(JSON.stringify(ledger.save())));
  }

  function render() {
    const {holdings,journal,trades,...summary} = ledger.snapshot();
    const selected = holdings.find(h => h.ticker === filter.value);
    onAccount?.(summary);
    const totals = document.getElementById('paper-summary');
    const shares = holdings.reduce((n,h)=>n+h.shares,0);
    const locked = holdings.reduce((n,h)=>n+h.lockedShares,0);
    // One slim row: the header bar already shows net liquidity, buying power, daily P&L, delta and theta.
    const more = node('details', undefined, 'paper-summary-more');
    more.open = Boolean(totals.querySelector?.('details')?.open);
    more.append(node('summary', 'Details'), metricGrid([
      ['Net liquidity',money(summary.net)], ['Equity holdings',money(summary.value)],
      ['Open option P&L',money(summary.optionPnl)], ['Reserved cash',money(summary.reserved)],
      ['Shares / locked',shares+' / '+locked], ['Sweep-eligible profit',money(summary.sweep)],
    ]));
    totals.replaceChildren(metricGrid([['Available cash',money(summary.power)], ['Realized Wheel P&L',money(summary.realized)]]), more);
    if (totals.dataset) {
      totals.dataset.cash = money(summary.cash);
      const meter = document.getElementById('paper-reserve');
      meter.value = summary.cash > 0 ? summary.reserved/summary.cash : 0;
    }
    const results = document.getElementById('paper-results');
    function order(label,kind,ticker=''){
      const b=node('button',label);
      b.dataset.order=kind;
      b.dataset.ticker=ticker;
      return b;
    }
    if(!holdings.length){
      const box=node('section',undefined,'data-card');
      box.append(node('h2','Open Stock Holdings'),node('p','No shares yet. Buy 100 shares to cover a call.'),order('Go to Trade Desk →','buy'));
      results.replaceChildren(box);
    }else results.replaceChildren(dataTable('Open Stock Holdings',
      ['Ticker','Shares','Avg cost','Last mark','Market value','Free lots','Locked / free','Unrealized P&L','Action'],
      holdings.map(h=>{
        const actions=node('div',undefined,'desk-actions');
        const call=order('Sell Covered Call','call',h.ticker);
        call.disabled=!h.available;
        const sell=order('Sell Shares','sell',h.ticker);
        sell.disabled=h.shares===h.lockedShares;
        actions.append(sell,call);
        return [h.ticker,number(h.shares),money(h.basis),money(h.price),money(h.shares*h.price),number(h.available),
          h.lockedShares+' / '+(h.shares-h.lockedShares),money((h.price-h.basis)*h.shares),actions];
      }),{numeric:[1,2,3,4,5,7]}));
    call.disabled = !selected?.available;
    feedback(status,!holdings.length ? 'Buy stock or assign a paper put to receive shares.' : !selected ? 'Select a ticker or sell a call from a holding.' :
      call.disabled ? 'One contract requires 100 available shares.' : 'Call strike floor ' + money(selected.coverBasis) + ' per share.');
  }
  filter.addEventListener('change',render);
  function setSymbol(symbol) {
    const tickers = new Set(ledger.snapshot().holdings.map(h => h.ticker));
    if (symbol) tickers.add(symbol);
    const all = node('option','All holdings');
    all.value = '';
    filter.replaceChildren(all,...[...tickers].map(t => node('option',t)));
    filter.value = symbol;
    render();
  }
  return {
    open(symbol = '') { ledger = createPaperLedger(PAPER_STARTING_CASH, saved); setSymbol(symbol); },
    clear() { ledger = createPaperLedger(PAPER_STARTING_CASH); changed(); setSymbol(''); },
    /** Keeps this account's trades from now on. `state` is what the server holds, or null for a new account. */
    keep(state, save) {
      if (state) createPaperLedger(PAPER_STARTING_CASH, state);
      saved = state ?? undefined;
      onSave = save;
    },
    /** What a visitor did before creating an account, or null when nothing was traded. */
    activity() {
      const {journal, stockFills, spreads} = ledger.snapshot();
      return journal.length || stockFills.length || spreads.length ? ledger.save() : null;
    },
    changed,
    snapshot() { return ledger.snapshot(); },
    eligibleStrikeFloor(ticker, contracts) { return ledger.eligibleStrikeFloor(ticker, contracts); },
    coverLots(ticker, strike, contracts) { return ledger.coverLots(ticker, strike, contracts); },
    spread(draft,preset) {
      if (!ledger.spread(draft,preset)) return false;
      changed();
      render();
      return true;
    },
    stock(symbol,quantity,price,budget) {
      if (!ledger.stock(symbol,quantity,price,budget)) return false;
      changed();
      setSymbol(symbol);
      return true;
    },
    record(trade) {
      if (!ledger.record(trade)) return false;
      changed();
      render();
      return true;
    },
    render,
    close(id,ask,date,replacement,contracts) {
      const event = ledger.close(id,ask,date,replacement,contracts);
      if (event) { changed(); render(); }
      return event;
    },
    assign(id,date) {
      const event = ledger.assign(id,date);
      if (event) { changed(); setSymbol(''); }
      return event;
    },
    /** `position` is an expired short contract or spread; `price` is the stock's close on expiration day. */
    settle(position,price,date) {
      const event = position.id ? ledger.settle(position.id,price,date) : ledger.settleSpread(position,price,date);
      if (event) { changed(); setSymbol(''); }
      return event;
    },
    preview() { onAccount?.(createPaperLedger(PAPER_STARTING_CASH).snapshot()); },
    coveredCallSymbol() { return ledger.snapshot().holdings.find(h => h.available)?.ticker; },
    setSymbol,
  };
}
