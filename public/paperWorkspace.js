import {dataTable, dateLabel, feedback, metricGrid, money, node, number} from './ui.js';

// Every paper account and paper preview starts with exactly $100,000.00 cash.
const PAPER_STARTING_CASH = 100_000;
// Frozen sample prices and per-share premiums for the January 15, 2027 calls.
const holdings = [
  {ticker: 'COIN', shares: 100, basis: 225, price: 238.40, strike: 250, premium: 6.20},
  {ticker: 'NVDA', shares: 200, basis: 142, price: 158.75, strike: 165, premium: 3.45},
  {ticker: 'AAPL', shares: 100, basis: 215, price: 231.18, strike: 240, premium: 2.10},
  {ticker: 'SPY', shares: 40, basis: 565, price: 594.36, strike: 610, premium: 4.10},
  {ticker: 'TSLA', shares: 100, basis: 318, price: 335.72, strike: 350, premium: 8.35},
];
const history = [
  ['2026-12-04', 'COIN', 'Sold covered call', 250, 620],
  ['2026-11-27', 'AAPL', 'Covered call expired', 245, 0],
  ['2026-11-20', 'COIN', 'Assigned 100 shares on short put', 225, 0],
  ['2026-11-06', 'AAPL', 'Sold covered call', 245, 155],
  ['2026-10-30', 'COIN', 'Sold cash-secured put', 225, 405],
];

// Sample previous closes and risk marks for the frozen paper account.
const riskMarks = {
  COIN: {close: 242.48, beta: 2.8, callDelta: .36, callTheta: .14},
  NVDA: {close: 155.91, beta: 1.7, callDelta: .41, callTheta: .09},
  AAPL: {close: 230.35, beta: 1.1, callDelta: .31, callTheta: .05},
  SPY: {close: 591.52, beta: 1, callDelta: .33, callTheta: .10},
  TSLA: {close: 339.94, beta: 2.1, callDelta: .41, callTheta: .19},
};

export function setupPaperWorkspace(onAccount) {
  const filter = document.getElementById('paper-ticker');
  const call = document.getElementById('paper-call');
  const status = document.getElementById('paper-status');
  filter.append(...holdings.map(({ticker}) => node('option', ticker)));
  let sales = [];
  let outsideHolding;

  function availableCalls(holding, activity = sales) {
    const open = (holding.ticker === 'COIN' ? 1 : 0) + activity.filter(row => row[1] === holding.ticker && row[5]?.kind !== 'PUT').length;
    return Math.floor(holding.shares / 100) - open;
  }
  function accountSummary(activity) {
    const cash = PAPER_STARTING_CASH + activity.reduce((sum, row) => sum + row[4], 0);
    const value = holdings.reduce((sum, h) => sum + h.price * h.shares, 0);
    const spyPrice = holdings.find(h => h.ticker === 'SPY').price;
    let liability = 0, pnl = 0, delta = 0, theta = 0;
    for (const holding of holdings) {
      const mark = riskMarks[holding.ticker];
      const calls = Math.floor(holding.shares / 100) - availableCalls(holding, activity.filter(row => !row[5]));
      liability += calls * holding.premium * 100;
      pnl += (holding.price - mark.close) * holding.shares;
      delta += (holding.shares - calls * mark.callDelta * 100) * mark.beta * holding.price / spyPrice;
      theta += calls * mark.callTheta * 100;
    }
    // Calls are held at their sample entry mark. Daily P&L only reflects the equity move.
    let reserved = 0;
    for (const [,ticker,,,credit,trade] of activity) {
      if (!trade) continue;
      liability += credit;
      if (trade.kind === 'PUT') reserved += trade.strike * 100;
      const h = holdings.find(item => item.ticker === ticker);
      delta -= trade.delta * 100 * riskMarks[ticker].beta * h.price / spyPrice;
      if (Number.isFinite(trade.theta)) theta -= trade.theta * 100;
    }
    return {cash, value, net: cash + value - liability, power: cash - reserved, reserved, pnl, delta, theta};
  }
  function render() {
    const selected = holdings.find(h => h.ticker === filter.value);
    const summary = accountSummary(sales);
    onAccount?.(summary);
    document.getElementById('paper-summary').replaceChildren(metricGrid([
      ['Equity holdings', money(summary.value)], ['Paper cash', money(summary.cash)], ['Holdings', number(holdings.length)],
      ['Reserved cash', money(summary.reserved)], ['Available cash', money(summary.power)],
    ]));
    const rows = [...sales, ...history].filter(row => !filter.value || row[1] === filter.value);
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
    else results.append(node('p', 'No Wheel history for this holding.'));
    call.disabled = !selected || availableCalls(selected) < 1;
    feedback(status, !selected ? 'Select a ticker to practice selling a covered call.' : call.disabled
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
      if (!h || sales.some(row => row[5]?.id === trade.id) ||
          (trade.kind === 'CALL' ? availableCalls(h) < 1 || trade.strike < h.basis :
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
