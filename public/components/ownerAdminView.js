import {badge, busy, dataTable, dateLabel, feedback, metricGrid, money, node, number, timeLabel} from '../ui.js';
import {accountBook, accountFigures} from './rankedPortfolio.js';

const filters = {all: 'All accounts', owner: 'Owners', member: 'Members', bot: 'AI Bots', active: 'Active', disabled: 'Disabled'};

const percent = value => value == null ? '—' : value.toFixed(1) + '%';
const count = value => number(value ?? undefined);
function section(title, tag, ...content) {
  const block = node('section'), heading = node('h3', title);
  heading.append(badge(tag));
  block.append(heading, ...content);
  return block;
}
/** Paper and Live stay in separate sections and are never added together. */
function userSections({user, paper, live, trades = []}) {
  const about = node('p', [user.role === 'owner' ? 'Owner' : 'Member', user.status === 'disabled' ? 'Disabled' : 'Active',
    'Last seen ' + timeLabel(user.lastSeenAt), user.leaderboardOptIn ? 'On leaderboard' : 'Not on leaderboard'].join(' · '));
  const simulated = paper ? [metricGrid([['Realized P&L', money(paper.realizedPnl)], ['Return', percent(paper.returnPct)], ['Cash', money(paper.cash)],
    ['Win rate', percent(paper.winRatePct)], ['Wins / losses', count(paper.wins) + ' / ' + count(paper.losses)],
    ['Open / closed', count(paper.openTrades) + ' / ' + count(paper.closedTrades)]]), node('small', 'Saved ' + timeLabel(paper.savedAt))] :
    [node('p', 'No paper account saved yet.')];
  simulated.push(trades.length ? dataTable('Paper trades', ['Contract', 'Qty', 'Opened', 'Expires', 'Credit', 'Status', 'P&L'],
    trades.map(t => [t.ticker + (t.strike == null ? '' : ' ' + money(t.strike)) + ' ' + t.kind, count(t.contracts), dateLabel(t.openedAt), dateLabel(t.expiration),
      money(t.credit ?? undefined), t.status[0].toUpperCase() + t.status.slice(1) + (t.closedAt ? ' ' + dateLabel(t.closedAt) : ''), money(t.realizedPnl ?? undefined)]),
    {level: 'h4', numeric: [1, 4, 6]}) : node('p', 'No paper trades yet.'));
  const totals = !live ? [node('p', 'Live totals unavailable.')] :
    !live.connected && !live.closedCycles && !live.openCycles ? [node('p', 'No brokerage connected.')] :
    [metricGrid([['Net premium', money(live.netPremium)], ['Realized stock', money(live.realizedStock)], ['Win rate', percent(live.winRatePct)],
      ['Wins', count(live.wins)], ['Open / closed cycles', count(live.openCycles) + ' / ' + count(live.closedCycles)], ['Last sync', timeLabel(live.lastSyncedAt)]])];
  return [about, section('Paper', 'Simulated', ...simulated), section('Live', 'Totals only', ...totals)];
}

/** The Ranked Paper account of a bot, read-only: the same portfolio and journal the bot sees when it signs in. */
function botSections(user, account) {
  const about = node('p', undefined, 'ranked-note');
  about.append(badge('AI Bot', 'positive'), ' ' + user.bot.strategyLabel + ' · Ranked Paper, simulated · trades automatically');
  if (account.status === 'unavailable') return [about, node('p', 'Ranked Paper is not available right now.')];
  const view = {...account, bot: user.bot}, book = node('section');
  book.append(...accountBook(view));
  return [about, ...accountFigures(view), book];
}

/** Owner-only account list. The server checks the role on every request; `expired` runs when it says no. */
export function createOwnerAdmin(root, me, expired) {
  root.classList.add('owner-admin');
  const stats = node('div'), status = node('p', undefined, 'feedback'), table = node('table');
  const search = node('input'), filter = node('select'), refresh = node('button', 'Refresh'), tools = node('div', undefined, 'admin-tools');
  Object.assign(search, {type: 'search', placeholder: 'Name, username or email'});
  search.setAttribute('aria-label', 'Search users');
  filter.setAttribute('aria-label', 'Role or status');
  filter.append(...Object.entries(filters).map(([value, label]) => new Option(label, value)));
  refresh.type = 'button';
  tools.append(search, filter, refresh);
  status.setAttribute('role', 'status');
  table.setAttribute('aria-label', 'Users');
  table.className = 'admin-users';
  // Read-only drill-down: a slide-over on desktop, the shared bottom sheet on phones.
  const drawer = node('dialog', undefined, 'live-drawer user-drawer'), content = node('div', undefined, 'user-drawer-body');
  const titleId = root.id + '-drawer-title'; // one view per tab set
  drawer.setAttribute('aria-labelledby', titleId);
  drawer.append(content);
  root.replaceChildren(node('h1', 'Users'), stats, tools, status, table, drawer);
  let users = [], pending, timer, detail, opened;
  drawer.onclick = event => { if (event.target === drawer) drawer.close(); };
  drawer.onclose = () => {
    if (drawer.open) return; // already reopened
    detail?.abort();
    table.querySelector('[data-user="' + opened + '"]')?.focus();
  };
  addEventListener('hashchange', () => drawer.close()); // a modal must not outlive its view

  async function call(path, method = 'GET', body = {}, signal) {
    const response = await fetch('/api/admin/users' + path, {method, signal, credentials: 'same-origin', cache: 'no-store',
      ...(method === 'GET' ? {} : {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)})});
    if ([401, 403].includes(response.status)) { expired(); throw new Error('Owner access ended.'); }
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Could not reach the account service. Try again.');
    return data;
  }
  function action(label, user, run) {
    const button = node('button', label);
    button.type = 'button';
    button.setAttribute('aria-label', label + ': ' + user.username);
    button.onclick = async () => {
      button.disabled = true;
      try { await run(); await load(); } catch (error) { feedback(status, error.message, 'error'); button.disabled = false; }
    };
    return button;
  }
  function render() {
    const shown = users.filter(user => filter.value === 'all' || [user.role, user.status, user.bot && 'bot'].includes(filter.value));
    const head = node('thead'), body = node('tbody'), titles = head.insertRow();
    for (const label of ['Name', 'Email', 'Role', 'Status', 'Joined', 'Last seen', 'Logins', 'Actions']) {
      const cell = node('th', label);
      cell.scope = 'col';
      if (label === 'Last seen') cell.title = 'Last sign-in when no activity is recorded';
      titles.append(cell);
    }
    for (const user of shown) {
      const row = body.insertRow(), name = node('span', undefined, 'admin-name'), actions = node('span', undefined, 'admin-actions');
      name.append(node('strong', user.displayName), node('small', '@' + user.username + (user.bot ? ' · ' + user.bot.strategyLabel : '')));
      const disabled = user.status === 'disabled', owner = user.role === 'owner';
      const toggle = action(disabled ? 'Enable' : 'Disable', user, () => call('/' + user.id + '/status', 'PATCH', {status: disabled ? 'active' : 'disabled'}));
      const revoke = action('Sign Out User', user, () => call('/' + user.id + '/revoke-sessions', 'POST'));
      toggle.disabled = user.id === me.id;
      revoke.disabled = user.id === me.id || !user.activeSessions;
      const label = user.bot ? 'Portfolio' : 'Trades', view = node('button', label);
      view.type = 'button';
      view.dataset.user = user.id;
      view.setAttribute('aria-label', label + ': ' + user.username);
      view.onclick = () => void openUser(user);
      actions.append(view, toggle, revoke);
      for (const [label, value] of [['Name', name], ['Email', user.email ?? '—'], ['Role', user.bot ? badge('AI Bot', 'positive') : badge(owner ? 'Owner' : 'Member', owner ? 'positive' : '')],
        ['Status', badge(disabled ? 'Disabled' : 'Active', disabled ? 'warning' : 'positive')], ['Joined', timeLabel(user.createdAt)],
        ['Last seen', timeLabel(user.lastSeenAt ?? user.lastLoginAt)], ['Logins', number(user.loginCount)], ['Actions', actions]]) {
        const cell = row.insertCell();
        cell.dataset.label = label;
        cell.append(value);
      }
    }
    if (!shown.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = 8;
      cell.textContent = 'No matching accounts';
    }
    table.replaceChildren(head, body);
  }
  async function openUser(user) {
    detail?.abort();
    const {signal} = detail = new AbortController();
    opened = user.id;
    const close = node('button', '×', 'review-close'), head = node('div', undefined, 'drawer-heading'), title = node('h2', user.displayName + ' · @' + user.username);
    close.type = 'button';
    close.setAttribute('aria-label', user.bot ? 'Close bot portfolio' : 'Close user trades');
    close.onclick = () => drawer.close();
    title.id = titleId;
    head.append(title, close);
    const note = node('p', user.bot ? 'Loading portfolio…' : 'Loading trades…', 'feedback');
    note.setAttribute('role', 'status');
    content.replaceChildren(head, note);
    if (!drawer.open) drawer.showModal();
    try {
      const data = await call('/' + user.id + (user.bot ? '/ranked' : '/trades'), 'GET', undefined, signal);
      if (!signal.aborted) content.replaceChildren(head, ...(user.bot ? botSections(user, data) : userSections(data)));
    } catch (error) {
      if (!signal.aborted) feedback(note, error.message, 'error');
    }
  }
  async function load() {
    pending?.abort();
    const {signal} = pending = new AbortController();
    busy(root, true);
    try {
      const data = await call('?' + new URLSearchParams({search: search.value}), 'GET', undefined, signal);
      users = data.users;
      stats.replaceChildren(metricGrid([['Total Users', number(data.stats.totalUsers)], ['Members', number(data.stats.membersCount)],
        ['New (7d)', number(data.stats.newLast7Days)], ['Active (24h)', number(data.stats.activeLast24Hours)]]));
      feedback(status);
      render();
    } catch (error) {
      if (!signal.aborted) feedback(status, error.message, 'error');
    } finally {
      if (!signal.aborted) busy(root, false);
    }
  }
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  filter.onchange = render;
  refresh.onclick = load;
  return {load};
}
