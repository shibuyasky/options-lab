import {accountLabel} from './formatters.js';
import {badge, busy, cashCell, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';

const percent = value => value == null ? '—' : value.toFixed(1) + '%';
const amount = (value, code) => code === 'Unknown' ? number(value) : money(value, code);

function renderInsights(results, {report, metrics, createdAt}, table) {
  const overview = node('section', undefined, 'surface');
  const heading = node('header', undefined, 'section-heading');
  heading.append(node('h2', 'Portfolio summary'), badge(report.source === 'llm' ? 'AI-assisted' : 'Rule-based'));
  overview.append(heading, node('p', report.summary), node('p', 'Generated ' + timeLabel(createdAt), 'builder-note'));
  results.replaceChildren(metricGrid([['Accounts analyzed', number(metrics.accountCount)],
    ['Risk flags', number(report.riskFlags.length), report.riskFlags.length ? 'negative' : ''],
    ['Short call alerts', number(metrics.assignmentAlerts.length)]]), overview);

  if (report.riskFlags.length) {
    const risk = node('section', undefined, 'surface');
    const flags = node('ul', undefined, 'check-list');
    for (const flag of report.riskFlags) {
      const item = node('li');
      item.append(flag.severity === 'high' ? badge('High', 'negative') : badge('Watch', 'warning'), node('span', flag.message));
      flags.append(item);
    }
    risk.append(node('h2', 'Risk flags'), flags);
    results.append(risk);
  } else {
    results.append(emptyState('No risk flags', 'The report found no risk flags in the available data.'));
  }

  if (metrics.assignmentAlerts.length) {
    results.append(table('Short call assignment alerts',
      ['Holding', 'Account', 'Risk', 'Contracts', 'Expiration', 'Days left', 'Strike', 'Underlying'],
      metrics.assignmentAlerts.map(alert => [alert.ticker, accountLabel(alert.account ?? {id: alert.accountId}),
        alert.severity === 'high' ? badge('In the money', 'negative') : badge('Near strike', 'warning'),
        number(alert.contracts), dateLabel(alert.expiration), number(alert.daysToExpiration),
        amount(alert.strike, alert.currency), amount(alert.spot, alert.currency)]), {numeric: [3, 5, 6, 7]}));
  } else {
    results.append(emptyState('No short call alerts', 'No short calls were near or in the money at the available prices.'));
  }

  if (metrics.holdings.length) {
    const recommendations = new Map(report.recommendations.map(item => [item.currency + ':' + item.ticker, item.strategy]));
    results.append(table('Strategies to evaluate', ['Holding', 'Concentration', 'Covered shares', 'Uncovered shares', 'Recommendation'],
      metrics.holdings.map(holding => [holding.ticker + ' · ' + holding.currency, percent(holding.concentrationPct),
        number(holding.coveredShares), number(holding.uncoveredShares), recommendations.get(holding.currency + ':' + holding.ticker)]),
      {numeric: [1, 2, 3]}));
  }

  if (metrics.currencies.length) {
    const greeksTable = table('Estimated net Greeks', ['Currency', 'Delta (shares)', 'Gamma', 'Theta / day', 'Vega / volatility point'],
      metrics.currencies.map(({currency: code, greeks}) => [code, number(greeks.delta), number(greeks.gamma),
        amount(greeks.theta, code), amount(greeks.vega, code)]), {numeric: [1, 2, 3, 4]});
    const {volatility, riskFreeRate, dividendYield} = metrics.greekAssumptions;
    const note = node('p', 'Black–Scholes estimates assume ' + percent(volatility * 100) + ' volatility, a ' +
      percent(riskFreeRate * 100) + ' risk-free rate, and ' + percent(dividendYield * 100) + ' dividend yield.', 'mode-note');
    note.dataset.tone = 'warning';
    greeksTable.querySelector('.table-scroll').before(note);
    results.append(greeksTable, table('Cash and margin',
      ['Currency', 'Cash', 'Buying power', 'Cash used for short puts (est.)', 'Margin debit', 'Margin debit / equity'],
      metrics.currencies.map(({currency: code, capital}) => [code, code === 'Unknown' ? number(capital.cash) : cashCell(capital.cash, code), amount(capital.buyingPower, code),
        percent(capital.cashUtilizationPct), amount(capital.marginDebit, code), percent(capital.marginUtilizationPct)]),
      {numeric: [1, 2, 3, 4, 5]}));
  }
}

export function setupPortfolioInsights(request, table) {
  const button = document.getElementById('analyze-portfolio');
  const status = document.getElementById('portfolio-insights-status');
  const results = document.getElementById('portfolio-insights-results');
  let active;

  function reset() {
    active?.abort();
    active = undefined;
    button.disabled = false;
    results.replaceChildren(emptyState('No portfolio report yet', 'Analyze your synced holdings to see your portfolio summary and risk flags.'));
    busy(results, false);
    feedback(status);
  }

  button.addEventListener('click', async () => {
    const controller = new AbortController();
    const restoreFocus = document.activeElement === button;
    active = controller;
    button.disabled = true;
    results.replaceChildren(skeleton());
    busy(results, true);
    feedback(status, 'Analyzing synced holdings…', 'loading');
    try {
      const analysis = await request('analysis/portfolio', 'POST', controller.signal);
      if (active !== controller) return;
      renderInsights(results, analysis, table);
      feedback(status, 'Portfolio report ready.', 'success');
    } catch (error) {
      if (active === controller) {
        results.replaceChildren(emptyState('Report unavailable', 'Run the analysis again when your synced portfolio is ready.'));
        feedback(status, error.message, 'error');
      }
    } finally {
      if (active === controller) {
        active = undefined;
        busy(results, false);
        button.disabled = false;
        if (restoreFocus && document.activeElement === document.body) button.focus({preventScroll: true});
      }
    }
  });
  return {reset, outdated() {
    if (!active && results.childElementCount && !results.querySelector('.empty-state')) feedback(status, 'Holdings were synced after this report. Run it again for current figures.', 'warning');
  }};
}
