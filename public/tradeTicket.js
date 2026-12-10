import {accountLabel} from './formatters.js';
import {badge, busy, confirmAction, dateLabel, emptyState, feedback, metricGrid, money, node, number, skeleton, timeLabel} from './ui.js';

const path = 'trades/proposals';
const strategyLabel = strategy => strategy === 'covered-call' ? 'Covered call' : 'Cash-secured put';
const statusLabel = proposal => ({draft: 'Draft', approved: 'Approved', rejected: 'Rejected', submitted: 'Paper submitted'})[proposal.status] ?? 'Unknown status';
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
  let accounts = [];
  let proposals = [];
  let selectedId = '';
  let confirmation = null;
  let activeRequest = null;
  let unstagedFields = null;

  function setAccounts(syncedAccounts) {
    accounts = syncedAccounts;
    accountHelp.hidden = accounts.length > 0;
    const selectedAccount = accountPicker.value;
    accountPicker.replaceChildren(new Option(accounts.length ? 'Select an account' : 'Sync a brokerage account', ''));
    for (const item of accounts) accountPicker.add(new Option(accountLabel(item.account), item.account_id));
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
    header.append(node('h3', ticket.ticker + ' · ' + strategyLabel(ticket.strategy)),
      badge(statusLabel(proposal), {approved: 'positive', submitted: 'positive', rejected: 'negative'}[proposal.status]));
    review.append(header, node('p', account ? accountLabel(account.account) : 'Synced account unavailable', 'builder-note'),
      metricGrid([['Contracts', number(ticket.contracts)], ['Strike', money(ticket.strike)],
        ['Limit credit / share', money(ticket.limitPrice)], ['Expiration', dateLabel(ticket.expiration)]]));
    if (risk.snapshotAt) review.append(node('p', 'Brokerage snapshot ' + timeLabel(risk.snapshotAt), 'builder-note'));

    const checks = node('ul', undefined, 'check-list');
    for (const check of risk.checks) {
      const labels = {pass: ['Pass', 'positive'], warning: ['Warning', 'warning'], blocked: ['Blocked', 'negative']};
      const item = node('li');
      item.append(badge(...labels[check.status]), node('span', check.message));
      checks.append(item);
    }
    review.append(node('h3', 'Risk checks'), checks);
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
      review.append(node('p', 'Confirmation expires ' + timeLabel(confirmation.expiresAt) + '.', 'builder-note'));
      actions.append(confirm, button('Refresh risk review', () => change('review')));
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
      return run(signal => api(path + '/' + encodeURIComponent(requestedId), 'GET', signal), data => {
        remember(data);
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

  form.addEventListener('submit', event => {
    event.preventDefault();
    const input = new FormData(form);
    const optionalPrice = key => input.get(key) === '' ? null : Number(input.get(key));
    const body = {accountId: input.get('accountId'), ticker: input.get('ticker'), strategy: input.get('strategy'),
      expiration: input.get('expiration'), contracts: Number(input.get('contracts')), strike: Number(input.get('strike')),
      limitPrice: Number(input.get('limitPrice')), bid: optionalPrice('bid'), ask: optionalPrice('ask'),
      earningsDate: input.get('earningsDate') || null};
    return run(signal => api(path, 'POST', signal, body), proposal => {
      remember(proposal);
      confirmation = null;
      return 'Draft saved. Review it before approval.';
    }, 'Saving draft…');
  });
  proposalPicker.addEventListener('change', () => {
    selectedId = proposalPicker.value;
    confirmation = null;
    feedback(status);
    render();
  });
  refresh.addEventListener('click', load);
  function stage(values) {
    const controls = [...form.elements].filter(control => control.name && control !== accountPicker);
    unstagedFields ??= new Map(controls.map(control => [control, control.value]));
    form.hidden = !values;
    if (values) for (const [name, value] of Object.entries(values)) form.elements.namedItem(name).value = value;
  }

  function clearStage() {
    if (unstagedFields) for (const [control, value] of unstagedFields) control.value = value;
    unstagedFields = null;
    form.hidden = false;
  }

  return {load, setAccounts, stage, clearStage, openDraft(proposal) {
    remember(proposal);
    confirmation = null;
    clearStage();
    feedback(status, 'Autopilot draft staged for review.', 'success');
    render();
  }, setTicker(symbol) {
    if (!unstagedFields) form.elements.ticker.value = symbol;
  }, reset() {
    activeRequest?.abort();
    activeRequest = null;
    proposals = [];
    selectedId = '';
    confirmation = null;
    clearStage();
    form.reset();
    setAccounts([]);
    busy(review, false);
    feedback(status);
  }};
}
