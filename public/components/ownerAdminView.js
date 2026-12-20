import {badge, busy, feedback, metricGrid, node, number, timeLabel} from '../ui.js';

const query = `SELECT username, display_name, email, role, status,
       created_at, last_login_at, login_count
FROM app_users
ORDER BY created_at DESC;`;
const filters = {all: 'All accounts', owner: 'Owners', member: 'Members', active: 'Active', disabled: 'Disabled'};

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
  const help = node('details');
  help.append(node('summary', 'Backend SQL Quick Query'), node('p', 'Run this in the Neon SQL editor to see accounts. It leaves out password hashes.'), node('pre', query));
  root.replaceChildren(node('h1', 'Users'), stats, tools, status, table, help);
  let users = [], pending, timer;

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
    const shown = users.filter(user => filter.value === 'all' || [user.role, user.status].includes(filter.value));
    const head = node('thead'), body = node('tbody'), titles = head.insertRow();
    for (const label of ['Name', 'Email', 'Role', 'Status', 'Joined', 'Last Active', 'Logins', 'Actions']) {
      const cell = node('th', label);
      cell.scope = 'col';
      if (label === 'Last Active') cell.title = 'Last sign-in';
      titles.append(cell);
    }
    for (const user of shown) {
      const row = body.insertRow(), name = node('span', undefined, 'admin-name'), actions = node('span', undefined, 'admin-actions');
      name.append(node('strong', user.displayName), node('small', '@' + user.username));
      const disabled = user.status === 'disabled', owner = user.role === 'owner';
      const toggle = action(disabled ? 'Enable' : 'Disable', user, () => call('/' + user.id + '/status', 'PATCH', {status: disabled ? 'active' : 'disabled'}));
      const revoke = action('Sign Out User', user, () => call('/' + user.id + '/revoke-sessions', 'POST'));
      toggle.disabled = user.id === me.id;
      revoke.disabled = user.id === me.id || !user.activeSessions;
      actions.append(toggle, revoke);
      for (const [label, value] of [['Name', name], ['Email', user.email ?? '—'], ['Role', badge(owner ? 'Owner' : 'Member', owner ? 'positive' : '')],
        ['Status', badge(disabled ? 'Disabled' : 'Active', disabled ? 'warning' : 'positive')], ['Joined', timeLabel(user.createdAt)],
        ['Last Active', timeLabel(user.lastLoginAt)], ['Logins', number(user.loginCount)], ['Actions', actions]]) {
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
