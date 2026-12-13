import {dataTable, dateLabel, feedback, metricGrid, money, node, number} from './ui.js';

// Every paper account and paper preview starts with exactly $100,000.00 cash.
const PAPER_STARTING_CASH = 100_000;
// A fresh paper account holds cash only: no seeded shares, history or Greeks.
// shortcut: no assignment simulation, so covered calls need shares this list never gains; add lots on assignment when needed.
const holdings = [];

export function setupPaperWorkspace(onAccount) {
  const filter = document.getElementById('paper-ticker');
  const call = document.getElementById('paper-call');
  const status = document.getElementById('paper-status');
  filter.append(...holdings.map(({ticker}) => node('option', ticker)));
  let sales = [];
  let outsideHolding;

  function availableCalls(holding, activity = sales) {
    const open = activity.filter(row => row[1] === holding.ticker && row[5]?.kind !== 'PUT').length;
    return Math.floor(holding.shares / 100) - open;
  }
  function accountSummary(activity) {
    const cash = PAPER_STARTING_CASH + activity.reduce((sum, row) => sum + row[4], 0);
    const value = holdings.reduce((sum, h) => sum + h.price * h.shares, 0);
    // Short options are held at their entry credit. Paper has no beta or SPY mark, so traded tickers make Δ a partial estimate.
    let liability = 0, reserved = 0, theta = 0;
    const missingBeta = new Set();
    for (const [,ticker,,,credit,trade] of activity) {
      if (!trade) continue;
      liability += credit;
      if (trade.kind === 'PUT') reserved += trade.strike * 100;
      missingBeta.add(ticker);
      if (Number.isFinite(trade.theta)) theta -= trade.theta * 100;
    }
    return {cash, value, net: cash + value - liability, power: cash - reserved, reserved, pnl: 0, delta: 0, theta, missingBeta: [...missingBeta]};
  }
  function render() {
    const selected = holdings.find(h => h.ticker === filter.value);
    const summary = accountSummary(sales);
    onAccount?.(summary);
    document.getElementById('paper-summary').replaceChildren(metricGrid([
      ['Equity holdings', money(summary.value)], ['Paper cash', money(summary.cash)], ['Holdings', number(holdings.length)],
      ['Reserved cash', money(summary.reserved)], ['Available cash', money(summary.power)],
    ]));
    const rows = sales.filter(row => !filter.value || row[1] === filter.value);
    const results = document.getElementById('paper-results');
    if (filter.value && !selected) {
      results.replaceChildren();
      call.disabled = true;
      feedback(status, 'No paper holdings for ' + filter.value + '.');
      return;
    }
    results.replaceChildren(dataTable('Portfolio holdings', ['Ticker', 'Shares', 'Average cost', 'Price', 'Market value', 'Available calls'],
      (selected ? [selected] : holdings).map(h => [h.ticker, number(h.shares), money(h.basis), money(h.price), money(h.shares * h.price), number(availableCalls(h))]),
      {numeric: [1, 2, 3, 4, 5]}));
    if (rows.length) results.append(dataTable('Wheel history', ['Date', 'Ticker', 'Activity', 'Strike', 'Premium received'],
      rows.map(([date, ticker, action, strike, premium]) => [dateLabel(date), ticker, action, money(strike), money(premium)]), {numeric: [3, 4]}));
    else results.append(node('p', 'No paper trades yet.'));
    call.disabled = !selected || availableCalls(selected) < 1;
    feedback(status, !holdings.length ? 'No paper shares yet. Scan the practice watchlist for cash-secured puts.' :
      !selected ? 'Select a ticker to practice selling a covered call.' : call.disabled
      ? 'One contract requires 100 available shares.' :
      'Scan for a covered call at or above the original ' + money(selected.basis) + ' share cost.');
  }
  filter.addEventListener('change', render);

  function setSymbol(symbol) {
    outsideHolding?.remove();
    if (symbol && !holdings.some(holding => holding.ticker === symbol)) {
      outsideHolding = node('option', symbol);
      filter.append(outsideHolding);
    }
    filter.value = symbol;
    render();
  }
  return {
    open(symbol = '') { sales = []; setSymbol(symbol); },
    snapshot() {
      return {...accountSummary(sales), holdings: holdings.map(h => ({...h, available: availableCalls(h)})),
        trades: sales.map(row => row[5]).filter(Boolean)};
    },
    record(trade) {
      const h = holdings.find(item => item.ticker === trade.ticker);
      if (sales.some(row => row[5]?.id === trade.id) ||
          (trade.kind === 'CALL' ? !h || availableCalls(h) < 1 || trade.strike < h.basis :
            trade.kind !== 'PUT' || accountSummary(sales).power < trade.strike * 100)) return false;
      sales.unshift([trade.opened, trade.ticker, 'Sold ' + (trade.kind === 'PUT' ? 'cash-secured put' : 'covered call') + ' · ' + trade.expiration,
        trade.strike, Math.round(trade.bid * 100), trade]);
      render();
      return true;
    },
    preview() { onAccount?.(accountSummary([])); },
    coveredCallSymbol() { return holdings.find(holding => availableCalls(holding) > 0)?.ticker; },
    setSymbol,
  };
}
