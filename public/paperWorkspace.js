import {dataTable, dateLabel, feedback, metricGrid, money, node, number} from './ui.js';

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

export function setupPaperWorkspace() {
  const filter = document.getElementById('paper-ticker');
  const call = document.getElementById('paper-call');
  const status = document.getElementById('paper-status');
  filter.append(...holdings.map(({ticker}) => node('option', ticker)));
  let sales = [];

  function availableCalls(holding) {
    const open = (holding.ticker === 'COIN' ? 1 : 0) + sales.filter(row => row[1] === holding.ticker).length;
    return Math.floor(holding.shares / 100) - open;
  }
  function render() {
    const selected = holdings.find(h => h.ticker === filter.value);
    const cash = 32750 + sales.reduce((sum, row) => sum + row[4], 0);
    const value = holdings.reduce((sum, h) => sum + h.price * h.shares, 0);
    document.getElementById('paper-summary').replaceChildren(metricGrid([
      ['Equity holdings', money(value)], ['Paper cash', money(cash)], ['Holdings', number(holdings.length)],
    ]));
    const rows = [...sales, ...history].filter(row => !selected || row[1] === selected.ticker);
    const results = document.getElementById('paper-results');
    results.replaceChildren(dataTable('Portfolio holdings', ['Ticker', 'Shares', 'Average cost', 'Price', 'Market value', 'Available calls'],
      (selected ? [selected] : holdings).map(h => [h.ticker, number(h.shares), money(h.basis), money(h.price), money(h.shares * h.price), number(availableCalls(h))]),
      {numeric: [1, 2, 3, 4, 5]}));
    if (rows.length) results.append(dataTable('Wheel history', ['Date', 'Ticker', 'Activity', 'Strike', 'Premium received'],
      rows.map(([date, ticker, action, strike, premium]) => [dateLabel(date), ticker, action, money(strike), money(premium)]), {numeric: [3, 4]}));
    else results.append(node('p', 'No Wheel history for this holding.'));
    call.disabled = !selected || availableCalls(selected) < 1;
    feedback(status, !selected ? 'Select a ticker to practice selling a covered call.' : call.disabled
      ? 'One contract requires 100 available shares.' :
      `Jan 15, 2027 call · ${money(selected.strike)} strike · ${money(selected.premium * 100)} simulated premium per contract.`);
  }
  filter.addEventListener('change', render);
  call.addEventListener('click', () => {
    const h = holdings.find(item => item.ticker === filter.value);
    if (!h || availableCalls(h) < 1) return;
    sales.unshift(['2026-12-10', h.ticker, 'Sold covered call · Jan 15, 2027', h.strike, h.premium * 100]);
    render();
    feedback(status, `Added one ${h.ticker} call to Wheel history and ${money(h.premium * 100)} to paper cash.`, 'success');
  });
  return {open() { sales = []; filter.value = ''; render(); }};
}
