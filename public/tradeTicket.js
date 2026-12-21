import {strategyLine} from './components/strategyHeader.js';
import {selectAccount} from './accountState.js';
import {accountLabel} from './formatters.js';
import {accountOption} from './scannerPortfolio.js';
import {badge, busy, confirmAction, dataTable, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';
import {checkLabels, checklist, collateralLabel, credit, hasQuote, legSummary, preview} from './ticketPreview.js';
import {copyText, ticketPlan} from './components/tradePlan.js';
import {snapPrice} from './components/spreadNegotiator.js';

const path = 'trades/proposals';
const strategyLabel = strategy => strategy === 'covered-call' ? 'Covered call' : 'Cash-secured put';
const statusLabel = proposal => ({draft: 'Draft', approved: 'Approved', rejected: 'Rejected',
  submitted: proposal.submission_mode === 'live' ? 'Live submitted' : 'Paper submitted'})[proposal.status] ?? 'Unknown status';
const statusBadge = proposal => badge(statusLabel(proposal),
  {approved: 'positive', submitted: 'positive', rejected: 'negative'}[proposal.status]);
const modeBadge = proposal => proposal.submission_mode === 'live' ? badge('LIVE', 'negative') : badge('PAPER / SIMULATED', 'warning');
const summary = ({ticket}) => [ticket.ticker, strategyLabel(ticket.strategy), dateLabel(ticket.expiration), money(ticket.strike)].join(' · ');
export function setupTradeTicket(api) {
  const form = document.getElementById('trade-ticket-form');
  const fields = document.getElementById('trade-ticket-fields');
  const accountHelp = document.getElementById('ticket-account-help');
  const accountPicker = form.elements.namedItem('accountId');
  const proposalPicker = document.getElementById('trade-proposal-picker');
  const refresh = document.getElementById('refresh-proposals');
  const status = document.getElementById('trade-ticket-status');
  const review = document.getElementById('trade-ticket-review');
  const blotter = document.getElementById('order-blotter');
  const draftPreview = document.getElementById('ticket-preview');
  const priceModes = document.getElementById('ticket-price-modes');
  const slider = document.getElementById('ticket-limit-slider');
  const priceHint = document.getElementById('ticket-price-hint');
  const stageButton = document.getElementById('ticket-stage');
  let accounts = [];
  let proposals = [];
  let selectedId = '';
  let confirmation = null;
  let activeRequest = null;
  let unstagedFields = null;
  let stageConfirmation = null;
  let priceMode = 'custom';

  function readTicket() {
    const {ticker, strategy, expiration, contracts, strike, limitPrice, bid, ask, quoteAt, earningsDate} = form.elements;
    return {ticker: ticker.value.trim().toUpperCase(), strategy: strategy.value, expiration: expiration.value,
      contracts: contracts.valueAsNumber, strike: strike.valueAsNumber, limitPrice: limitPrice.valueAsNumber,
      bid: bid.valueAsNumber, ask: ask.valueAsNumber, quoteAt: quoteAt.value || null, earningsDate: earningsDate.value || null};
  }

  const coverage = (ticket, account) => strategyLine({...ticket, kind:ticket.strategy === 'covered-call' ? 'CALL' : 'PUT'},
    selectAccount(account ? [account] : []));
  function renderPricing() {
    const {limitPrice, bid, ask} = form.elements;
    const quote = readTicket();
    ask.setCustomValidity((bid.value || ask.value) && !hasQuote(quote) ? 'Enter both bid and ask, with ask at or above bid.' : '');
    const quoted = hasQuote(quote) && bid.validity.valid && ask.validity.valid;
    const natural = quoted && quote.bid > 0;
    // A sale rounds the mid down to a tradable tick (3.05/3.20 → 3.10, not 3.13). MATH-12.
    const midpoint = quoted ? snapPrice((quote.bid + quote.ask) / 2, quote.bid, quote.ask, 'down') : null;
    if ((!quoted && priceMode === 'mid') || (!natural && priceMode === 'natural')) priceMode = 'custom';
    if (priceMode !== 'custom') limitPrice.value = priceMode === 'mid' ? midpoint : quote.bid;
    for (const control of priceModes.querySelectorAll('button')) {
      const mode = control.dataset.priceMode;
      control.disabled = mode === 'mid' ? !quoted : mode === 'natural' && !natural;
      control.setAttribute('aria-pressed', String(mode === priceMode));
    }
    slider.disabled = !quoted || quote.ask === Math.max(.01, quote.bid);
    if (quoted) {
      slider.min = Math.max(.01, quote.bid);
      slider.max = quote.ask;
      slider.value = Number.isFinite(limitPrice.valueAsNumber) ? limitPrice.valueAsNumber : midpoint;
    }
    priceHint.textContent = quoted ? `Bid ${money(quote.bid)} · Mid ${money(midpoint)} · Ask ${money(quote.ask)}` :
      'Enter both bid and ask to enable quote presets and the slider.';
    const ticket = readTicket();
    draftPreview.replaceChildren(...preview(ticket));
    if (ticket.strike > 0 && Number.isInteger(ticket.contracts) && ticket.contracts > 0) {
      draftPreview.prepend(coverage(ticket,accounts.find(item => item.account_id === accountPicker.value)));
    }
  }

  form.addEventListener('input', event => {
    if (event.target === slider) form.elements.limitPrice.value = slider.value;
    if (event.target === slider || event.target === form.elements.limitPrice) priceMode = 'custom';
    // A hand-edited bid or ask is no longer the timestamped quote.
    if (event.target === form.elements.bid || event.target === form.elements.ask) form.elements.quoteAt.value = '';
    renderPricing();
  });
  priceModes.addEventListener('click', event => {
    const control = event.target.closest('[data-price-mode]');
    if (!control || control.disabled) return;
    priceMode = control.dataset.priceMode;
    renderPricing();
    if (priceMode === 'custom') form.elements.limitPrice.focus();
  });

  function setAccounts(syncedAccounts) {
    accounts = syncedAccounts;
    accountHelp.hidden = accounts.length > 0;
    const selectedAccount = accountPicker.value;
    accountPicker.replaceChildren(new Option(accounts.length ? 'Select an account' : 'Sync a brokerage account', ''));
    for (const item of accounts) accountPicker.add(new Option(accountOption([item]), item.account_id));
    if (accounts.some(item => item.account_id === selectedAccount)) accountPicker.value = selectedAccount;
    render();
  }

  function remember(proposal) {
    proposals = [proposal, ...proposals.filter(item => item.id !== proposal.id)].slice(0, 100);
    selectedId = proposal.id;
  }

  function button(label, handler, className) {
    const control = node('button', label, className);
    control.type = 'button';
    control.disabled = activeRequest !== null;
    control.addEventListener('click', handler);
    return control;
  }

  function render() {
    fields.disabled = !accounts.length || activeRequest !== null;
    refresh.disabled = activeRequest !== null;
    proposalPicker.disabled = activeRequest !== null || !proposals.length;
    proposalPicker.replaceChildren(new Option(proposals.length ? 'Select a proposal' : 'No saved proposals', ''));
    for (const proposal of proposals) proposalPicker.add(new Option(`${summary(proposal)} · ${statusLabel(proposal)}`, proposal.id));
    proposalPicker.value = selectedId;
    renderPricing();
    renderBlotter();

    review.replaceChildren();
    const proposal = proposals.find(item => item.id === selectedId);
    if (!proposal) {
      review.append(emptyState(proposals.length ? 'Select a proposal' : 'No paper proposals yet',
        proposals.length ? 'Choose a saved proposal to review its risk checks.' : 'Create a draft to see its risk review and paper confirmation steps.', 'h3'));
      return;
    }
    const {ticket, risk_checks: risk} = proposal;
    const account = accounts.find(item => item.account_id === proposal.account_id);
    const header = node('div', undefined, 'entry-heading');
    header.append(node('h3', ticket.ticker + ' · ' + strategyLabel(ticket.strategy)), statusBadge(proposal), modeBadge(proposal));
    review.append(coverage(ticket,account), header, node('p', account ? accountLabel(account.account) : 'Synced account unavailable', 'builder-note'),
      node('p', legSummary(ticket), 'ticket-leg'),
      metricGrid([['Limit credit / share', money(ticket.limitPrice)], ['Estimated credit', money(credit(ticket))],
        ['Est. buying power impact', collateralLabel(ticket)]]));
    if (risk.snapshotAt) review.append(node('p', 'Brokerage snapshot ' + timeLabel(risk.snapshotAt), 'builder-note'));

    review.append(checklist(ticket, risk.checks));
    const copy = button('Copy trade plan (Markdown)', async () => {
      const ok = await copyText(ticketPlan(ticket, risk.checks, {labels: checkLabels}));
      feedback(status, ok ? 'Trade plan copied.' : 'Copy failed. Your browser blocked clipboard access.', ok ? 'success' : 'error');
    });
    copy.classList.add('copy-plan');
    review.append(copy);
    if (proposal.status === 'submitted' || proposal.status === 'rejected') return;

    const actions = document.createElement('div');
    actions.className = 'builder-actions';
    if (confirmation?.id === proposal.id) {
      const action = proposal.status === 'draft' ? 'approve' : 'submit';
      const warnings = risk.checks.some(check => check.status === 'warning');
      const confirm = button(action === 'approve' ? 'Approve proposal' : 'Confirm paper submission', () =>
        change(action, {confirmationToken: confirmation.token, acknowledgeWarnings: acknowledge.checked,
          ...(action === 'submit' ? {mode: 'paper'} : {})}), 'button-primary');
      const acknowledge = document.createElement('input');
      acknowledge.type = 'checkbox';
      if (warnings) {
        const label = node('label', undefined, 'check-label');
        acknowledge.disabled = activeRequest !== null;
        label.append(acknowledge, ' I reviewed and accept the warnings.');
        actions.append(label);
        confirm.disabled = true;
        acknowledge.addEventListener('change', () => {confirm.disabled = !acknowledge.checked;});
      }
      review.append(node('p', (action === 'submit' ? 'Confirm to record a paper submission in Options Lab. ' :
        'Confirm to approve this proposal for paper submission. ') +
        'Confirmation expires ' + timeLabel(confirmation.expiresAt) + '.', 'builder-note'));
      actions.append(confirm, button('Cancel confirmation', () => selectProposal(proposal.id)),
        button('Refresh risk review', () => change('review')));
    } else {
      actions.append(button(proposal.status === 'draft' ? 'Review for approval' : 'Review for paper submission',
        () => change('review'), 'button-primary'));
    }
    actions.append(button('Reject proposal', async () => {
      const confirmed = await confirmAction({title: 'Reject this proposal?',
        description: 'The proposal will remain in your history with a rejected status.', label: 'Reject proposal'});
      if (confirmed && selectedId === proposal.id) await change('reject');
    }, 'button-danger'));
    review.append(actions);
  }

  function selectProposal(id) {
    selectedId = id;
    confirmation = null;
    feedback(status);
    render();
    proposalPicker.focus({preventScroll: false});
  }

  function renderBlotter() {
    const rows = proposals.map(proposal => {
      const {ticket} = proposal;
      const select = button(ticket.ticker, () => selectProposal(proposal.id), 'blotter-select');
      select.setAttribute('aria-label', 'Review ' + summary(proposal));
      if (proposal.id === selectedId) select.setAttribute('aria-current', 'true');
      return [select, strategyLabel(ticket.strategy), dateLabel(ticket.expiration), money(ticket.strike),
        number(ticket.contracts), money(ticket.limitPrice), modeBadge(proposal), statusBadge(proposal),
        timeLabel(proposal.updated_at ?? proposal.created_at)];
    });
    blotter.replaceChildren(rows.length ? dataTable('Order Blotter',
      ['Ticker', 'Strategy', 'Expiration', 'Strike', 'Qty', 'Limit / sh', 'Mode', 'Status', 'Updated'],
      rows, {numeric: [3, 4, 5]}) : emptyState('Order Blotter', 'Staged proposals will appear here.'));
  }

  async function run(request, onSuccess, pending) {
    if (activeRequest) return;
    const trigger = document.activeElement;
    const restoreFocus = form.contains(trigger) || review.closest('.surface').contains(trigger);
    const controller = new AbortController();
    activeRequest = controller;
    feedback(status, pending, 'loading');
    busy(review, true);
    render();
    if (!selectedId) review.replaceChildren(skeleton());
    try {
      const {data} = await request(controller.signal);
      if (!controller.signal.aborted) feedback(status, onSuccess(data), 'success');
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.data?.risk_checks) {
          const proposal = proposals.find(item => item.id === selectedId);
          if (proposal) remember({...proposal, risk_checks: error.data.risk_checks});
        }
        confirmation = null;
        feedback(status, error.message, 'error');
      }
    } finally {
      if (activeRequest === controller) {
        activeRequest = null;
        busy(review, false);
        render();
        if (restoreFocus && document.activeElement === document.body) {
          if (trigger.isConnected && !trigger.disabled) trigger.focus({preventScroll: true});
          else (review.querySelector('.check-label input, .button-primary:not(:disabled)') ?? refresh).focus({preventScroll: true});
        }
      }
    }
  }

  function change(action, body = {}) {
    return run(signal => api(`${path}/${selectedId}/${action}`, 'POST', signal, body), data => {
      const {confirmationToken, confirmationExpiresAt, ...proposal} = data;
      remember(proposal);
      confirmation = confirmationToken ? {id: proposal.id, token: confirmationToken, expiresAt: confirmationExpiresAt} : null;
      if (action === 'review') return confirmation ? 'Review complete.' : 'Resolve the blocked checks, then review again.';
      if (action === 'approve') return 'Proposal approved. Review it again to confirm paper submission.';
      if (action === 'reject') return 'Proposal rejected.';
      return 'Paper submission recorded.';
    }, {review: 'Reviewing guardrails…', approve: 'Approving proposal…', reject: 'Rejecting proposal…', submit: 'Recording paper submission…'}[action]);
  }

  function load(requestedId) {
    if (typeof requestedId === 'string') {
      return run(async signal => {
        const [{data}, {data: list}] = await Promise.all([
          api(path + '/' + encodeURIComponent(requestedId), 'GET', signal),
          api(path, 'GET', signal).catch(() => ({data: proposals})),
        ]);
        return {data: {proposal: data, list}};
      }, ({proposal, list}) => {
        proposals = list;
        remember(proposal);
        confirmation = null;
        return 'Autopilot draft staged for review.';
      }, 'Loading staged proposal…');
    }
    return run(signal => api(path, 'GET', signal), data => {
      proposals = data;
      if (!proposals.some(item => item.id === selectedId)) selectedId = proposals[0]?.id ?? '';
      confirmation = null;
      return '';
    }, 'Loading paper proposals…');
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (stageConfirmation || activeRequest || !form.reportValidity()) return;
    const ticket = readTicket();
    const account = accounts.find(item => item.account_id === accountPicker.value);
    if (!account) return;
    const body = {...ticket, accountId: account.account_id,
      bid: Number.isFinite(ticket.bid) ? ticket.bid : null, ask: Number.isFinite(ticket.ask) ? ticket.ask : null,
      quoteAt: Number.isFinite(ticket.bid) && Number.isFinite(ticket.ask) ? ticket.quoteAt : null};
    const pending = {};
    stageConfirmation = pending;
    stageButton.disabled = true;
    const confirmed = await confirmAction({title: 'Stage this paper proposal?',
      description: `${legSummary(ticket)} at ${money(ticket.limitPrice)} per share. Estimated credit ${money(credit(ticket))}. ` +
        `Estimated collateral ${collateralLabel(ticket)} · ${accountLabel(account.account)}. This saves a draft for risk review.`,
      label: 'Stage paper draft'});
    if (stageConfirmation !== pending) return;
    stageConfirmation = null;
    stageButton.disabled = false;
    stageButton.focus({preventScroll: true});
    if (!confirmed) return;
    return run(signal => api(path, 'POST', signal, body), proposal => {
      remember(proposal);
      confirmation = null;
      return 'Draft saved. Review it before approval.';
    }, 'Saving draft…');
  });
  proposalPicker.addEventListener('change', () => selectProposal(proposalPicker.value));
  refresh.addEventListener('click', load);
  function stage(values) {
    const controls = [...form.elements].filter(control => control.name && control !== accountPicker);
    unstagedFields ??= new Map(controls.map(control => [control, control.value]));
    form.hidden = !values;
    if (values) for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = value;
    priceMode = 'custom';
    renderPricing();
  }

  function clearStage() {
    if (unstagedFields) for (const [control, value] of unstagedFields) control.value = value;
    unstagedFields = null;
    form.hidden = false;
    priceMode = 'custom';
    renderPricing();
  }

  /** Fills an editable paper ticket from a scanned contract. Nothing is saved until it is staged. */
  function prefill(values, accountId) {
    clearStage();
    for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = value;
    if (accounts.some(item => item.account_id === accountId)) accountPicker.value = accountId;
    renderPricing();
    feedback(status, 'Contract copied from the Options Scanner. Check the quote and account, then stage the paper draft.', 'success');
  }

  return {load, setAccounts, stage, clearStage, prefill, openDraft(proposal) {
    remember(proposal);
    confirmation = null;
    clearStage();
    feedback(status, 'Autopilot draft staged for review.', 'success');
    render();
  }, setTicker(symbol) {
    if (!unstagedFields) form.elements.ticker.value = symbol;
    renderPricing();
  }, reset() {
    activeRequest?.abort();
    activeRequest = null;
    proposals = [];
    selectedId = '';
    confirmation = null;
    stageConfirmation = null;
    stageButton.disabled = false;
    clearStage();
    form.reset();
    setAccounts([]);
    busy(review, false);
    feedback(status);
  }};
}
