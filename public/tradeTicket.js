import {accountLabel, currency} from './formatters.js';

const path = 'trades/proposals';
const strategyLabel = strategy => strategy === 'covered-call' ? 'Covered call' : 'Cash-secured put';
const statusLabel = proposal => proposal.status === 'submitted' ? 'Paper submitted' : proposal.status;
const summary = ({ticket}) => `${ticket.ticker} · ${strategyLabel(ticket.strategy)} · ${ticket.expiration} · ${currency(ticket.strike)}`;

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function setupTradeTicket(api) {
  const form = document.getElementById('trade-ticket-form');
  const fields = document.getElementById('trade-ticket-fields');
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

  function setAccounts(syncedAccounts) {
    accounts = syncedAccounts;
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

  function button(label, handler) {
    const control = element('button', label);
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
    if (!proposal) return;
    const {ticket, risk_checks: risk} = proposal;
    const account = accounts.find(item => item.account_id === proposal.account_id);
    review.append(element('h3', summary(proposal)),
      element('p', `${statusLabel(proposal)} · ${account ? accountLabel(account.account) : proposal.account_id} · ` +
        `${ticket.contracts} contract(s) at ${currency(ticket.limitPrice)} credit per share`));
    if (risk.snapshotAt) review.append(element('p', 'Brokerage snapshot ' + new Date(risk.snapshotAt).toLocaleString()));

    const checks = document.createElement('ul');
    for (const check of risk.checks) {
      const label = {pass: 'Pass', warning: 'Warning', blocked: 'Blocked'}[check.status];
      const item = element('li', `${label} · ${check.message}`);
      item.dataset.check = check.status;
      checks.append(item);
    }
    review.append(checks);
    if (proposal.status === 'submitted' || proposal.status === 'rejected') return;

    const actions = document.createElement('div');
    actions.className = 'builder-actions';
    if (confirmation?.id === proposal.id) {
      const action = proposal.status === 'draft' ? 'approve' : 'submit';
      const warnings = risk.checks.some(check => check.status === 'warning');
      const confirm = button(action === 'approve' ? 'Approve proposal' : 'Confirm paper submission', () =>
        change(action, {confirmationToken: confirmation.token, acknowledgeWarnings: acknowledge.checked,
          ...(action === 'submit' ? {mode: 'paper'} : {})}));
      const acknowledge = document.createElement('input');
      acknowledge.type = 'checkbox';
      if (warnings) {
        const label = document.createElement('label');
        acknowledge.disabled = activeRequest !== null;
        label.append(acknowledge, ' I reviewed and accept the warnings.');
        actions.append(label);
        confirm.disabled = true;
        acknowledge.addEventListener('change', () => {confirm.disabled = !acknowledge.checked;});
      }
      review.append(element('p', 'Confirmation expires at ' + new Date(confirmation.expiresAt).toLocaleTimeString()));
      actions.append(confirm, button('Refresh risk review', () => change('review')));
    } else {
      actions.append(button(proposal.status === 'draft' ? 'Review for approval' : 'Review for paper submission',
        () => change('review')));
    }
    actions.append(button('Reject proposal', () => change('reject')));
    review.append(actions);
  }

  async function run(request, onSuccess) {
    if (activeRequest) return;
    const controller = new AbortController();
    activeRequest = controller;
    status.textContent = 'Working…';
    render();
    try {
      const {data} = await request(controller.signal);
      if (!controller.signal.aborted) status.textContent = onSuccess(data);
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.data?.risk_checks) {
          const proposal = proposals.find(item => item.id === selectedId);
          if (proposal) remember({...proposal, risk_checks: error.data.risk_checks});
        }
        confirmation = null;
        status.textContent = error.message;
      }
    } finally {
      if (activeRequest === controller) {
        activeRequest = null;
        render();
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
    });
  }

  function load() {
    return run(signal => api(path, 'GET', signal), data => {
      proposals = data;
      if (!proposals.some(item => item.id === selectedId)) selectedId = proposals[0]?.id ?? '';
      confirmation = null;
      return '';
    });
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
    });
  });
  proposalPicker.addEventListener('change', () => {
    selectedId = proposalPicker.value;
    confirmation = null;
    status.textContent = '';
    render();
  });
  refresh.addEventListener('click', load);
  return {load, setAccounts, reset() {
    activeRequest?.abort();
    activeRequest = null;
    proposals = [];
    selectedId = '';
    confirmation = null;
    form.reset();
    setAccounts([]);
    status.textContent = '';
  }};
}
