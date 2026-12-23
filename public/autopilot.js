import {accountLabel} from './formatters.js';
import {badge, busy, confirmAction, dateLabel, emptyState, feedback, metricGrid, money, node, number, timeLabel} from './ui.js';
import {setupPayoffChart} from './components/payoffChart.js';
import {analyzeStrategy} from './components/strategyAnalytics.js';
import {isoDay, optionValue, rate} from './components/optionMath.js';
import {GOOD_SCORE} from './components/wheelScore.js';
import {scoreButton} from './components/scoreBreakdown.js';

const presets = [
  ['idle', 'Put Idle Cash & Shares to Work'],
  ['wheel', 'Harvest 30-DTE Wheel Premium'],
  ['hedge', 'Hedge Portfolio Delta -5%'],
  ['spread', 'High-IVR Credit Spreads'],
];
const strategyLabel = {
  'covered-call': 'Covered call', 'cash-secured-put': 'Cash-secured put', 'bull-put-spread': 'Bull put credit spread',
  'spy-put-hedge': 'SPY put hedge', roll: 'Roll option', close: 'Close option',
  'protective-put': 'Protective put hedge', 'put-debit-spread': 'Put debit spread hedge', collar: 'Collar hedge',
  'call-credit-spread': 'Call credit spread hedge', 'share-trim': 'Trim shares',
};
const percent = value => value == null ? '—' : value.toFixed(1) + '%';
const isBlocked = proposal => proposal.checks.some(check => check.status === 'blocked');
const button = (label, fn, className) => {
  const result = node('button', label, className);
  result.type = 'button';
  result.addEventListener('click', fn);
  return result;
};
const legList = (proposal, showDates = false) => {
  const list = node('ul', undefined, 'proposal-legs');
  for (const leg of proposal.legs) {
    list.append(node('li', [leg.side === 'buy' ? 'Buy' : 'Sell', proposal.lots + ' ×', money(leg.strike),
      leg.kind === 'CALL' ? 'call' : 'put', '@', money(leg.limit), showDates ? '· ' + dateLabel(leg.expiration) : ''].join(' ').trim()));
  }
  const shareChange = proposal.hedge?.shareChange;
  if (shareChange) list.append(node('li', (shareChange < 0 ? 'Sell ' : 'Buy ') + number(Math.abs(shareChange)) + ' shares at market · about ' +
    money(Math.abs(shareChange) * proposal.spot)));
  return list;
};
const cashFlow = proposal => proposal.legs.reduce((sum, leg) =>
  sum + 100 * proposal.lots * leg.limit * (leg.side === 'sell' ? 1 : -1), 0);

function hedgeSummary(hedge) {
  const wrap = node('div', undefined, 'proposal-hedge');
  wrap.append(node('p', '#1 Best hedge method · ' + hedge.label + ' · score ' + hedge.score + '/100', 'proposal-hedge-title'),
    node('p', hedge.rationale, 'proposal-hedge-why'),
    metricGrid([['Net cost', hedge.netCost > 0 ? money(hedge.netCost) + ' debit' : hedge.netCost < 0 ? money(-hedge.netCost) + ' credit' : 'None'],
      ['Delta cut', number(hedge.deltaReduction) + ' of ' + number(hedge.shares)], ['Coverage of 30% aim', percent(100 * hedge.coverage)]]));
  if (hedge.alternatives.length) {
    const details = node('details', undefined, 'proposal-checks');
    const list = node('ol');
    for (const alt of hedge.alternatives) list.append(node('li', alt.label + ' · ' + alt.score + '/100 — ' + alt.summary));
    details.append(node('summary', 'Other methods considered (' + hedge.alternatives.length + ')'), list);
    wrap.append(details);
  }
  return wrap;
}

function payoffOf(proposal) {
  const first = Date.parse(proposal.legs[0].expiration);
  const rolling = proposal.strategy === 'roll';
  const legs = rolling ? proposal.legs.slice(1) : proposal.legs;
  const closing = proposal.legs[0];
  const realizedCash = rolling ? closing.limit * proposal.lots * 100 * (closing.side === 'buy' ? -1 : 1) : 0;
  return analyzeStrategy(legs.map(leg => ({...leg, qty: proposal.lots,
    days: proposal.dte + (Date.parse(leg.expiration) - first) / 86_400_000,
  })), {shares: proposal.stockShares, basis: proposal.spot}, proposal.spot, legs[0].iv, realizedCash);
}

function previewCommand(input) {
  const {prompt = ''} = input;
  const intent = input.preset ?? (/hedg|protect|delta/i.test(prompt) ? 'hedge' :
    /spread|ivr|iv rank/i.test(prompt) ? 'spread' : /wheel/i.test(prompt) ? 'wheel' :
    /covered calls?|sell calls?/i.test(prompt) ? 'calls' : /cash.secured puts?|sell puts?/i.test(prompt) ? 'puts' :
    /idle|income|premium|cash|yield/i.test(prompt) ? 'idle' : '');
  if (!intent) return {proposals: [], message: 'Try a preset or ask for covered calls, cash-secured puts, a Wheel scan, a delta hedge, or high-IV-rank spreads.'};
  const targetDte = Math.min(75, Math.max(14, Number(prompt.match(/\b(\d{2})[\s-]*(?:dte|days?)\b/i)?.[1] ?? 30)));
  const targetDate = Date.now() + targetDte * 86_400_000;
  const fridayOffset = (5 - new Date(targetDate).getUTCDay() + 10) % 7 - 3;
  const dte = targetDte + fridayOffset;
  const expiration = isoDay(targetDate + fridayOffset * 86_400_000);
  const account = {name: 'Sample brokerage'};
  const buyingPower = 100_000; // same $100,000 starting cash as paperWorkspace.js
  // This paper portfolio holds 200 NVDA and 100 AAPL shares.
  const sample = [
    {ticker: 'NVDA', label: 'covered-call', spot: 159, iv: .42, legs: [['sell', 'CALL', 172, 3.85]]},
    {ticker: 'AAPL', label: 'covered-call', spot: 231, iv: .26, legs: [['sell', 'CALL', 245, 2.10]]},
    {ticker: 'AMD', label: 'cash-secured-put', spot: 165, iv: .43, legs: [['sell', 'PUT', 148, 2.82]]},
    {ticker: 'IWM', label: 'cash-secured-put', spot: 234, iv: .25, legs: [['sell', 'PUT', 220, 2.15]]},
    {ticker: 'SPY', label: 'spy-put-hedge', spot: 594, iv: .18, legs: [['buy', 'PUT', 552, .98]], deltaChange: -7.1, deltaTarget: -7.5},
    {ticker: 'NVDA', label: 'bull-put-spread', spot: 159, iv: .48, legs: [['sell', 'PUT', 145, 2.9], ['buy', 'PUT', 140, 1.43]], ivRank: 72},
    {ticker: 'AMD', label: 'bull-put-spread', spot: 165, iv: .43, legs: [['sell', 'PUT', 152, 2.9], ['buy', 'PUT', 147, 1.76]], ivRank: 64},
  ];
  const accepted = {idle: ['covered-call', 'cash-secured-put'], wheel: ['covered-call', 'cash-secured-put'],
    hedge: ['spy-put-hedge'], spread: ['bull-put-spread'], calls: ['covered-call'], puts: ['cash-secured-put']};
  const mentioned = [...new Set([...prompt.matchAll(/\$([A-Z][A-Z0-9.\-]*)|\b(NVDA|AAPL|AMD|IWM|SPY)\b/gi)]
    .map(match => (match[1] ?? match[2]).toUpperCase()))];
  const proposals = sample.filter(row => accepted[intent].includes(row.label) &&
    (!mentioned.length || intent === 'hedge' || mentioned.includes(row.ticker))).map(row => {
    const legs = row.legs.map(([side, kind, strike, limit]) => ({side, kind, strike, limit, expiration, iv: row.iv}));
    const proposal = {ticker: row.ticker, strategy: row.label, account, spot: row.spot, legs, dte, lots: 1,
      source: 'simulated', provider: 'Sample portfolio', stockShares: row.label === 'covered-call' ? 100 : 0};
    const payoff = payoffOf(proposal);
    const growth = Math.exp(rate * dte / 365);
    const ev = cashFlow(proposal) + proposal.stockShares * row.spot * (growth - 1) + legs.reduce((sum, leg) =>
      sum + (leg.side === 'buy' ? 100 : -100) * growth * optionValue(leg.kind, row.spot, leg.strike, dte / 365, row.iv).price, 0);
    const capital = payoff.maxLoss;
    const passes = proposal.stockShares > 0 || capital <= buyingPower;
    return {...proposal, ivRank: row.ivRank, deltaChange: row.deltaChange, deltaTarget: row.deltaTarget,
      capital, ev, pop: payoff.pop * 100, roc: 100 * payoff.maxProfit / capital, checks: [{
        status: passes ? 'pass' : 'blocked',
        message: proposal.stockShares > 0 ? 'The simulated account has 100 unreserved shares.' :
          'The simulated buying power is ' + money(buyingPower) + '.',
      }, {status: 'pass', message: 'Sample quotes are eligible for paper staging.'}]};
  }).sort((a, b) => b.ev - a.ev);
  return {proposals, message: proposals.length ?
    'Ranked by modeled EV using simulated holdings and quotes.' : 'That request has no match in the sample portfolio.'};
}

export function setupAutopilot(root, {scan, saveDraft, reviewDraft, openCsp}) {
  const form = node('form', undefined, 'copilot-form');
  const prompt = node('input');
  prompt.type = 'search';
  prompt.placeholder = 'Find covered calls on my shares…';
  prompt.setAttribute('aria-label', 'Autopilot command');
  prompt.maxLength = 400;
  prompt.required = true;
  const submit = node('button', 'Find proposals', 'button-primary');
  submit.type = 'submit';
  form.append(prompt, submit);
  const shortcuts = node('div', undefined, 'copilot-presets');
  const status = node('p', undefined, 'feedback');
  status.setAttribute('role', 'status');
  const results = node('div', undefined, 'proposal-grid');
  const stagedTicket = node('div', undefined, 'autopilot-ticket');
  stagedTicket.hidden = true;
  const modelNote = node('p', 'Expected value (EV) and probability of profit (POP) use a risk-neutral model before fees, dividends and early assignment. ROC divides maximum profit by capital at risk.', 'builder-note proposal-note');
  modelNote.hidden = true;
  function showHelp() {
    results.replaceChildren(emptyState('What would you like to analyze?',
      'Connect and sync a brokerage in Overview, then choose a preset or enter a command such as “Find covered calls on AAPL” or “Find cash-secured puts for 30 days”. Research uses a labeled sample portfolio when signed out.', 'h3'));
    const examples = node('ul');
    for (const text of ['Covered calls use available shares in the selected account.',
      'Wheel scans compare covered calls and cash-secured puts.',
      'Delta hedging sizes a SPY put from beta data, or ranks hedge methods per holding when beta is incomplete.',
      'High-IVR spreads require available option quotes and IV rank.',
      'Inspect Payoff opens a chart. Review & Stage Ticket opens a paper review.']) examples.append(node('li', text));
    results.append(examples);
    feedback(status, 'Choose a preset above to start, or enter your own scan command.');
  }
  const help = button('Help', () => {
    if (results.querySelector('.empty-state') && results.querySelector('ul')) {
      results.replaceChildren();
      feedback(status);
    } else showHelp();
  });
  shortcuts.append(help);
  const controls = presets.map(([preset, label]) => button(label, () => run({preset}, label)));
  shortcuts.append(...controls);
  const command = node('div', undefined, 'copilot-command');
  const heading = node('div', undefined, 'copilot-heading');
  const icon = node('span', '✦', 'copilot-icon');
  icon.setAttribute('aria-hidden', 'true');
  heading.append(icon, node('h2', 'AI Autopilot'));
  command.append(heading, form, shortcuts);

  const dialog = node('dialog', undefined, 'proposal-dialog');
  dialog.setAttribute('aria-label', 'Trade proposal');
  const dialogBody = node('div', undefined, 'proposal-dialog-body');
  const close = button('Done', () => dialog.close());
  dialog.append(dialogBody, close);
  root.append(command, status, stagedTicket, results, modelNote, dialog);
  let active;
  let lifetime = new AbortController();

  function showTicket(proposal, draft) {
    const phase = proposal.source === 'simulated' ? 'Simulated ticket staged for this tab.' :
      draft ? 'Saved to Trade Guardrails for paper review.' : 'Staged for paper review in this workspace tab.';
    const heading = node('h2', proposal.ticker + ' · ' + strategyLabel[proposal.strategy]);
    const flow = proposal.legs.length ? money(Math.abs(cashFlow(proposal))) + (cashFlow(proposal) >= 0 ? ' limit credit' : ' limit debit') :
      'Share order only, no option legs';
    dialogBody.replaceChildren(badge('Staged ticket', 'positive'), heading, node('p', phase),
      node('p', accountLabel(proposal.account) + ' · ' + flow), legList(proposal, true));
    if (draft && reviewDraft) {
      dialogBody.append(button('Open Trade Guardrails', () => {
        dialog.close();
        reviewDraft(draft);
      }, 'button-primary'));
    }
    if (!dialog.open) dialog.showModal();
  }

  function inspect(proposal) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const tooltip = node('div', undefined, 'lab-chart-tooltip');
    const placeholder = node('p', 'A payoff curve requires implied volatility for any leg that remains open at the first expiration.');
    const chart = node('div', undefined, 'proposal-chart');
    chart.append(svg, tooltip, placeholder);
    const analytics = proposal.strategy === 'close' ? null : payoffOf(proposal);
    const title = node('h2', proposal.ticker + ' payoff');
    dialogBody.replaceChildren(title, legList(proposal, true));
    if (!analytics) {
      dialogBody.append(node('p', 'This quote closes the held contract. The net cash flow at the current limit is ' +
        money(cashFlow(proposal)) + '.'));
    } else {
      svg.setAttribute('aria-label', 'Underlying price and modeled option payoff');
      svg.setAttribute('viewBox', '0 0 600 300');
      svg.setAttribute('tabindex', '0');
      tooltip.hidden = true;
      setupPayoffChart(svg, tooltip, placeholder)(analytics, proposal.spot, null, 0, 0);
      dialogBody.append(chart, metricGrid([
        ['Break-even', analytics.breakEvens.map(price => money(price)).join(' / ') || '—'],
        ['Modeled max gain', analytics.maxProfit === Infinity ? 'Unlimited' : money(analytics.maxProfit)],
        ['Modeled max loss', analytics.maxLoss === Infinity ? 'Unlimited' : money(analytics.maxLoss)],
      ]));
      if (proposal.stockShares) dialogBody.append(node('p', 'Share payoff is measured from the current stock mark.', 'builder-note'));
      if (proposal.strategy === 'roll') {
        dialogBody.append(node('p', 'The chart shows the replacement leg after the closing cash flow.', 'builder-note'));
      }
    }
    if (!dialog.open) dialog.showModal();
  }

  function proposalCard(proposal) {
    const card = node('article', undefined, 'proposal-card');
    const header = node('header', undefined, 'proposal-topline');
    const identity = node('div');
    identity.append(node('h3', proposal.ticker), node('p', strategyLabel[proposal.strategy]));
    const guardrail = badge('', '');
    const checks = node('ul');
    const checkDetails = node('details', undefined, 'proposal-checks');
    checkDetails.append(node('summary', 'Guardrail checks'), checks);
    const describeChecks = () => {
      const blocked = isBlocked(proposal);
      const warnings = proposal.checks.some(row => row.status === 'warning');
      guardrail.textContent = blocked ? 'Blocked' : warnings ? 'Pass · review warnings' : 'Guardrails pass';
      guardrail.dataset.tone = blocked ? 'negative' : warnings ? 'warning' : 'positive';
      checks.replaceChildren(...proposal.checks.map(({status, message}) => node('li', status.toUpperCase() + ' · ' + message)));
    };
    describeChecks();
    header.append(identity, guardrail);
    const source = [accountLabel(proposal.account), proposal.legs.length ? proposal.dte + ' DTE' : '',
      proposal.source === 'simulated' ? 'Simulated' : proposal.source === 'broker' ? proposal.provider : proposal.provider + ' ' + proposal.source,
      proposal.asOf && timeLabel(proposal.asOf)].filter(Boolean).join(' · ');
    card.append(header, node('p', source, 'proposal-meta'), legList(proposal, true));
    if (proposal.hedge) card.append(hedgeSummary(proposal.hedge));
    else card.append(metricGrid([['EV', money(proposal.ev), proposal.ev < 0 ? 'negative' : proposal.ev > 0 ? 'positive' : ''],
      ['POP', percent(proposal.pop)], ['ROC', percent(proposal.roc)]]));
    if (proposal.wheel) {
      const {v2, score} = proposal.wheel, [leg] = proposal.legs, line = node('p', undefined, 'proposal-score');
      line.append(node('span', 'Wheel Score'), scoreButton(v2.wheelScore, () => ({side: leg.kind, v2, gate: {score},
        title: [proposal.ticker, money(leg.strike), leg.kind === 'PUT' ? 'put' : 'call', leg.expiration].join(' ')}),
      {id: ['autopilot', proposal.accountId, proposal.ticker, leg.kind, leg.expiration, leg.strike].join('/')}));
      card.append(line);
    }
    if (proposal.wheel) card.append(metricGrid([['Strict gate', proposal.wheel.score + ' (needs ' + GOOD_SCORE + ')', proposal.wheel.score >= GOOD_SCORE ? 'positive' : 'warning'],
      ['Contract return', percent(proposal.wheel.contractReturnPct)], ['30-day return', percent(proposal.wheel.return30dPct)]]));
    if (proposal.ivRank !== undefined) card.append(node('p', 'IV rank ' + number(proposal.ivRank), 'proposal-meta'));
    if (Number.isFinite(proposal.deltaChange) && !proposal.hedge) card.append(node('p',
      number(proposal.deltaChange) + ' SPY delta · target ' + number(proposal.deltaTarget), 'proposal-meta'));
    const actions = node('div', undefined, 'proposal-actions');
    const stageStatus = node('p', undefined, 'feedback');
    stageStatus.setAttribute('role', 'status');
    let staged = false, savedDraft;
    const stage = button('Review & Stage Ticket', async () => {
      if (isBlocked(proposal)) return;
      if (staged) return showTicket(proposal, savedDraft);
      const {signal} = lifetime;
      const confirmed = await confirmAction({title: 'Stage this paper ticket?',
        description: proposal.ticker + ' · ' + strategyLabel[proposal.strategy] + '. Review the staged ticket before paper confirmation.',
        label: 'Stage paper ticket'});
      if (!confirmed || signal.aborted || !card.isConnected) return;
      stage.disabled = true;
      feedback(stageStatus, 'Staging ticket…', 'loading');
      try {
        if (!proposal.ticket && proposal.stageUntil && Date.now() >= Date.parse(proposal.stageUntil)) {
          feedback(stageStatus, 'The brokerage snapshot expired. Sync and scan again to stage this ticket.', 'error');
          return;
        }
        if (proposal.ticket && saveDraft) {
          savedDraft = await saveDraft({...proposal.ticket, accountId: proposal.accountId}, signal);
          if (signal.aborted) return;
          proposal.checks = savedDraft.risk_checks.checks;
          describeChecks();
          if (isBlocked(proposal)) {
            feedback(stageStatus, 'The updated guardrails blocked approval. A draft was saved for review.', 'error');
            return;
          }
        }
        staged = true;
        stage.textContent = 'View Staged Ticket';
        stagedTicket.replaceChildren(node('p', 'Staged · ' + proposal.ticker + ' · ' + strategyLabel[proposal.strategy]),
          button('View ticket', () => showTicket(proposal, savedDraft)));
        stagedTicket.hidden = false;
        feedback(stageStatus, 'Ticket staged.', 'success');
        showTicket(proposal, savedDraft);
      } catch (error) {
        if (!signal.aborted) feedback(stageStatus, error.message, 'error');
      } finally {
        if (!signal.aborted) stage.disabled = isBlocked(proposal);
      }
    }, 'button-primary');
    stage.disabled = isBlocked(proposal);
    actions.append(stage);
    if (proposal.legs.length) actions.append(button('Inspect Payoff', () => inspect(proposal)));
    card.append(checkDetails, actions, stageStatus);
    return card;
  }

  async function run(input, label) {
    active?.abort();
    if (/^(help|hi|hello|what can you do|how does this work)[?!. ]*$/i.test(input.prompt?.trim() ?? '')) { showHelp(); busy(results, false); return; }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]);
    active = controller;
    if (label) prompt.value = label;
    busy(results, true);
    feedback(status, 'Checking holdings, buying power, and option chains…', 'loading');
    try {
      const response = await scan(input, signal);
      if (signal.aborted) return;
      if (!Array.isArray(response?.proposals) || typeof response.message !== 'string') throw new Error('Autopilot returned an incomplete response. Try again.');
      const {proposals, message, source} = response;
      feedback(status, message + (source === 'model' ? ' · AI interpreted' : ''), 'success');
      results.replaceChildren(...(proposals.length ? proposals.map(proposalCard) :
        [emptyState('No proposals to display', message, 'h3')]));
      modelNote.hidden = !proposals.some(proposal => proposal.ev !== null);
    } catch (error) {
      if (!controller.signal.aborted) {
        const message = signal.aborted ? 'The scan timed out. Try one ticker or sync your portfolio and retry.' : error.message;
        feedback(status, message, 'error');
        results.replaceChildren(emptyState('Scan unavailable', message, 'h3'));
      }
    } finally {
      if (active === controller) busy(results, false);
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = prompt.value.trim();
    if (value && !openCsp?.(value)) void run({prompt: value});
  });
  return {run, outdated() {
    if (results.childElementCount || !stagedTicket.hidden) feedback(status, 'Holdings were synced after this scan. Run it again before using a proposal.', 'warning');
  }, reset() {
    active?.abort();
    lifetime.abort();
    lifetime = new AbortController();
    if (dialog.open) dialog.close();
    prompt.value = '';
    results.replaceChildren();
    feedback(status);
    stagedTicket.replaceChildren();
    stagedTicket.hidden = true;
    busy(results, false);
    modelNote.hidden = true;
  }};
}

export {previewCommand};
