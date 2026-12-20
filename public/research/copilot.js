import {setupCsp} from '../cspWorkspace.js';
import * as localQuotes from '../robinhoodLocal.js';
import {cspSymbol,cspTarget} from '../csp.js';
import {previewCommand, setupAutopilot} from '../autopilot.js';

const mode = document.getElementById('research-session-mode');
const drawer = document.getElementById('advanced');
function revealManualSection() {
  const target = document.getElementById(location.hash.slice(1));
  if (target && drawer.contains(target)) drawer.open = true;
}
revealManualSection();
window.addEventListener('hashchange', revealManualSection);

async function api(path, options = {}) {
  const response = await fetch('/api/' + path, {credentials: 'same-origin', cache: 'no-store', ...options});
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload) throw new Error(payload?.error ?? 'The workspace is temporarily unavailable.');
  return payload;
}

const session = api('auth/session').then(status => {
  const connected = status.authenticated && status.mode === 'live';
  if (connected) {
    mode.textContent = 'Brokerage workspace';
    mode.dataset.tone = 'positive';
  }
  return connected;
}).catch(() => false);

function post(path, body, signal) {
  return api(path, {method: 'POST', signal, headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
}

const csp = setupCsp(document.getElementById('research-csp'), async (path,method,signal) => {
  // Delayed chains are public. Only the owner's workspace can use a Robinhood connection on this computer.
  if (await session && path.startsWith('market/chain?') && localQuotes.selected()) return localQuotes.localChain(path,signal);
  return api(path,{method,signal});
});
void session.then(async connected => {
  if (!connected) return;
  const {accounts, usd} = await api('portfolio');
  csp.setAccounts(accounts, usd);
}).catch(() => csp.setAccounts([]));
setupAutopilot(document.getElementById('research-autopilot'), {
  openCsp(prompt) {
    const ticker = cspSymbol(prompt);
    if (!ticker) return false;
    document.getElementById('research-csp').scrollIntoView();
    void csp.run(ticker, cspTarget(prompt));
    return true;
  },
  async scan(input, signal) {
    return await session ? (await post('analysis/autopilot', input, signal)).data : previewCommand(input);
  },
  async saveDraft(body, signal) { return (await post('trades/proposals', body, signal)).data; },
  reviewDraft(draft) { location.assign('/?proposal=' + encodeURIComponent(draft.id)); },
});
