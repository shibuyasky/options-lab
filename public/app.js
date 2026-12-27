import {setupMobileShell} from './mobileShell.js';
import {latestRequest} from './lib/safeFetch.js';
import {normalizeAccounts, selectAccount} from './accountState.js';
import {setupAttention} from './accountAttention.js';
let optionQuotes = false;
import {accountLabel} from './formatters.js';
import * as localQuotes from './robinhoodLocal.js';
import {badge, busy, confirmAction, dataTable, dateLabel, emptyState, feedback, money, node, number, skeleton, timeLabel} from './ui.js';
import {setupStrategyBuilder} from './strategyBuilder.js';
import {setupPortfolioInsights} from './portfolioInsights.js';
import {setupWheelTracker} from './wheelTracker.js';
import {setupTradeTicket} from './tradeTicket.js';
import {setupOptionStrategyLab} from './components/optionStrategyLab.js';
import {presets} from './components/strategyPresets.js';
import {setupStagedGuardrail, ticketValues} from './components/stagedGuardrail.js';
import {setupLeaderboard} from './components/leaderboardView.js';
import {setupTraders} from './components/tradersBoard.js';
import {setupAccount, switchAccount} from './components/authModal.js';
import {keepAccount} from './accountSync.js';
import {createOwnerAdmin} from './components/ownerAdminView.js';
import {setupWorkspaceTabs} from './workspaceTabs.js';
import {setupPaperWorkspace} from './paperWorkspace.js';
import {checkPaper, setupPaperDesk} from './paperDesk.js';
import {setupNotificationCenter} from './components/notificationCenter.js';
import {paperLots} from './components/ccSignals.js';
import {setupTerminal} from './terminal.js';
import {setupCsp} from './cspWorkspace.js';
import {cspSymbol,cspTarget} from './csp.js';
import {setupAutopilot} from './autopilot.js';
import {setupPortfolioOverview} from './portfolioOverview.js';
import {setupLiveMode} from './liveMode.js';
import {liveFills} from './liveFills.js';
import {tickerForm} from './tickerSuggest.js';
import {parseTickers} from './tickerChips.js';
import {createTradeStats, parseInspect, syncedTrade} from './components/tradeStatsDrawer.js';
let portfolioConnected=false;
// Signed-in state from the last session check. Paper hides the Live workspace, so its visibility cannot stand in for this.
let sessionAuthenticated = false;
let brokerUsd = null, ledger = {}, accountState = selectAccount([]);
function publishAccount() {
  accountState = selectAccount(syncedAccounts, brokerUsd, ledger);
  if (workspace.hidden) return;
  const {net, buyingPower:power, freeCash:free, marginDebit, collateral, active, realized, partial} = accountState;
  document.getElementById('ledger-state').textContent = active == null && realized == null ? '' :
    'USD · '+(active ?? '—')+' active · Realized premium · 30d '+money(realized);
  terminal.setAccount({net,power,free,marginDebit,collateral,active,realized,
    scope:partial ? ' · partial' : syncedAccounts.length > 1 ? ' · all' : ''});
}
let syncedAccounts=[];
let portfolioSyncAvailable=false;
let brokerageSyncing=false;
function updateSyncButton() {
  const button = document.getElementById('sync-broker');
  button.disabled = !portfolioSyncAvailable || brokerageSyncing;
  button.textContent = brokerageSyncing ? 'Syncing…' : 'Sync now';
  button.title = portfolioSyncAvailable ? 'Sync portfolio' : 'Connect a brokerage first';
  document.getElementById('sync-help').textContent = portfolioSyncAvailable ? '' : 'Connect a brokerage first';
}
const authOrigin = 'https://shibuyasky.us.auth0.com';
const previewOrigin = 'https://optionslab-preview.vercel.app';
function previewEntry() {
  const target = new URL('/', previewOrigin);
  const query = new URLSearchParams(location.search);
  const symbol = query.get('symbol');
  if (query.get('wheel') === 'robinhood' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(symbol ?? '')) {
    target.searchParams.set('wheel', 'robinhood');
    target.searchParams.set('symbol', symbol);
  }
  return target.href;
}
const redirectUri = new URL('/', location.origin).href;
const transactionKey = 'options-lab.pkce';
const status = document.getElementById('status');
const login = document.getElementById('login');
const logout = document.getElementById('logout');
const retry = document.getElementById('retry');
const workspace = document.getElementById('workspace');
const sessionGate = document.getElementById('session-gate');
const terminalHome = document.getElementById('terminal-home');
const sessionControls = document.getElementById('session-controls');
const sessionFeedback = document.getElementById('session-feedback');
const paperWorkspace = document.getElementById('paper-workspace');
let brokerageSession = new AbortController();

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function api(path, options) {
  return fetch('/api/auth/' + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...options,
  });
}

function post(path, headers) {
  return api(path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', ...headers},
    body: '{}',
  });
}

class AuthRequestError extends Error {}

async function requireAuthSuccess(response, fallback) {
  if (response.ok) return;
  const failure = await response.json().catch(() => null);
  throw new AuthRequestError(typeof failure?.error === 'string' && failure.error ? failure.error : fallback);
}

async function readConfig(signal, allowPreviewEntry = false) {
  const response = await api('config', {signal});
  await requireAuthSuccess(response, 'Browser sign-in is temporarily unavailable.');
  const config = await response.json();
  if (config?.configured === false) {
    if (config.error) throw new AuthRequestError(config.error);
    return null;
  }
  if (config?.configured !== true) throw new AuthRequestError('Sign-in returned an unexpected response.');
  if (![authOrigin, authOrigin + '/'].includes(config.issuer)) {
    throw new AuthRequestError('OIDC_ISSUER must match the Auth0 tenant allowed by public/app.js and the connect-src policy in vercel.json. Update both files when changing tenants.');
  }
  if (typeof config.audience !== 'string' || !config.audience || /\s/.test(config.audience) ||
      [authOrigin, authOrigin + '/', config.clientId].includes(config.audience)) {
    throw new AuthRequestError('Set OIDC_AUDIENCE to the exact API Identifier in Auth0 > APIs, including any trailing slash, not the tenant URL or SPA client ID.');
  }
  if (typeof config.clientId !== 'string' || !config.clientId.trim()) {
    throw new AuthRequestError('Set OIDC_CLIENT_ID to the Auth0 SPA client ID.');
  }
  if (config.appOrigin !== location.origin) {
    // Permit navigation only. A callback must always complete on its original host.
    if (allowPreviewEntry && config.appOrigin === previewOrigin &&
        /^https:\/\/options(?:-lab)?-[a-z0-9-]+-kevinmontoya459-5762\.vercel\.app$/.test(location.origin)) {
      return {aliasOnly:true};
    }
    throw new AuthRequestError('Set APP_ORIGIN to this deployment’s exact HTTPS origin without a trailing slash. Register ' + redirectUri + ' in the Auth0 SPA Allowed Callback URLs.');
  }
  return {...config, aliasOnly:false};
}

async function startLogin(reportError = false) {
  const {signal} = brokerageSession;
  login.disabled = true;
  feedback(status, 'Opening sign-in…', 'loading');
  try {
    const config = await readConfig(signal, true);
    if (signal.aborted) return;
    if (config?.aliasOnly) {
      location.assign(previewEntry());
      return;
    }
    if (!config) throw new AuthRequestError('Browser sign-in is unavailable on this deployment.');
    const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const authorize = new URL('/authorize', authOrigin);
    authorize.search = new URLSearchParams({
      response_type: 'code',
      client_id: config.clientId,
      redirect_uri: redirectUri,
      audience: config.audience,
      scope: 'openid',
      // Sign-out leaves the Auth0 and Google sessions alive; without this they silently reuse the last account.
      prompt: 'login select_account',
      state,
      code_challenge: base64url(new Uint8Array(digest)),
      code_challenge_method: 'S256',
    });
    if (signal.aborted) return;
    sessionStorage.setItem(transactionKey, JSON.stringify({
      state, verifier, clientId: config.clientId, issuer: config.issuer,
      audience: config.audience, redirectUri, createdAt: Date.now(),
      wheelSymbol: new URLSearchParams(location.search).get('wheel')==='robinhood'
        ? new URLSearchParams(location.search).get('symbol') || 'NVDA' : null,
    }));
    location.assign(authorize.href);
  } catch (error) {
    if (reportError === true && !signal.aborted) throw error;
    if (!signal.aborted) feedback(status, error instanceof AuthRequestError ? error.message : 'Could not start sign-in. Try again.', 'error');
  } finally {
    if (!signal.aborted) login.disabled = false;
  }
}

async function completeLogin(params) {
  const saved = sessionStorage.getItem(transactionKey);
  sessionStorage.removeItem(transactionKey);
  const transaction = JSON.parse(saved);
  const code = params.get('code');
  if (!transaction || params.getAll('state').length !== 1 || params.get('state') !== transaction.state ||
      Date.now() - transaction.createdAt > 10 * 60 * 1000) {
    throw new Error('Invalid sign-in response');
  }
  if (params.has('error')) {
    throw new AuthRequestError('Auth0 could not complete sign-in. Check OIDC_ISSUER and the exact OIDC_AUDIENCE API Identifier, and register ' + redirectUri + ' in the SPA Allowed Callback URLs. Then try again.');
  }
  if (params.getAll('code').length !== 1 || !code) throw new Error('Invalid sign-in response');

  const config = await readConfig();
  if (!config || config.clientId !== transaction.clientId || config.issuer !== transaction.issuer ||
      config.audience !== transaction.audience || redirectUri !== transaction.redirectUri) {
    throw new AuthRequestError('Sign-in configuration changed. Start sign-in again.');
  }
  const response = await fetch(new URL('/oauth/token', authOrigin), {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      redirect_uri: redirectUri,
      code,
      code_verifier: transaction.verifier,
    }),
  });
  if (!response.ok) throw new Error('Token exchange failed');
  const {access_token: token} = await response.json();
  if (typeof token !== 'string' || !token) throw new Error('Access token missing');
  const session = await post('session', {Authorization: 'Bearer ' + token});
  await requireAuthSuccess(session, 'Could not complete sign-in. Try again.');
  if (/^[A-Z][A-Z0-9.-]{0,14}$/.test(transaction.wheelSymbol??'')) {
    history.replaceState(null,'','/?wheel=robinhood&symbol='+transaction.wheelSymbol);
  }
}

function resetWorkspace() {
  brokerageSession.abort();
  brokerageSession = new AbortController();
  sessionControls.hidden = true;
  workspace.hidden = true;
  resetBrokerage();
  scanner.reset();
  insightsAutopilot.reset();
  overview.reset();
  strategyBuilder.reset();
  portfolioInsights.reset();
  wheelTracker.reset();
  tradeTicket.reset();
  workspaceTabs.reset();
  csp.reset();
}

function openPaper() {
  liveMode.cancel();
  if (!paperWorkspace.hidden) return;
  const signedIn = sessionAuthenticated;
  const board = new URL(location.href).hash.split('?')[0] === '#leaderboard';
  resetWorkspace();
  sessionControls.hidden = !signedIn;
  sessionGate.hidden = true;
  terminalHome.hidden = true;
  paperWorkspace.hidden = false;
  showStack(board ? 'leaderboard' : 'paper');
  terminal.setMode('paper');
  paper.open(terminal.selectedSymbol());
  paperDesk.reset(signedIn || robinhoodSelected());
  ccAlerts.update();
  document.getElementById('paper-heading').focus();
}

/** `known`: a session read moments ago, so opening Live asks for it once. */
async function renderSession(message, requestedView, known) {
  resetWorkspace();
  const {signal} = brokerageSession;
  localQuotesOffered = false;
  localQuotesState = 'off';
  paperWorkspace.hidden = true;
  sessionGate.hidden = false;
  terminalHome.hidden = false;
  terminal.setMode('preview');
  paper.preview();
  ccAlerts.update();
  feedback(status, 'Checking live workspace availability…', 'loading');
  login.disabled = false;
  login.hidden = true;
  retry.hidden = true;
  let session;
  try {
    if (known) session = known;
    else {
      const response = await api('session', {signal});
      if (!response.ok) throw new Error();
      session = await response.json();
    }
    if (signal.aborted) return;
    if (typeof session?.capabilities?.snaptrade !== 'boolean') throw new Error();
    optionQuotes = session.mode === 'live' && session.authenticated && session.capabilities.optionQuotes === true;
    if (session.mode === 'demo') {
      const degraded = session.workspace.state === 'unavailable';
      const config = !session.authenticated && session.capabilities.signIn && await readConfig(signal, true);
      if (signal.aborted) return;
      login.dataset.aliasOnly = String(Boolean(config?.aliasOnly));
      login.textContent = config?.aliasOnly ? 'Open Preview Alias' : 'Sign in to live workspace';
      login.hidden = !config;
      retry.hidden = !degraded;
      sessionAuthenticated = session.authenticated === true;
      sessionControls.hidden = !sessionAuthenticated;
      ccAlerts.update();
      document.getElementById('role').textContent = session.user?.role ?? '';
      feedback(status, config?.aliasOnly ? 'Open the fixed Preview address to sign in securely.' : message || (degraded ? 'Live workspace temporarily unavailable. You can launch the paper workspace now.' :
        config ? 'Launch the paper workspace or sign in to connect a brokerage.' : 'Paper workspace ready.'));
      return;
    }
    if (session.mode !== 'live' || !session.authenticated || typeof session.user?.role !== 'string') throw new Error();
  } catch {
    if (signal.aborted) return;
    sessionAuthenticated = false;
    ccAlerts.update();
    feedback(status, 'Live workspace temporarily unavailable. You can launch the paper workspace now.');
    retry.hidden = false;
    return;
  }
  document.getElementById('role').textContent = session.user.role;
  if (session.user.id) workspaceTabs.setUser(session.user.id);
  sessionAuthenticated = true;
  sessionControls.hidden = false;
  if (requestedView === 'paper' && location.hash.split('/')[0] === '#paper') return openPaper();
  document.getElementById('connect-broker').hidden = !session.capabilities.snaptrade;
  document.getElementById('sync-broker').hidden = !session.capabilities.snaptrade;
  feedback(sessionFeedback, message, message ? 'error' : '');
  localQuotesOffered = session.capabilities.localQuotes === true;
  if (!localQuotesOffered) localQuotes.forget();
  const localCheck = checkLocalQuotes(signal);
  // Only a tab that already uses the connector waits for it. Otherwise it joins when it answers.
  if (robinhoodSelected() || new URL(location.href).searchParams.get('wheel') === 'robinhood') await localCheck;
  if (signal.aborted) return;
  sessionGate.hidden = true;
  terminalHome.hidden = true;
  workspace.hidden = false;
  stackBoard.hidden = true;
  terminal.setMode('live');
  if (new URL(location.href).hash.split('?')[0] === '#leaderboard') document.getElementById('tab-leaderboard').click();
  if (location.hash === '#admin-users') document.getElementById('tab-admin')?.click();
  // Wait for loadBrokerage before classifying a pinned symbol as unheld.
  void strategyBuilder.load();
  const url = new URL(location.href);
  const requestedDraft = url.searchParams.get('proposal');
  if (url.searchParams.get('wheel') === 'robinhood') {
    const ticker = url.searchParams.get('symbol') ?? '';
    url.searchParams.delete('wheel');
    url.searchParams.delete('symbol');
    history.replaceState(null,'',url);
    terminal.selectSymbol(/^[A-Z][A-Z0-9.-]{0,14}$/.test(ticker) ? ticker : 'NVDA');
    if (robinhoodSelected() || !localQuotesShown()) openOptionLab();
    else showRobinhoodSettings(false);
  }
  if (/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(requestedDraft ?? '')) {
    document.getElementById('tab-ticket').click();
    void tradeTicket.load(requestedDraft);
  } else void tradeTicket.load();
  if (url.searchParams.get('broker') === 'connected' && session.capabilities.snaptrade) {
    url.searchParams.delete('broker');
    history.replaceState(null, '', url);
    await syncBrokerage(true);
  } else {
    await Promise.all([loadBrokerage(), wheelTracker.load()]);
  }
}

login.addEventListener('click', startLogin);
document.getElementById('launch-paper').addEventListener('click', () => openPaper());
document.getElementById('switch-paper').addEventListener('click', () => openPaper());
document.getElementById('leave-paper').addEventListener('click', () => liveMode.open());
retry.addEventListener('click', () => renderSession(''));
logout.addEventListener('click', async () => {
  logout.disabled = true;
  try {
    if(robinhoodSelected()) await localQuotes.disconnect().catch(()=>{});
    const response = await post('logout');
    if (response.status !== 401) await requireAuthSuccess(response, 'Could not confirm sign-out. Try again.');
    try { localQuotes.forget(); } catch { /* Storage may be disabled. */ }
    if (document.body.dataset.account) return switchAccount(null);
    sessionAuthenticated = false;
    showQuoteSource();
    await renderSession('Signed out.');
  } catch (error) {
    const message = error instanceof AuthRequestError ? error.message : 'Could not confirm sign-out. Try again.';
    if (!workspace.isConnected) return alert(message); // Only the owner's page has the sign-in card.
    await renderSession(message);
  } finally {
    logout.disabled = false;
  }
});

async function initialize() {
  const params = new URLSearchParams(location.search);
  // Stored intent must never replay a sign-in or brokerage redirect on load.
  // Keep PKCE only long enough to validate an actual OAuth callback.
  for (const storageName of ['localStorage', 'sessionStorage']) {
    try {
      const storage = globalThis[storageName];
      storage.removeItem('options-lab.connect-live');
      // Remove legacy intent flags without touching saved workspace data.
      const staleKeys = [];
      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        if (/^options[-_.]?lab[.:_-]/i.test(key ?? '') &&
            /(?:pending|login|redirect|connect[-_.]?live)/i.test(key)) staleKeys.push(key);
      }
      for (const key of staleKeys) storage.removeItem(key);
      if (storageName === 'localStorage' || (!params.has('code') && !params.has('state'))) {
        storage.removeItem(transactionKey);
      }
    } catch { /* Storage can be disabled by the browser. */ }
  }
  let message = '';
  if (params.has('code') || params.has('error') || params.has('state')) {
    history.replaceState(null, '', redirectUri);
    try {
      await completeLogin(params);
    } catch (error) {
      message = error instanceof AuthRequestError ? error.message : 'Could not complete sign-in. Try again.';
    } finally {
      // Failed callbacks must not leave a transaction available for replay.
      try { sessionStorage.removeItem(transactionKey); } catch { /* Storage may be disabled. */ }
    }
  }
  if (paperWorkspace.hidden) await renderSession(message, initialHash);
  if (initialHash && location.hash.split('/')[0] === '#' + initialHash) routeHash(initialHash);
}


async function brokerApi(path, method = 'GET', signal, body = {}) {
  if (path.startsWith('market/chain?') && robinhoodSelected()) return localQuotes.localChain(path,signal);
  return serverApi(path, method, signal, body);
}
async function serverApi(path, method = 'GET', signal, body = {}) {
  const response = await fetch('/api/' + path, {
    method, signal, credentials: 'same-origin', cache: 'no-store',
    ...(method !== 'GET' ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}),
  });
  const payload = await response.json().catch(error => {
    if (signal?.aborted || error?.name === 'AbortError') throw error;
    return null;
  });
  if (!response.ok || !payload) {
    const message = response.status === 401 ? 'Your session has expired. Sign in again to continue.' :
      response.status === 429 && !payload?.code ? 'Too many requests. Wait a moment and try again.' :
      payload?.error === 'Request rejected or service unavailable' ? null : payload?.error;
    const error = new Error(message || 'Could not complete the request. Try again.');
    error.data = payload?.data;
    error.status = response.status;
    error.code = payload?.code;
    if (response.status === 429) {
      const retry = response.headers.get('Retry-After') ?? payload?.retryAfter;
      error.retryAfter = Number(retry) || (Date.parse(retry)-Date.now())/1000;
    }
    throw error;
  }
  return payload;
}

const brokerStatus = document.getElementById('broker-status');
const rhConnect=document.getElementById('rh-connect'), rhDisconnect=document.getElementById('rh-disconnect');
const rhStatus=document.getElementById('rh-status');
const wheelAccess=document.getElementById('wheel-access');
const wheelHoldings=document.getElementById('wheel-holdings');
const rhQuotes=document.getElementById('rh-quotes');
// The server offers the connector to the owner only while it has no live option feed of its own. A phone cannot run it.
let localQuotesOffered=false, localQuotesState='off';
const desktop=matchMedia('(min-width: 768px)');
const localQuotesShown=()=>localQuotesOffered && desktop.matches;
async function checkLocalQuotes(signal=brokerageSession.signal) {
  if(!localQuotesShown()) return;
  const state=await localQuotes.check(signal);
  if(signal.aborted) return;
  localQuotesState=state;
  showQuoteSource();
}
const recheckLocalQuotes=()=>{ if(!document.hidden && !workspace.hidden) void checkLocalQuotes(); };
setInterval(recheckLocalQuotes,5*60_000);
document.addEventListener('visibilitychange',recheckLocalQuotes);
desktop.addEventListener('change',()=>{showQuoteSource();recheckLocalQuotes();});
function showRobinhoodSettings(open=true) {
  document.getElementById('tab-portfolio').click();
  if(open) rhQuotes.open=true;
  const target=open ? rhConnect : rhQuotes.querySelector('summary');
  target.focus();
  target.scrollIntoView({block:'center'});
}
wheelAccess.onclick=()=>workspace.hidden ? liveMode.open() : showRobinhoodSettings();
wheelHoldings.onchange=()=>{
  const selected=wheelHoldings.selectedOptions[0];
  if(selected?.value) {
    terminal.selectSymbol(selected.value);
    optionLab.setHoldingBasis(Number(selected.dataset.basis));
  }
  wheelHoldings.value='';
};
function robinhoodSelected() {
  return localQuotes.selected();
}
function showQuoteSource() {
  rhDisconnect.hidden = !robinhoodSelected();
  rhQuotes.hidden = !localQuotesShown();
  rhStatus.textContent=localQuotesState==='reconnect' ? 'Reconnect needed' : robinhoodSelected() ? 'Connected' : 'Not connected';
  rhStatus.dataset.state=localQuotesState;
  const signedIn=sessionAuthenticated;
  wheelAccess.hidden=signedIn && !localQuotesShown();
  document.getElementById('wheel-feed-status').textContent=!paperWorkspace.hidden ? 'Practice chain · modeled exercises in Radar only. No market picks.' :
    !signedIn ? 'Practice chain · Simulated contracts cannot qualify.' :
    robinhoodSelected() ? 'Robinhood selected · Live during regular hours · Closing review after hours' :
    localQuotesShown() ? 'Robinhood quotes not connected · Portfolio sync is separate.' : 'Quotes come from the server. Each chain names its feed.';
  wheelAccess.textContent=!signedIn ? 'Sign in for quotes' : robinhoodSelected() ? 'Manage Robinhood' : 'Connect Robinhood quotes';
}
showQuoteSource();
rhConnect.onclick=async()=>{
  rhConnect.disabled=true;
  try {
    rhStatus.textContent='Opening the local connector…';
    await localQuotes.connect(document.getElementById('lab-symbol').value.trim().toUpperCase());
  } catch(e) {rhStatus.textContent=e.message;} finally {rhConnect.disabled=false;}
};
rhDisconnect.onclick=async()=>{
  try {
    await localQuotes.disconnect();
    location.reload();
  } catch(e) {showQuoteSource();rhStatus.textContent=e.message;}
};
const brokerTables = document.getElementById('broker-tables');
const brokerConnection = document.getElementById('broker-connection');
const brokerSnapshot = document.getElementById('broker-snapshot');
const connectBroker = document.getElementById('connect-broker');

const LIVE_SYNC_INTERVAL_MS = 10 * 60 * 1000;
let lastSyncedTimestampMs = null;
let balanceTimestampMs = null;
let positionTimestampMs = null;
const portfolioRequests = latestRequest();
let liveSyncTimerId = null;
let liveTickerTimerId = null;
let liveSyncPaused = false;
let liveBackoffMs = LIVE_SYNC_INTERVAL_MS;
let lastSyncAttemptMs = 0;
let prevNetLiquidity = null;
let prevDailyTheta = null;
// Change since the previous sync; null until two syncs have been seen.
let lastNetMove = null;
let lastThetaMove = null;
// Live estimate from the overview's market marks: broker net liquidity moved by repriced holdings.
let liveNet = null;
let movedOnly = false;
const DOT = ' · ';

function formatElapsedAgo(ms) {
  if (!Number.isFinite(ms) || ms > Date.now()+5000) return 'time unknown';
  const sec = Math.floor((Date.now() - ms) / 1000);
  if (sec < 3) return 'just now';
  if (sec < 60) return sec+'s ago';
  if (sec < 3600) return Math.floor(sec/60)+'m ago';
  if (sec < 86400) return Math.floor(sec/3600)+'h ago';
  return Math.floor(sec/86400)+'d ago';
}

function netLiqParts() {
  const parts = [movementPill('Net liq', lastNetMove)];
  if (liveNet) {
    const estimate = node('span', 'Market estimate '+money(liveNet.value));
    estimate.title = liveNet.marked+' of '+liveNet.total+' holdings repriced · '+timeLabel(liveNet.asOf);
    parts.push(estimate);
  }
  return parts;
}

function updateLiveNetLiquidity(live) {
  liveNet = live && Number.isFinite(live.value) ? live : null;
  // Only the Net Liq parts are replaced so the pause and filter buttons keep focus between ticks.
  document.getElementById('live-net-liq')?.replaceChildren(...netLiqParts());
}

function movementPill(label, change, suffix = '') {
  if (change !== null) change = Math.round(change * 100) / 100 || 0;
  const pill = node('span', undefined, 'delta-pill ' + (change > 0 ? 'delta-up' : change < 0 ? 'delta-down' : 'delta-flat'));
  pill.textContent = label + ' Δ ' + (change === null ? '—' : (change > 0 ? '+' : change < 0 ? '−' : '') + money(Math.abs(change)) + suffix);
  pill.title = 'Change since the previous sync';
  return pill;
}

function applyMovedOnlyFilter() {
  const rows = document.querySelectorAll('#broker-tables [data-tracked]');
  // Only rows with a tracked value can be hidden; headers, notes and empty states stay visible.
  rows.forEach(tr => tr.classList.toggle('pos-unmoved-hidden', movedOnly && tr.dataset.tracked === '1' && tr.dataset.moved !== '1'));
  return Array.from(rows).reduce((n, row) => n + Number(row.dataset.moves || 0), 0);
}

/** Record fresh telemetry from a sync and show how it moved since the last one. */
function recordPortfolioMovement(netLiq, theta) {
  const next = Number.isFinite(netLiq) ? netLiq : null;
  const nextTheta = Number.isFinite(theta) ? theta : null;
  lastNetMove = next !== null && prevNetLiquidity !== null ? next - prevNetLiquidity : null;
  lastThetaMove = nextTheta !== null && prevDailyTheta !== null ? nextTheta - prevDailyTheta : null;
  renderPortfolioMovement(next, nextTheta);
}

function liveStatusText() {
  return (liveSyncPaused ? 'Paused' + DOT : '') + 'Synced ' + formatElapsedAgo(lastSyncedTimestampMs) +
    DOT + 'Broker balances ' + formatElapsedAgo(balanceTimestampMs) +
    DOT + 'Positions ' + formatElapsedAgo(positionTimestampMs);
}

function renderLiveTicker() {
  const age = document.getElementById('account-age');
  if (!portfolioConnected || workspace.hidden) return;
  const oldest = Math.min(balanceTimestampMs, positionTimestampMs);
  const stale = [lastSyncedTimestampMs, oldest].some(ms =>
    !Number.isFinite(ms) || ms > Date.now()+5000 || Date.now()-ms > LIVE_SYNC_INTERVAL_MS);
  age.textContent = 'Synced '+formatElapsedAgo(lastSyncedTimestampMs) +
    DOT+'Broker '+formatElapsedAgo(oldest);
  age.title = liveStatusText();
  age.dataset.stale = String(stale);
  brokerSnapshot.textContent = liveStatusText();
}

function renderPortfolioMovement(netLiq, theta) {
  const container = document.getElementById('live-sync-telemetry');
  if (!container) return;
  container.hidden = !portfolioConnected;
  if (!portfolioConnected) { container.replaceChildren(); return; }
  prevNetLiquidity = Number.isFinite(netLiq) ? netLiq : null;
  prevDailyTheta = Number.isFinite(theta) ? theta : null;
  const metrics = node('div', undefined, 'live-metrics-group');
  const net = node('span', undefined, 'live-net-liq');
  net.id = 'live-net-liq';
  net.append(...netLiqParts());
  metrics.append(net,
    node('span', 'Daily Theta ' + (prevDailyTheta === null ? '—' : money(prevDailyTheta) + '/d')), movementPill('Theta', lastThetaMove, '/d'));
  const actions = node('div', undefined, 'live-actions-group');
  const toggle = node('button', liveSyncPaused ? 'Resume live sync' : 'Pause live sync');
  toggle.type = 'button';
  toggle.id = 'toggle-live-stream';
  toggle.setAttribute('aria-pressed', String(liveSyncPaused));
  toggle.addEventListener('click', () => {
    liveSyncPaused = !liveSyncPaused;
    renderLiveTicker();
    renderPortfolioMovement(prevNetLiquidity, prevDailyTheta);
    scheduleLiveSyncLoop();
  });
  const moved = applyMovedOnlyFilter();
  const filter = node('button', 'Moved only (' + moved + ')');
  filter.type = 'button';
  filter.id = 'toggle-moved-only';
  filter.setAttribute('aria-pressed', String(movedOnly));
  filter.title = 'Show only holdings whose value changed at the last sync';
  filter.addEventListener('click', () => {
    movedOnly = !movedOnly;
    renderPortfolioMovement(prevNetLiquidity, prevDailyTheta);
  });
  actions.append(toggle, filter);
  container.replaceChildren(metrics, actions);
}

function stopLiveSyncLoop() {
  if (liveSyncTimerId) { clearTimeout(liveSyncTimerId); liveSyncTimerId = null; }
  if (liveTickerTimerId) { clearInterval(liveTickerTimerId); liveTickerTimerId = null; }
}

function scheduleLiveSyncLoop() {
  stopLiveSyncLoop();
  if (!portfolioSyncAvailable) return;
  liveTickerTimerId = setInterval(renderLiveTicker, 1000);
  if (liveSyncPaused || document.hidden) return;
  liveSyncTimerId = setTimeout(async () => {
    liveSyncTimerId = null;
    await syncBrokerage();
    if (!liveSyncTimerId) scheduleLiveSyncLoop();
  }, lastSyncAttemptMs ? Math.max(1000, lastSyncAttemptMs + liveBackoffMs - Date.now()) : liveBackoffMs);
}

if (!window.__optionsLabVisibilityBound) {
  window.__optionsLabVisibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && portfolioSyncAvailable && !liveSyncPaused && Date.now() - lastSyncAttemptMs >= liveBackoffMs) {
      void syncBrokerage();
    }
    scheduleLiveSyncLoop();
  });
}

function updateConnectionStatus(connected, syncedAt, balancesAsOf, positionsAsOf) {
  brokerConnection.innerHTML = connected
    ? '<span class="live-badge"><span class="live-dot" aria-hidden="true"></span>Connected</span>'
    : portfolioSyncAvailable ? 'Connection pending' : 'Disconnected';
  brokerConnection.dataset.tone = connected ? 'positive' : '';
  connectBroker.hidden = Boolean(connected) || document.getElementById('sync-broker').hidden;
  lastSyncedTimestampMs = Date.parse(syncedAt ?? '');
  balanceTimestampMs = Date.parse(balancesAsOf ?? '');
  positionTimestampMs = Date.parse(positionsAsOf ?? '');
  const onboarding = !connected && !connectBroker.hidden && !workspace.hidden;
  document.getElementById('broker-onboarding').hidden = document.getElementById('strip-connect').hidden = !onboarding;
  document.getElementById('onboard-sync').hidden = !portfolioSyncAvailable;
  document.getElementById('disconnect-broker').hidden = !connected;
  document.querySelector(onboarding ? '#broker-onboarding' : '.connection-panel').append(brokerStatus);
  if (connected) renderLiveTicker();
  else if (!workspace.hidden) {
    const age = document.getElementById('account-age');
    age.textContent = onboarding && !portfolioSyncAvailable ? 'Not connected' : 'Awaiting sync';
    age.title = '';
    age.removeAttribute('data-stale');
  }
  brokerSnapshot.textContent = connected
    ? liveStatusText()
    : portfolioSyncAvailable ? 'Waiting for brokerage accounts; retrying automatically.'
    : connectBroker.hidden
      ? 'Brokerage connection is unavailable on this deployment.'
      : 'Read-only access to accounts, balances, and positions.';
  connectBroker.classList.toggle('button-primary', !connected);
  document.getElementById('sync-broker').classList.toggle('button-primary', connected);
  if (portfolioSyncAvailable) {
    scheduleLiveSyncLoop();
    renderPortfolioMovement(prevNetLiquidity, prevDailyTheta);
  } else {
    lastSyncedTimestampMs = null;
    stopLiveSyncLoop();
    renderPortfolioMovement(null, null);
  }
}

const fills = liveFills(brokerApi, () => terminal.redrawChart());

function resetBrokerage() {
  fills.clear();
  portfolioRequests.cancel();
  lastSyncAttemptMs = 0;
  liveSyncPaused = movedOnly = false;
  liveBackoffMs = LIVE_SYNC_INTERVAL_MS;
  wheelHoldings.hidden=true;
  wheelHoldings.replaceChildren();
  portfolioConnected = false;
  syncedAccounts = [];
  portfolioSyncAvailable = false;
  brokerUsd = null;
  ledger = {};
  accountState = selectAccount([]);
  attention.clear();
  document.getElementById('ledger-state').textContent = '';
  inspectedStrikes = null;
  brokerageSyncing = false;
  // A new session must not compare its values with the previous one's.
  positionDrawer.close();
  prevNetLiquidity = prevDailyTheta = lastNetMove = lastThetaMove = liveNet = null;
  for (const button of connectButtons) button.disabled = false;
  updateConnectionStatus(false);
  brokerConnection.textContent = '';
  feedback(brokerStatus);
  brokerTables.replaceChildren();
  busy(brokerTables, false);
  updateSyncButton();
}

async function loadBrokerage(snapshot) {
  const request = portfolioRequests.start(brokerageSession.signal);
  const {signal} = request;
  const outdated = () => !request.current();
  if (!snapshot) feedback(brokerStatus, 'Loading your portfolio…', 'loading');
  busy(brokerTables, true);
  if (!brokerTables.childElementCount) brokerTables.append(skeleton());
  try {
    const portfolio = snapshot ?? await brokerApi('portfolio', 'GET', signal);
    if (outdated()) return;
    portfolioConnected = portfolio.connected === true;
    portfolioSyncAvailable = portfolio.syncAvailable === true || portfolioConnected;
    updateSyncButton();
    if (portfolioConnected) void fills.load();
    portfolio.accounts = normalizeAccounts(portfolio.accounts);
    syncedAccounts = portfolio.accounts;
    brokerUsd = portfolio.usd;
    publishAccount();
    attention.update(accountState);
    ccAlerts.update();
    tradeTicket.setAccounts(portfolio.accounts);
    csp.setAccounts(portfolio.accounts, portfolio.usd);
    optionLab.syncHolding();
    const held = accountState.accounts.flatMap(({account,positions}) => (positions??[])
      .filter(p=>p.kind==='equity' && Number(p.quantity)>0 && /^[A-Z][A-Z0-9.-]{0,14}$/.test(p.ticker))
      .map(p=>{
        const option=new Option(p.ticker+' · '+accountLabel(account),p.ticker);
        if(p.currency==='USD' && Number(p.averageCost)>0) option.dataset.basis=p.averageCost;
        return option;
      }));
    wheelHoldings.replaceChildren(new Option('Scan a holding…',''), ...held.sort((a,b)=>a.text.localeCompare(b.text)));
    wheelHoldings.hidden=!held.length;
    const empty = portfolioConnected
      ? emptyState('Your portfolio is ready to sync', 'Sync now to import balances and positions from your connected brokerage.')
      : connectBroker.hidden ? emptyState('No synced holdings', 'Open the paper workspace to explore a sample portfolio.')
        : emptyState('Connect your brokerage', 'Sync accounts to unlock portfolio risk and trade proposals.');
    const usd = portfolio.usd;
    liveNet = null;
    const previousTheta = prevDailyTheta;
    recordPortfolioMovement(usd?.netLiquidity, null);
    overview.render(portfolio.accounts, empty, accountState, optionQuotes);
    applyMovedOnlyFilter();
    updateConnectionStatus(portfolioConnected, usd?.syncedAt, usd?.balancesAsOf, usd?.positionsAsOf);
    // A sub-account without USD balances (e.g. a crypto wallet) is left out of the header totals; say which one.
    const excluded = usd?.partial ? usd.incompleteAccounts.map(a => a.name || 'One account').join(', ') : '';
    feedback(brokerStatus, [snapshot && portfolioConnected ? 'SnapTrade pull complete. Broker timestamps may lag.' : '',
      excluded ? 'Totals exclude ' + excluded + ': incomplete USD balances or broker timestamps.' : ''].filter(Boolean).join(' '));
    if (portfolio.accounts.length) {
      try {
        const {data} = await brokerApi('portfolio/telemetry', 'GET', signal);
        if (outdated()) return;
        overview.telemetry(data, lastSyncedTimestampMs);
        const theta = data.currencies.find(item => item.currency === 'USD')?.dailyThetaDecay;
        lastThetaMove = Number.isFinite(theta) && previousTheta !== null ? theta - previousTheta : null;
        renderPortfolioMovement(prevNetLiquidity, theta);
      } catch (error) {
        if (!request.ignore(error)) feedback(brokerStatus,'Broker balances loaded. Risk analytics unavailable.');
      }
    }
  } catch (error) {
    if (request.ignore(error)) return;
    const initialLoad = !brokerConnection.textContent;
    if (initialLoad) {
      ccAlerts.update();
      const retry = node('button', 'Reload portfolio');
      retry.type = 'button';
      retry.addEventListener('click', () => loadBrokerage());
      const state = emptyState('Portfolio unavailable', 'Reload to check your brokerage connection and synced positions.');
      state.append(retry);
      brokerTables.replaceChildren(state);
    }
    feedback(brokerStatus, error.message, 'error');
  } finally {
    if (!outdated()) busy(brokerTables, false);
  }
}

async function syncBrokerage(afterConnection = false) {
  if (brokerageSyncing || (!portfolioSyncAvailable && !afterConnection)) return;
  const {signal} = brokerageSession;
  brokerageSyncing = true;
  lastSyncAttemptMs = Date.now();
  updateSyncButton();
  feedback(brokerStatus, 'Syncing brokerage accounts…', 'loading');
  try {
    const snapshot = await brokerApi('brokers/sync', 'POST', signal);
    if (signal.aborted) return;
    if (!snapshot.connected || !Array.isArray(snapshot.accounts) || !snapshot.accounts.length)
      throw new Error('SnapTrade returned no investment accounts.');
    liveBackoffMs = LIVE_SYNC_INTERVAL_MS;
    // A sync must not discard a report, prompt or staged ticket. Say that it predates the new holdings instead.
    portfolioInsights.outdated();
    insightsAutopilot.outdated();
    await Promise.all([loadBrokerage(snapshot), wheelTracker.load()]);
    if (signal.aborted) return;
    workspaceTabs.journalChanged();
    // Holdings synced but fills could not be imported: say so instead of leaving the journal silently stale.
    if (snapshot.journal?.imported === false) feedback(brokerStatus, snapshot.journal.message, 'warning');
  } catch (error) {
    if (!signal.aborted) {
      liveBackoffMs = Math.min(liveBackoffMs * 2, 60 * 60 * 1000);
      if (afterConnection && !syncedAccounts.length) await loadBrokerage();
      else scheduleLiveSyncLoop();
      // The last synced holdings stay on screen; only the status changes.
      if (!signal.aborted && error.data?.reconnect) {
        brokerConnection.textContent = 'Reconnect needed';
        brokerConnection.dataset.tone = 'warning';
        connectBroker.hidden = false;
      }
      // Nothing is linked yet, so there is no failed sync to report.
      if (!signal.aborted && !portfolioConnected && !error.data?.reconnect) feedback(brokerStatus, 'Waiting for your brokerage. ' + error.message);
      else if (!signal.aborted) feedback(brokerStatus, 'Sync failed. ' + error.message + (syncedAccounts.length ? ' Showing your last synced holdings.' : ''), 'error');
    }
  } finally {
    if (!signal.aborted) {
      brokerageSyncing = false;
      updateSyncButton();
    }
  }
}

const connectButtons = document.querySelectorAll('[data-connect-broker]');
for (const button of connectButtons) button.addEventListener('click', async () => {
  const {signal} = brokerageSession;
  for (const other of connectButtons) other.disabled = true;
  feedback(brokerStatus, 'Opening the brokerage connection portal…', 'loading');
  try {
    const {redirectUri} = await brokerApi('broker/connect', 'POST', signal);
    if (signal.aborted) return;
    const url = new URL(redirectUri);
    if (url.protocol !== 'https:') throw new Error('Could not open the brokerage connection portal.');
    location.assign(url.href);
  } catch (error) {
    if (!signal.aborted) {
      feedback(brokerStatus, error.message, 'error');
      for (const other of connectButtons) other.disabled = false;
    }
  }
});
document.getElementById('sync-broker').addEventListener('click', () => syncBrokerage());
document.getElementById('onboard-sync').addEventListener('click', () => syncBrokerage());
document.getElementById('disconnect-broker').addEventListener('click', async () => {
  const {signal} = brokerageSession;
  if (!await confirmAction({title: 'Disconnect your brokerage?', label: 'Disconnect',
    description: 'This removes the connection and its synced holdings. Your Journal and Wheel Ledger history stay.'})) return;
  try {
    await brokerApi('broker/disconnect', 'POST', signal);
    if (!signal.aborted) await renderSession('');
  } catch (error) {
    if (!signal.aborted) feedback(brokerStatus, error.message, 'error');
  }
});

function optionType(value) {
  return {CALL: 'Call', PUT: 'Put'}[String(value).toUpperCase()] ?? '—';
}

function renderScan(target, result, accounts) {
  const theoretical = result.source === 'theoretical';
  const quote = result.underlying;
  const quoteDetails = quote ? [quote.source, quote.asOf && timeLabel(quote.asOf)].filter(Boolean).join(' · ') : '';
  const source = theoretical ? 'Theoretical · Black–Scholes' : result.sourceLabel;
  const header = node('header', undefined, 'section-heading');
  header.append(node('h2', result.symbol), badge(source, theoretical ? 'warning' : ''));
  target.append(header);
  if (quote) target.append(node('p', 'Underlying ' + money(quote.price) + ' · ' + quoteDetails, 'builder-note'));
  if (theoretical && result.available) {
    const {volatility, riskFreeRate, dividendYield} = result.assumptions;
    const percent = new Intl.NumberFormat('en-US', {style: 'percent', maximumFractionDigits: 2});
    const note = node('p', 'Modeled strikes, expirations, and premiums. Assumes ' + percent.format(volatility) +
      ' volatility, a ' + percent.format(riskFreeRate) + ' risk-free rate, and ' + percent.format(dividendYield) + ' dividend yield.', 'mode-note');
    note.dataset.tone = 'warning';
    target.append(note);
  }

  if (!result.available) {
    target.append(emptyState('Option chain unavailable', result.reason, 'h3'));
  } else if (!result.candidates.length) {
    target.append(emptyState('No matching candidates', accounts.length
      ? 'Try a different strategy template or option type.'
      : 'Sync a brokerage account to screen candidates against shares and cash.', 'h3'));
  } else {
    for (const kind of ['CALL', 'PUT']) {
      const candidates = result.candidates.filter(candidate => candidate.kind === kind);
      if (!candidates.length) continue;
      const title = kind === 'CALL' ? 'Covered calls' : 'Cash-secured puts';
      const count = candidates.length;
      const rows = candidates.slice(0, 10).map(c => [accountLabel(c.account), dateLabel(c.expiration), money(c.strike),
        ...(theoretical ? [money(c.estimatedPrice)] : [money(c.bid), money(c.ask)]),
        c.dte.toFixed(1), (c.annualizedYield * 100).toFixed(1) + '%', number(c.maxContracts)]);
      target.append(dataTable(count > 10 ? title + ' · Top 10 of ' + count : title,
        ['Account', 'Expiration', 'Strike', ...(theoretical ? ['Estimated premium / share'] : ['Bid', 'Ask']),
          'Days left', 'Annualized yield', 'Max contracts'], rows,
        {level: 'h3', numeric: theoretical ? [2, 3, 4, 5, 6] : [2, 3, 4, 5, 6, 7]}));
    }
  }

  const coverage = [], risks = [];
  for (const account of result.analysis) {
    const original = accounts.find(a => a.account_id === account.accountId);
    const label = accountLabel(original?.account ?? {id: account.accountId});
    for (const p of account.coverage) {
      coverage.push([label, number(p.shares), number(p.coveredShares), number(p.availableContracts), number(p.uncoveredShortCalls)]);
    }
    for (const p of account.risks) {
      risks.push([label, optionType(p.putCall), money(p.strike), dateLabel(p.expiration), number(p.dte),
        p.inTheMoney === null ? 'Unknown' : p.inTheMoney ? badge('Yes', 'warning') : 'No']);
    }
  }
  if (coverage.length) target.append(dataTable('Share coverage',
    ['Account', 'Shares', 'Covered shares', 'Available calls', 'Uncovered short calls'], coverage, {level: 'h3', numeric: [1, 2, 3, 4]}));
  if (risks.length) target.append(dataTable('Short option watch',
    ['Account', 'Type', 'Strike', 'Expiration', 'Days left', 'In the money'], risks, {level: 'h3', numeric: [2, 4]}));
}

function setupScanner(api) {
  const form = document.getElementById('scanner-form');
  const status = document.getElementById('scanner-status');
  const target = document.getElementById('scanner-results');
  const watch = document.getElementById('watch-symbols');
  const template = document.getElementById('scanner-template');
  const kind = document.getElementById('scanner-kind');
  const button = document.getElementById('scan-market');
  const controls = [button, watch, template, kind];
  let session = new AbortController();
  let running = false;

  function setBusy(value) {
    running = value;
    busy(target, value);
    for (const control of controls) control.disabled = value;
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (running) return;
    const {signal} = session;
    const watched = parseTickers(watch.value);
    const validTicker = symbol => /^[A-Z][A-Z0-9.\-]{0,14}$/.test(symbol);
    if (watched.length > 10 || watched.some(symbol => !validTicker(symbol))) {
      feedback(status, 'Enter up to 10 valid ticker symbols.', 'error');
      watch.focus();
      return;
    }
    const query = new URLSearchParams({template: template.value, kind: kind.value});
    const templateName = template.selectedOptions[0].textContent;
    const trigger = document.activeElement;
    setBusy(true);
    feedback(status, 'Loading option chains…', 'loading');
    target.replaceChildren(skeleton());
    try {
      const {accounts} = await api('portfolio', 'GET', signal);
      if (signal.aborted) return;
      const held = [...new Set(accounts.flatMap(account => account.positions
        .map(p => String(p.ticker ?? '').trim().toUpperCase()).filter(validTicker)))];
      const symbols = watched.length ? watched : held.slice(0, 10);
      if (!symbols.length) throw new Error('Enter watch tickers or sync a brokerage account, then scan again.');
      const pending = new Map(symbols.map(symbol => [symbol, skeleton()]));
      target.replaceChildren(...pending.values());
      let failed = 0;
      for (let index = 0; index < symbols.length; index += 2) {
        const batch = symbols.slice(index, index + 2);
        const results = await Promise.allSettled(batch.map(symbol =>
          api('market/options/' + encodeURIComponent(symbol) + '?' + query, 'GET', signal)));
        if (signal.aborted) return;
        results.forEach((result, offset) => {
          const symbol = batch[offset];
          const section = node('section', undefined, 'surface scan-result');
          if (result.status === 'fulfilled') renderScan(section, {symbol, ...result.value}, accounts);
          else {
            failed++;
            const error = node('p', result.reason.message, 'feedback');
            error.dataset.state = 'error';
            section.append(node('h2', symbol), error);
          }
          pending.get(symbol).replaceWith(section);
        });
      }
      const completed = symbols.length - failed;
      const summary = completed + ' of ' + symbols.length + ' tickers scanned · ' + templateName;
      feedback(status, failed ? summary + '. See unavailable tickers below.' : summary, failed ? 'error' : 'success');
    } catch (error) {
      if (!signal.aborted && error?.name !== 'AbortError') {
        target.replaceChildren(emptyState('No scan results', 'Review the filters and try another scan.'));
        feedback(status, error.message, 'error');
      }
    } finally {
      if (!signal.aborted) {
        setBusy(false);
        if (form.contains(trigger) && document.activeElement === document.body) trigger.focus({preventScroll: true});
      }
    }
  });

  return {reset() {
    session.abort();
    session = new AbortController();
    form.reset();
    feedback(status);
    target.replaceChildren(emptyState('Ready to scan', 'Scan your synced holdings or a watchlist to find candidates and review share coverage.'));
    setBusy(false);
  }};
}

const portfolioInsights = setupPortfolioInsights(brokerApi, dataTable);
const strategyBuilder = setupStrategyBuilder(brokerApi);
const wheelTracker = setupWheelTracker(brokerApi, next => {
  ledger = next;
  publishAccount();
}, {onStats: openTradeStats});
const tradeTicket = setupTradeTicket(brokerApi);
const tabIcons = {
  leaderboard: 'M6 3h12v6a6 6 0 0 1-12 0z M6 5H2v2a5 5 0 0 0 5 5 M18 5h4v2a5 5 0 0 1-5 5 M12 15v5 M7 21h10',
  portfolio: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  scanner: 'M3 9V4h5 M16 4h5v5 M21 15v5h-5 M8 20H3v-5 M3 12h18',
  insights: 'M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z',
  strategy: 'M3 19h18 M4 15l5-6 5 4 6-9 M15 4h5v5',
  wheel: 'M3 12a9 9 0 1 0 3-6.7L3 8 M3 3v5h5 M12 8v4l3 2',
  ticket: 'M4 4h16v5a3 3 0 0 0 0 6v5H4v-5a3 3 0 0 0 0-6z M13 7v3m0 4v3',
  alerts: 'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5z M10 20q2 2 4 0',
  journal: 'M5 3h14v18H5z M9 3v18 M12 8h4 M12 12h4',
  backtest: 'M3 3v17h18 M7 15v-5 M12 15V6 M17 15v-3',
};
function addTabIcon(tab, d) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '1.7');
  path.setAttribute('stroke-linejoin', 'round');
  path.setAttribute('d', d);
  icon.append(path);
  tab.prepend(icon);
}
for (const [name, d] of Object.entries(tabIcons)) addTabIcon(document.getElementById('tab-' + name), d);
const workspaceTabs = setupWorkspaceTabs(brokerApi, dataTable, {onStats: openTradeStats});
const scanner = setupScanner(brokerApi);
// A stopped local connector must not block a scan: the server's delayed chain answers, and the badge names the feed that won.
async function scannerApi(path, method, signal) {
  if (!path.startsWith('market/chain?') || !robinhoodSelected()) return brokerApi(path, method, signal);
  try { return await localQuotes.localChain(path, signal); }
  catch (error) { if (signal?.aborted || error?.name === "AbortError") throw error; return serverApi(path, method, signal); }
}
const csp = setupCsp(document.getElementById('csp-workspace'), scannerApi, {
  imports: document.getElementById('wheel-imports'),
  guest: () => workspace.hidden,
  paperAccount: () => paper.snapshot(),
  onImport: () => document.getElementById('tab-scanner').click(),
  watchlist: () => terminal.watchlist(),
  onChart: contractChart,
  onReview(row, {accountId, contracts}) {
    if (workspace.hidden) {
      terminal.selectSymbol(row.ticker);
      return openOptionLab('finder');
    }
    stagedGuardrail.clear();
    tradeTicket.prefill({ticker: row.ticker, strategy: row.kind === 'CALL' ? 'covered-call' : 'cash-secured-put', expiration: row.expiration,
      contracts, strike: row.strike, limitPrice: row.limit ?? row.bid, bid: row.bid, ask: row.ask, quoteAt: row.quoteAt ?? '', earningsDate: ['estimated','confirmed'].includes(row.calendar?.status) ? row.calendar.date ?? '' : ''}, accountId);
    const tab = document.getElementById('tab-ticket');
    tab.click();
    tab.focus();
  },
});
const autopilotOptions = {
  openCsp(prompt) {
    const symbol = cspSymbol(prompt);
    if (!symbol) return false;
    document.getElementById('tab-scanner').click();
    document.getElementById('csp-heading').scrollIntoView();
    void csp.run(symbol, cspTarget(prompt));
    return true;
  },
  async scan(body, signal) { return (await brokerApi('analysis/autopilot', 'POST', signal, body)).data; },
  async saveDraft(body, signal) { return (await brokerApi('trades/proposals', 'POST', signal, body)).data; },
  reviewDraft(draft) {
    stagedGuardrail.clear();
    tradeTicket.openDraft(draft);
    document.getElementById('tab-ticket').click();
    document.getElementById('trade-proposal-picker').focus();
  },
};
const insightsAutopilot = setupAutopilot(document.getElementById('insights-autopilot'), autopilotOptions);
function openAutopilotScan(input, label) {
  const tab = document.getElementById('tab-insights');
  tab.click();
  tab.focus();
  void insightsAutopilot.run(input, label);
}
const positionDrawer = node('dialog', undefined, 'live-drawer position-drawer');
positionDrawer.setAttribute('aria-labelledby', 'position-title');
document.body.append(positionDrawer);
let inspectedStrikes = null;
function contractChart(ticker, row, basis) {
  if (Array.isArray(row)) return showTradeChart(ticker,row);
  const cost = basis ?? row.heldBasis ?? accountState.holdings.find(h => h.ticker === ticker)?.basis;
  const base = row.kind === 'PUT' ? row.strike : cost ?? row.spot;
  const lines = [{price:row.strike,title:'Strike'}, {price:base-(row.limit ?? row.bid),title:'BE'}];
  if (cost > 0) lines.push({price:cost,title:'Avg cost'});
  showTradeChart(ticker,lines);
}
function showTradeChart(ticker,lines) {
  inspectedStrikes = {ticker,lines:lines.filter(line => line.price > 0)};
  terminal.selectSymbol(ticker);
  showMarketHome();
  terminal.redrawChart();
}
const tradeStats = createTradeStats({api: scannerApi, account: () => accountState, lookup: trade => syncedTrade(syncedAccounts, trade), sync: () => syncBrokerage(), canSync: () => portfolioSyncAvailable,
  openChart:showTradeChart});
const attention = setupAttention(document.getElementById('live-attention'), scannerApi, openTradeStats);
function openTradeStats(trade) { void tradeStats.open(trade); }
function inspectPosition(action, position) {
  if (action === 'Inspect') return tradeStats.form();
  if (action === 'Stats' || (action === 'Roll' && position.units < 0)) return openTradeStats({previewRoll:action === 'Roll', ticker: position.ticker, accountId: position.accountId, account: position.account, kind: position.optionKind, strike: position.strike,
    expiration: position.expiry, contracts: -position.units, entry: Math.abs(position.basis) || null});
  const {ticker, account, accountId, strike, expiry, optionKind, units, basis, currency, value} = position;
  const title = node('h2', action + ' · ' + ticker);
  title.id = 'position-title';
  const cancel = node('button', 'Back');
  cancel.onclick = () => positionDrawer.close();
  const heading = node('div', undefined, 'drawer-heading');
  heading.append(title, cancel);
  const run = node('button', action === 'Sell CC' ? 'Compare covered calls' : action === 'Manage' ? 'Set up alerts' : 'Analyze ' + action.toLowerCase(), 'button-primary');
  run.onclick = () => {
    positionDrawer.close();
    if (action === 'Manage') void workspaceTabs.manageAlerts(position);
    else if (action === 'Sell CC') {
      terminal.selectSymbol(ticker);
      openOptionLab('finder');
      optionLab.coveredCall(basis);
    } else if (action === 'Hedge') openAutopilotScan({preset:'hedge'}, 'Hedge Portfolio Delta -5%');
    else openAutopilotScan({position:{action:action.toLowerCase(),ticker,accountId,kind:optionKind,strike,expiration:expiry}}, action + ' ' + ticker);
  };
  const description = {
    Manage: 'Alert at 50% of the opening credit (buy back at half the premium) and at 21 days to expiration. Alerts only; nothing is traded.',
    Roll: 'Compare closing this option and opening a replacement. Check the net credit and assignment exposure.',
    Close: 'Inspect the closing cash flow and spread before reviewing a paper ticket.',
    Hedge: 'Estimate a 5% reduction in portfolio delta across your holdings.',
    'Sell CC': 'Compare 21–45 day ceilings against your share cost. Each standard call covers 100 shares.',
  };
  positionDrawer.replaceChildren(heading, node('p', account), node('strong', position.isOption ?
    units + ' × ' + money(strike, currency) + ' ' + optionKind + ' · ' + expiry : number(units) + ' shares'),
    node('p', 'Average cost ' + money(basis, currency) + ' · Market value ' + money(value, currency)),
    node('p', description[action]), node('p', 'Analysis only · Paper review', 'eyebrow'), run);
  positionDrawer.showModal();
}
const overview = setupPortfolioOverview(brokerTables, inspectPosition, updateLiveNetLiquidity, () => movedOnly);
document.getElementById('scan-wheel').addEventListener('click', () =>
  openAutopilotScan({preset: 'wheel'}, 'Harvest 30-DTE Wheel Premium'));
const paper = setupPaperWorkspace(account => terminal.setAccount({...account, risk: account.net > 0 ? (account.value + account.reserved) / account.net : undefined}), (ticker,basis) => {
  if (paperWorkspace.hidden || !workspace.hidden) return;
  showStack('finder');
  terminal.selectSymbol(ticker);
  optionLab.coveredCall(basis);
  const radar = document.getElementById('wheel-radar');
  radar.open = true;
  document.querySelector('#wheel-radar-form textarea').value = ticker;
  void paperDesk.scan([ticker],document.getElementById('wheel-radar-results'),document.getElementById('wheel-radar-status'),null,'CALL');
});
// Links saved before the Leaderboard had its own front tab.
if (location.hash.startsWith('#paper/leaderboard')) history.replaceState(null, '', '#' + location.hash.slice(7));
if (location.hash === '#journal') history.replaceState(null, '', '#paper/journal');
// Read before showStack's default rewrites the hash: only a hash the user opened should route on load.
const initialHash = location.hash.slice(1).split('/')[0];
const mainContent = document.getElementById('main-content');
const stackTabs = [...document.querySelectorAll('#stack-tabs [role=tab]')];
const stackBoard = document.getElementById('stack-leaderboard');
const stackScanner = document.getElementById('stack-scanner');
const cspRoot = document.getElementById('csp-workspace'), liveScanner = cspRoot.parentElement;
const paperJournal = document.getElementById('paper-journal');
const labStacks = [...document.querySelectorAll('#lab-stacks button')];
/** Highlights the front tab. Wheel Picks belongs to Strategy Builder; Trade Journal is a page of Paper Workspace (#journal and #paper/journal open it). */
function markStackTab() {
  const name = mainContent.dataset.stack;
  const current = name === 'finder' ? 'chain' : name;
  for (const tab of stackTabs) {
    const on = tab.dataset.stack === current;
    tab.setAttribute('aria-selected', String(on));
    tab.tabIndex = on ? 0 : -1;
  }
  for (const button of labStacks) button.setAttribute('aria-pressed', String(button.dataset.stack === name));
}
/** Front page outside Live: paper | scanner | finder | chain | leaderboard. Kept in the URL hash so a refresh stays put. */
function showStack(name) {
  if (name !== 'finder' && (name === 'journal' || !stackTabs.some(tab => tab.dataset.stack === name))) return false;
  const changed = mainContent.dataset.stack !== name;
  mainContent.dataset.stack = name;
  stackBoard.hidden = name !== 'leaderboard';
  stackScanner.hidden = name !== 'scanner';
  if (changed) mainContent.dispatchEvent(new Event('stackchange'));
  // A new tab opens at the top, just below the pinned header and tab bar.
  if (changed) window.scrollTo({top: 0, behavior: name === 'paper' || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  markStackTab();
  // The Leaderboard writes its own hash, with its sort, filters and page.
  if (name !== 'leaderboard' && !(name==='paper' && location.hash.startsWith('#paper/')) && location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  return true;
}
function openStack(name) {
  if (name === 'leaderboard') return openLeaderboard();
  const page = name === 'journal' ? 'journal' : name === 'paper' && !paperWorkspace.hidden && !paperJournal.hidden ? 'positions' : null;
  if (page && paperWorkspace.hidden) openPaper();
  showStack(page ? 'paper' : name);
  if (page) document.querySelector('[data-paper="' + page + '"]').click();
  if (page === 'journal') paperJournal.scrollIntoView({behavior: 'instant'}); // It sits below the account summary.
}
for (const button of labStacks) button.onclick = () => showStack(button.dataset.stack);
function bindStackTab(tab) {
  tab.addEventListener('click', () => openStack(tab.dataset.stack === 'chain' && matchMedia('(max-width: 767px)').matches ? 'finder' : tab.dataset.stack));
  tab.addEventListener('keydown', event => {
    const step = {ArrowRight: 1, ArrowLeft: -1}[event.key];
    if (!step) return;
    const visible = stackTabs.filter(item => item.offsetWidth);
    const next = visible[(visible.indexOf(tab) + step + visible.length) % visible.length];
    next.click();
    next.focus();
  });
}
stackTabs.forEach(bindStackTab);
setupMobileShell(tabIcons,addTabIcon);
function openLeaderboard() {
  if (!workspace.hidden) {
    document.getElementById('tab-leaderboard').click();
    return;
  }
  if (!paperWorkspace.hidden) return showStack('leaderboard');
  if (location.hash.split('?')[0] !== '#leaderboard') history.replaceState(null, '', '#leaderboard');
  openPaper();
}

function openAdmin() {
  if (workspace.hidden) showStack('admin-users');
  else document.getElementById('tab-admin').click();
}
/** Built only after the server confirms the owner, so nobody else has these elements in the page. */
function addOwnerAdmin(user) {
  const parts = (tabId, panelId) => {
    const tab = node('button', 'Users (Owner)'), panel = node('section');
    Object.assign(tab, {type: 'button', id: tabId, tabIndex: -1});
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-controls', panelId);
    tab.setAttribute('aria-selected', 'false');
    Object.assign(panel, {id: panelId, hidden: true});
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', tabId);
    return [tab, panel, createOwnerAdmin(panel, user, () => location.reload())];
  };
  const [tab, panel, view] = parts('stack-tab-admin', 'stack-admin');
  tab.dataset.stack = 'admin-users';
  stackTabs.push(tab);
  bindStackTab(tab);
  document.getElementById('stack-tabs').append(tab);
  stackBoard.after(panel);
  mainContent.addEventListener('stackchange', () => {
    panel.hidden = mainContent.dataset.stack !== 'admin-users';
    if (!panel.hidden) void view.load();
  });
  const [liveTab, livePanel, liveView] = parts('tab-admin', 'panel-admin');
  livePanel.classList.add('view');
  addTabIcon(liveTab, 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-1a7 7 0 0 1 14 0v1 M16 3.5a4 4 0 0 1 0 7 M18 14a7 7 0 0 1 4 6v1');
  const sidebar = document.querySelector('.workspace-tabs');
  sidebar.append(liveTab);
  document.querySelector('.workspace-content').append(livePanel);
  workspaceTabs.addTab(liveTab, livePanel, () => {
    history.replaceState(null, '', '#admin-users');
    void liveView.load();
  });
  sidebar.addEventListener('click', event => {
    if (location.hash === '#admin-users' && event.target.closest('[role=tab]') !== liveTab) history.replaceState(null, '', location.pathname + location.search);
  });
}

function routeHash(name) {
  if (name === 'admin-users') {
    if (document.getElementById('stack-tab-admin')) openAdmin();
    else if (workspace.hidden) showStack('paper');
    else history.replaceState(null, '', location.pathname + location.search);
    return true;
  }
  if (name.split('?')[0] === 'leaderboard') {
    openLeaderboard();
    return true;
  }
  if (name === 'journal' || location.hash === '#paper' && !paperWorkspace.hidden) { openStack(name); return true; }
  if (name.startsWith('paper/')) name='paper';
  if (name === 'paper' && paperWorkspace.hidden) { openPaper(); return true; }
  if ((name === 'finder' || name === 'chain') && !workspace.hidden) {
    showStack(name);
    openOptionLab(name);
    return true;
  }
  return showStack(name);
}
window.addEventListener('hashchange', () => routeHash(location.hash.slice(1)));
// Scroll offsets include the pinned tab bar; 0 when it is hidden (signed in).
new ResizeObserver(() => document.documentElement.style.setProperty('--stack-tabs-height', document.getElementById('stack-tabs').offsetHeight + 'px'))
  .observe(document.getElementById('stack-tabs'));
if(location.hash.split('?')[0]!=='#leaderboard') showStack(location.hash.slice(1)) || showStack('paper');
const scanCurrent = (ticker, kind) => {
  if (workspace.hidden) showStack('scanner');
  else document.getElementById('tab-scanner').click();
  void csp.run(ticker, null, kind);
};
setupLeaderboard(document.getElementById('panel-leaderboard'), undefined, undefined, scanCurrent, () => accountState);
setupLeaderboard(stackBoard,()=>paper.snapshot(), (selection,signal)=>paperDesk.prepareLeaderboard(selection,signal), scanCurrent);
for (const board of [document.getElementById('panel-leaderboard'), stackBoard]) setupTraders(board, {api: serverApi,
  signedIn: () => sessionAuthenticated || Boolean(document.body.dataset.account), signIn: () => (document.getElementById('account-signin') ?? document.getElementById('login')).click()});
const paperDesk = setupPaperDesk(paper, brokerApi, () => showStack('paper'), ticker => {
  const holding = paper.snapshot().holdings.find(h => h.ticker === ticker);
  optionLab.paperPositionChanged(ticker,holding?.coverBasis ?? holding?.basis);
  ccAlerts.update();
}, ticker => optionLab.selectTicker(ticker), (row,basis) => optionLab.inspectWheel(row,row.kind,basis),
  () => workspace.hidden ? null : accountState, contractChart);
document.getElementById('paper-login').onclick=()=>startLogin(true).catch(()=>{
  document.getElementById('paper-reason').textContent='Sign-in unavailable. Check the login configuration or switch to Practice Model.';
});
document.getElementById('paper-chart').onclick=()=>{
  terminal.selectSymbol(document.getElementById('paper-symbol').value);
  showMarketHome();
};
const optionLabRoot = document.getElementById('option-lab');
const optionLabHome = document.getElementById('option-lab-home');
const stagedGuardrailRoot = document.getElementById('lab-staged');
const strategyTab = document.getElementById('tab-strategy');
const stagedGuardrail = setupStagedGuardrail(stagedGuardrailRoot, {onClose() {
  stagedGuardrail.clear();
  tradeTicket.clearStage();
  openOptionLab();
}});

function openOptionLab(stack = 'chain') {
  if (!workspace.hidden) {
    strategyTab.click();
    optionLab.showView(stack === 'chain' ? 'payoff' : 'picks');
  } else showStack(stack);
  optionLab.open();
  const heading = document.getElementById('lab-heading');
  heading.focus({preventScroll: true});
  optionLabRoot.scrollIntoView({block: 'start'});
}

const optionLab = setupOptionStrategyLab(optionLabRoot, {
  paperDesk,
  // Cash that can still secure a new put: the synced account's unreserved cash, or Paper buying power.
  availableCash: () => paperWorkspace.hidden ? accountState.freeCash : paper.snapshot().power,
  // Synced shares of a ticker: free covered calls, and the highest average cost across accounts so no lot is called away at a loss.
  holding(symbol) {
    if (workspace.hidden || !syncedAccounts.length) return null;
    const lot = accountState.holdings.find(item => item.ticker === symbol);
    const costs = accountState.accounts.flatMap(({positions}) => positions ?? []).filter(p => p.kind === 'equity' && p.ticker === symbol && p.currency === 'USD' && Number(p.quantity) > 0)
      .map(p => Number(p.averageCost));
    const basis = lot?.capacity ? lot.basis : costs.length && costs.every(cost => cost > 0) ? Math.max(...costs) : null;
    return {shares: lot?.shares ?? 0, capacity: lot?.capacity ?? 0, basis};
  },
  openChart: contractChart,
  account: () => workspace.hidden ? paper.snapshot() : accountState,
  api: scannerApi,
  onSymbol(symbol) { terminal.selectSymbol(symbol); },
  onInspect() { if (workspace.hidden) showStack('chain'); },
  // Short calls the user holds on a ticker (synced brokerage, or open paper calls): opens the roll tools for them.
  shortCalls(symbol) {
    const broker = syncedAccounts.flatMap(({positions}) => positions ?? []).filter(p => p.kind === 'option' && p.ticker === symbol &&
      p.putCall?.toUpperCase() === 'CALL' && Number(p.quantity) < 0).map(p => ({strike: Number(p.strike), expiration: p.expiration}));
    const practice = paperWorkspace.hidden ? [] : paper.snapshot().trades.filter(t => t.kind === 'CALL' && t.ticker === symbol);
    return paperWorkspace.hidden ? broker : practice.map(t => ({strike:t.strike, expiration:t.expiration, provider:t.provider, source:t.source,
      checkDividend:(current,dividend)=>paperDesk.checkDividend(t,current,dividend),
      reviewRoll:(current,row)=>paperDesk.reviewRoll(t,current,row)}));
  },
  referenceSpot(symbol) {
    if (!paperWorkspace.hidden) {
      const mark = paper.snapshot().market.get(symbol);
      return mark?.source === 'simulated' && Date.now()-Date.parse(mark.retrievedAt)<60000 ? mark.spot : undefined;
    }
    return terminal.quotePrice(symbol);
  },
  onStage(draft) {
    const signedIn = !workspace.hidden;
    const values = signedIn ? ticketValues(draft) : null;
    if (signedIn) {
      tradeTicket.stage(values);
      document.getElementById('tab-ticket').click();
    }
    if (!signedIn) showStack('chain');
    stagedGuardrail.show(draft, Boolean(values), signedIn);
    if (!paperWorkspace.hidden) paperDesk.stage(draft, stagedGuardrailRoot);
  },
});

strategyTab.addEventListener('click', () => optionLab.open());
document.getElementById('open-option-lab').addEventListener('click', () => openOptionLab('chain'));
document.getElementById('preview-option-lab').addEventListener('click', () => openOptionLab('chain'));
// Fills and settlements for the price chart: the broker's in Live, confirmed simulated ones in Paper.
function chartTrades(ticker) {
  if (paperWorkspace.hidden) return fills.markers(ticker);
  return paper.snapshot().journal.filter(t => t.ticker === ticker).flatMap(t => {
    const contract = t.kind + ' ' + t.expiration + ' ' + money(t.strike), s = t.settlement;
    const open = {confirmedAt: t.confirmedAt, tradedOn: t.opened, side: 'sell', label: 'Sell ' + t.kind, action: 'Sold to open', contract,
      price: t.bid, contracts: t.contracts, breakeven: t.kind === 'PUT' ? t.strike - t.bid : null};
    if (!s) return [open];
    const debit = ['Closed','Rolled','Expired'].includes(s.type);
    return [open, {tradedOn: s.date, side: s.type === 'Assigned' || debit ? 'buy' : 'sell', label: s.type, action: s.type, contract,
      price: debit ? s.amount / (100 * t.contracts) : t.strike, contracts: t.contracts, pnl: s.pnl}];
  });
}
function paperChartStrikes(ticker) {
  // Live has no strike list of its own: it shows the trade opened from the stats drawer.
  if (inspectedStrikes?.ticker === ticker) return inspectedStrikes.lines;
  if (paperWorkspace.hidden) return [];
  return paper.snapshot().trades.filter(t => t.ticker === ticker).flatMap(t => [{price: t.strike, title: (t.kind === 'PUT' ? 'CSP ' : 'CC ') + t.strike},
    ...(t.kind === 'PUT' ? [{price: t.strike - t.bid, title: 'BE'}] : [])]);
}
const terminal = setupTerminal({
  showMarketHome, chartMove:optionLab.chartMove, chartTrades, chartStrikes: paperChartStrikes,
  presets,
  commands(ticker,live) {
    const items = [];
    const add = (label,run,detail=ticker ? 'Ticker' : 'Quick action') => items.push({label,run,detail});
    if (ticker) {
      if (live) add('Scan '+ticker+' CCs',()=>{
        document.getElementById('tab-scanner').click();
        void csp.run(ticker,null,'CALL');
      });
      add('Open '+ticker+' Chart',()=>{terminal.selectSymbol(ticker);showMarketHome();});
      add(ticker+' Strategy Builder',()=>{terminal.selectSymbol(ticker);openOptionLab('finder');});
    }
    if (ticker) return items;
    if (live) {
      add('Sync Broker',()=>document.getElementById('sync-broker').click());
      add('Inspect Open Trade',()=>accountState.shorts.length ? openTradeStats(accountState.shorts[0]) : tradeStats.form());
    }
    if (document.body.dataset.account || document.body.dataset.auth0 != null) add('Switch Paper / Live',()=>document.getElementById(live ? 'mode-paper' : 'mode-live').click());
    add('Toggle Pricing Target/Bid',()=>{
      const toggle = [...document.querySelectorAll('.pricing-toggle [aria-pressed="true"]')].find(button=>button.offsetWidth) ?? document.querySelector('.pricing-toggle [aria-pressed="true"]');
      const key = toggle?.dataset.pricing === 'bid' ? 'target' : 'bid';
      document.querySelectorAll('.pricing-toggle [data-pricing="'+key+'"]').forEach(button=>button.click());
    });
    return items;
  },
  onOptionLab: () => openOptionLab('chain'),
  onReferencePrice(symbol, price) {
    if (paperWorkspace.hidden) optionLab.updateReference(symbol, price);
  },
  onMode(mode) {
    inspectedStrikes = null;
    mainContent.dataset.mode = mode;
    if (mode !== 'paper') paperDesk.reset();
    (mode === 'live' ? liveScanner : stackScanner).append(cspRoot);
    showQuoteSource();
    stagedGuardrail.clear();
    optionLab.setMode(mode);
    if (mode === 'live') {
      if (location.hash.split('/')[0] === '#paper') history.replaceState(null, '', location.pathname + location.search);
      document.getElementById('live-option-lab').append(optionLabRoot);
      document.getElementById('live-lab-staged').append(stagedGuardrailRoot);
    } else {
      if (optionLabRoot.parentNode !== optionLabHome) optionLabHome.append(optionLabRoot, stagedGuardrailRoot);
      optionLab.open();
    }
  },
  onSymbol(symbol) {
    optionLab.setSymbol(symbol);
    if (workspace.isConnected) {
      document.getElementById('watch-symbols').value = symbol;
      tradeTicket.setTicker(symbol);
      for (const id of ['alert-form', 'journal-form']) document.getElementById(id).elements.ticker.value = symbol;
    }
    if (!paperWorkspace.hidden) paper.setSymbol(symbol);
  },
  onLeaderboard: openLeaderboard,
  onTab(tab) {
    tab.click();
    tab.focus();
  },
  onPreset(preset) {
    openOptionLab();
    optionLab.applyPreset(preset);
  },
  onPaperPreset() {
    const button = document.getElementById('paper-call');
    if (paperWorkspace.hidden) openPaper();
    const available = paper.coveredCallSymbol();
    if (button.disabled && available) terminal.selectSymbol(available);
    (button.disabled ? document.getElementById('paper-ticker') : button).focus();
  },
});
const marketCard=document.getElementById('market-card');
function showMarketHome(){
  if (workspace.hidden) showStack('paper');
  marketCard.hidden=false;
  terminalHome.hidden=false;
  terminalHome.scrollIntoView({block:'start'});
}
// Closed by default; once Paper or Live is open the card is the only thing left in #terminal-home, so hide both.
function hideMarket(){
  inspectedStrikes=null;
  const hadFocus=marketCard.contains(document.activeElement);
  marketCard.hidden=true;
  if(sessionGate.hidden)terminalHome.hidden=true;
  if(hadFocus)(paperWorkspace.hidden?mainContent:document.getElementById('paper-heading')).focus();
}
const marketOpen=()=>!marketCard.hidden&&!terminalHome.hidden;
// Watchlist quick actions: the card already shows this ticker, and the Builder already follows the selected symbol.
marketCard.querySelector('.market-actions').addEventListener('click',event=>{
  const quick=event.target.closest('[data-quick]')?.dataset.quick;
  if(!quick)return;
  hideMarket();
  openOptionLab(quick==='chain'?'chain':'finder');
  if(quick!=='chain')document.getElementById(quick==='cc'?'wheel-cat-cc':'wheel-cat-csp').click();
});
// Read in the capture phase, before the watchlist button marks the new symbol active.
let activeTickerClick=false;
document.getElementById('watchlist').addEventListener('click',event=>{
  activeTickerClick=event.target.closest('.watch-item')?.getAttribute('aria-pressed')==='true';
},true);
document.getElementById('market-hide').addEventListener('click',hideMarket);
// On click, not pointerdown: closing first shifts the page up, so the click would land on something else.
// Only a person's click: code that calls .click() (e.g. a refresh on reselecting a ticker) must not close it.
document.addEventListener('click',event=>{
  if (event.isTrusted && marketOpen() && !event.target.closest('#market-card,#watchlist,dialog,.ticker-suggest,.brand') && !document.querySelector('dialog[open]')) hideMarket();
});
// The chart (toolbar, canvas, axes, ranges) is interactive: double-click resets axes there, so it never closes the card.
marketCard.addEventListener('dblclick',event=>{if(!event.target.closest('input, button, .trading-chart'))hideMarket();});
document.addEventListener('keydown',event=>{
  if(event.key!=='Escape'||event.defaultPrevented||!marketOpen()||document.querySelector('dialog[open]')||event.target.closest?.('[aria-expanded="true"]'))return;
  hideMarket();
});
document.querySelectorAll('.wheel-search-entry').forEach(form => {
  const field=form.elements.namedItem('ticker');
  const note=node('small',undefined,'ticker-note');
  note.setAttribute('role','status');
  form.append(note);
  // Accepts tickers, company names (anthropic) and typos (APPL), resolving them to the listed symbol.
  tickerForm(form,field,ticker=>{terminal.selectSymbol(ticker);openOptionLab('finder');},{note:text=>{note.textContent=text;}});
});
document.querySelector('.brand').addEventListener('click',showMarketHome);
document.getElementById('watchlist').addEventListener('click',event=>{
  if(!event.target.closest('.watch-item'))return;
  if(activeTickerClick&&marketOpen())hideMarket();
  else showMarketHome();
});
document.getElementById('watch-edit').addEventListener('submit',showMarketHome);
const liveMode = setupLiveMode({
  async readSession() {
    const response = await api('session');
    await requireAuthSuccess(response, 'Could not check your session.');
    return response.json();
  },
  readHealth: () => brokerApi('health'),
  leaderboardActive: () => location.hash.split('?')[0] === '#leaderboard',
  activate: session => renderSession('', undefined, session),
  signIn: () => startLogin(true),
  async connect() {
    const {redirectUri} = await brokerApi('broker/connect', 'POST', brokerageSession.signal);
    const url = new URL(redirectUri);
    if (url.protocol !== 'https:') throw new Error('Could not open the brokerage connection portal.');
    location.assign(url.href);
  },
  paper: openPaper,
});
const paperSource = document.getElementById('paper-source');
document.getElementById('watchlist').addEventListener('pinschange',()=>ccAlerts.update());
const ccAlerts = setupNotificationCenter({
  api: brokerApi,
  context() {
    const reported = {live: sessionAuthenticated, authorized: sessionAuthenticated, pins: terminal.pins()};
    if (!paperWorkspace.hidden) return {mode: 'paper', lots: paperLots(paper.snapshot()), ...reported, authorized: sessionAuthenticated && paperSource.value === 'reported'};
    if (!workspace.hidden) return {mode: 'live', lots: accountState.holdings, ...reported};
    return {mode: 'preview', lots: [], ...reported};
  },
  showOpportunities(mode) {
    if (mode === 'paper') {
      showStack('paper');
      document.querySelector('[data-paper="positions"]').click();
    } else document.getElementById('tab-portfolio').click();
  },
  openReview: row => paperDesk.openReview(row),
  canFill: row => paperWorkspace.hidden ? null : Boolean(checkPaper(row, paper.snapshot())),
});
paperSource.addEventListener('change', () => ccAlerts.update());
document.getElementById('paper-reset').addEventListener('click', () => ccAlerts.update());
// ?inspectTrade=FIGR:2026-12-24:29:C:0.45 opens the stats drawer for that contract once the session is known.
const inspectLink = parseInspect(new URLSearchParams(location.search).get('inspectTrade'));
let savePaper = async () => {};
/** Everyone but the owner starts in Paper. Without an account, the Live workspace and its controls leave the page. */
async function openVisitor(member) {
  const page = initialHash;
  sessionAuthenticated = member;
  // Back from the SnapTrade portal: open Live, which syncs the new connection.
  if (member && new URLSearchParams(location.search).get('broker') === 'connected') return renderSession('');
  openPaper();
  document.querySelectorAll(member ? '[data-owner-only]' : '[data-owner-only],[data-account-only]').forEach(part => part.remove());
  if (!member && !document.getElementById('account-create')) document.querySelector('.mode-toggle').remove(); // No account service, so no way in.
  if (page && page !== 'paper') routeHash(page);
}
function setupWelcome(user) {
  const banner = document.getElementById('welcome'), key = 'options-welcome';
  try { banner.hidden = Boolean(user || localStorage.getItem(key)); } catch { banner.hidden = Boolean(user); }
  document.getElementById('welcome-close').onclick = () => {
    banner.hidden = true;
    try { localStorage.setItem(key, 'dismissed'); } catch { /* Storage can be disabled. */ }
  };
  document.getElementById('welcome-create').onclick = () => document.getElementById('account-create').click();
}
void (async () => {
  // The server decides who the owner is before anything from Live is shown or requested.
  // The server offers Auth0 without an app account only on Preview, where Vercel Authentication admits just the team.
  const auth0Live = Boolean((await fetch('/api/auth/session').then(r => r.json()).catch(() => null))?.capabilities?.signIn);
  const user = await setupAccount({
    async signOut() { await savePaper(); logout.click(); },
    visitorState: () => ({watchlist: terminal.watchlist(), paper: paper.activity()}),
    auth0Only: auth0Live,
  });
  if (user) savePaper = await keepAccount({paper, terminal, bot: Boolean(user.bot), onNote: (text, state) => feedback(document.getElementById('paper-saved'), text, state)});
  setupWelcome(user || auth0Live);
  if (auth0Live && user?.role !== 'owner') document.body.dataset.auth0 = '';
  if (user?.role === 'owner' || auth0Live) {
    if (user?.role === 'owner') addOwnerAdmin(user);
    await initialize();
    if (initialHash === 'admin-users') openAdmin();
  } else await openVisitor(Boolean(user));
  if (inspectLink) openTradeStats(inspectLink);
})();
