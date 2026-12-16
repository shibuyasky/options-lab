import {dataTable, dateLabel, feedback, metricGrid, money, node, number} from './ui.js';

import {createPaperLedger} from './paperLedger.js';

// Every paper account and paper preview starts with exactly $100,000.00 cash.
const PAPER_STARTING_CASH = 100_000;
export function setupPaperWorkspace(onAccount, onSellCall) {
  const filter = document.getElementById('paper-ticker');
  const call = document.getElementById('paper-call');
  const status = document.getElementById('paper-status');
  let ledger = createPaperLedger(PAPER_STARTING_CASH);

  function render() {
    const {holdings,journal,trades,...summary} = ledger.snapshot();
    const selected = holdings.find(h => h.ticker === filter.value);
    onAccount?.(summary);
    const totals = document.getElementById('paper-summary');
    const shares = holdings.reduce((n,h)=>n+h.shares,0);
    const locked = holdings.reduce((n,h)=>n+h.lockedShares,0);
    totals.replaceChildren(metricGrid([
      ['Net liquidity',money(summary.net)], ['Available cash',money(summary.power)],
      ['Equity holdings',money(summary.value)], ['Realized Wheel P&L',money(summary.realized)],
      ['Open option P&L',money(summary.optionPnl)], ['Reserved cash',money(summary.reserved)],
      ['Shares / locked',shares+' / '+locked], ['Sweep-eligible profit',money(summary.sweep)],
    ]));
    if (totals.dataset) {
      totals.dataset.cash = money(summary.cash);
      const meter = document.getElementById('paper-reserve');
      meter.value = summary.cash > 0 ? summary.reserved/summary.cash : 0;
    }
    const results = document.getElementById('paper-results');
    const visible = holdings.filter(h => !filter.value || h.ticker === filter.value);
    results.replaceChildren(dataTable('Portfolio holdings', ['Ticker','Shares','Average cost','Price','Market value','Available calls','Action'],
      visible.map(h => {
        const action = node('button','Sell Covered Call');
        action.type = 'button';
        action.disabled = h.available < 1;
        action.addEventListener('click', () => onSellCall(h.ticker,h.coverBasis));
        return [h.ticker,number(h.shares),money(h.basis),money(h.price),money(h.shares*h.price),number(h.available),action];
      }), {numeric:[1,2,3,4,5]}));
    const rows = journal.filter(t => !filter.value || t.ticker === filter.value);
    if (rows.length) results.append(dataTable('Wheel history', ['Date','Ticker','Activity','Strike','Premium received','Status'],
      rows.map(t => [dateLabel(t.opened),t.ticker,'Sold ' + (t.kind === 'PUT' ? 'cash-secured put' : 'covered call') + ' · ' + t.expiration,
        money(t.strike),money(t.bid*100*t.contracts),t.settlement?.type ?? 'Open']),{numeric:[3,4]}));
    else if (!summary.stockFills.length && !summary.spreads.length) results.append(node('p','No paper trades yet.'));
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
    open(symbol = '') { ledger = createPaperLedger(PAPER_STARTING_CASH); setSymbol(symbol); },
    snapshot() { return ledger.snapshot(); },
    coverLots(ticker, strike, contracts) { return ledger.coverLots(ticker, strike, contracts); },
    spread(draft,preset) {
      if (!ledger.spread(draft,preset)) return false;
      render();
      return true;
    },
    stock(symbol,quantity,price) {
      if (!ledger.stock(symbol,quantity,price)) return false;
      setSymbol(symbol);
      return true;
    },
    record(trade) {
      if (!ledger.record(trade)) return false;
      render();
      return true;
    },
    render,
    close(id,ask,date,replacement) {
      const event = ledger.close(id,ask,date,replacement);
      if (event) render();
      return event;
    },
    assign(id,date) {
      const event = ledger.assign(id,date);
      if (event) setSymbol('');
      return event;
    },
    preview() { onAccount?.(createPaperLedger(PAPER_STARTING_CASH).snapshot()); },
    coveredCallSymbol() { return ledger.snapshot().holdings.find(h => h.available)?.ticker; },
    setSymbol,
  };
}
