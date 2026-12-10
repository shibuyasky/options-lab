import {accountLabel, currency, quantity} from './formatters.js';

const percent = value => value === null ? 'Unavailable' : `${value.toFixed(1)}%`;
const money = (value, code) => value === null ? 'Unavailable' : code === 'Unknown' ? quantity(value) : currency(value, code);

function appendText(container, tag, content) {
  const element = document.createElement(tag);
  element.textContent = content;
  container.append(element);
  return element;
}

function renderInsights(results, {report, metrics}, table) {
  appendText(results, 'p', report.summary);
  appendText(results, 'h3', 'Risk flags');
  if (report.riskFlags.length) {
    const flags = appendText(results, 'ul', '');
    for (const flag of report.riskFlags) {
      const item = appendText(flags, 'li', `${flag.severity === 'high' ? 'High' : 'Watch'} — ${flag.message}`);
      item.dataset.severity = flag.severity;
    }
  } else {
    appendText(results, 'p', 'No risk flags from the available data.');
  }

  if (metrics.assignmentAlerts.length) {
    results.append(table('Short call assignment alerts', ['Holding', 'Account', 'Risk', 'Contracts', 'Expiry', 'Days', 'Strike', 'Underlying'],
      metrics.assignmentAlerts.map(alert => [alert.ticker, accountLabel(alert.account ?? {id: alert.accountId}),
        alert.severity === 'high' ? 'In the money' : 'Near strike', quantity(alert.contracts), alert.expiration,
        alert.daysToExpiration, money(alert.strike, alert.currency), money(alert.spot, alert.currency)])));
  } else {
    appendText(results, 'h3', 'Short call assignment alerts');
    appendText(results, 'p', 'No near- or in-the-money short calls identified from available prices.');
  }

  if (metrics.holdings.length) {
    const recommendations = new Map(report.recommendations.map(item => [`${item.currency}:${item.ticker}`, item.strategy]));
    results.append(table('Strategies to evaluate', ['Holding', 'Concentration', 'Shares covered / uncovered', 'Recommendation'],
      metrics.holdings.map(holding => [`${holding.ticker} · ${holding.currency}`, percent(holding.concentrationPct),
        `${quantity(holding.coveredShares)} / ${quantity(holding.uncoveredShares)}`,
        recommendations.get(`${holding.currency}:${holding.ticker}`)])));
  }

  if (metrics.currencies.length) {
    results.append(table('Estimated net Greeks', ['Currency', 'Delta (shares)', 'Gamma', 'Theta / day', 'Vega / volatility point'],
      metrics.currencies.map(({currency: code, greeks}) => [code, quantity(greeks.delta), quantity(greeks.gamma),
        money(greeks.theta, code), money(greeks.vega, code)])));
    const {volatility, riskFreeRate, dividendYield} = metrics.greekAssumptions;
    appendText(results, 'p', `Option estimates use ${percent(volatility * 100)} volatility, a ${percent(riskFreeRate * 100)} risk-free rate, and ${percent(dividendYield * 100)} dividends.`);
    results.append(table('Cash and margin', ['Currency', 'Cash', 'Buying power', 'Estimated cash used for short puts', 'Margin debit', 'Margin debit / equity'],
      metrics.currencies.map(({currency: code, capital}) => [code, money(capital.cash, code), money(capital.buyingPower, code),
        percent(capital.cashUtilizationPct), money(capital.marginDebit, code), percent(capital.marginUtilizationPct)])));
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
    results.replaceChildren();
    status.textContent = '';
  }

  button.addEventListener('click', async () => {
    reset();
    const controller = new AbortController();
    active = controller;
    button.disabled = true;
    status.textContent = 'Analyzing synced holdings…';
    try {
      const analysis = await request('analysis/portfolio', 'POST', controller.signal);
      if (active !== controller) return;
      renderInsights(results, analysis, table);
      status.textContent = `${analysis.report.source === 'llm' ? 'AI-assisted' : 'Rule-based'} report · ${new Date(analysis.createdAt).toLocaleString()}`;
    } catch (error) {
      if (active === controller) status.textContent = error.message;
    } finally {
      if (active === controller) {
        active = undefined;
        button.disabled = false;
      }
    }
  });
  return {reset};
}
