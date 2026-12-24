// Saves the signed-in account's Paper trades and watchlist. A visitor's stay in the page, as before.
const url = '/api/account/state';

/** Loads what the server holds, then saves every change. Resolves with a function that waits for the last save. */
export async function keepAccount({paper, terminal, onNote, bot = false}) {
  let revision, latest;
  try {
    const response = await fetch(url, {credentials: 'same-origin', cache: 'no-store'});
    if (!response.ok) throw new Error();
    const state = await response.json();
    paper.keep(state.paper ?? null, next => { latest = next; queue(); });
    latest = state.paper ?? null;
    revision = state.revision;
    if (state.watchlist?.length) terminal.setWatchlist(state.watchlist);
    if (bot) {
      onNote('This account trades automatically. Changes you make here are not saved.');
      return async () => {};
    }
  } catch {
    onNote('Your saved trades could not be loaded, so nothing you do here is being saved. Reload to try again.', 'error');
    return async () => {};
  }
  let timer, sending = null, dirty = false, stopped = false;
  function queue(wait = 600) {
    if (stopped || bot) return;
    dirty = true;
    clearTimeout(timer);
    timer = setTimeout(flush, wait);
  }
  async function send() {
    const body = JSON.stringify({revision, watchlist: terminal.watchlist(), paper: latest});
    try {
      // keepalive lets a save outlive the page, but browsers cap it at 64 KB.
      const response = await fetch(url, {method: 'PUT', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body, keepalive: body.length < 60_000});
      const data = await response.json().catch(() => ({}));
      if (response.ok) {
        revision = data.revision;
        return onNote('Saved to your account.');
      }
      if ([400, 401, 409, 413].includes(response.status)) {
        stopped = true;
        return onNote({401: 'You are signed out, so changes are no longer saved. Sign in again.',
          409: data.error, 413: 'Your trade history is too large to save. Export the journal, then reset Paper.'}[response.status] ?? 'Changes could not be saved. Reload to try again.', 'error');
      }
      throw new Error();
    } catch {
      onNote('Not saved yet. Retrying…', 'error');
      queue(15_000);
    }
  }
  async function flush() {
    clearTimeout(timer);
    while (sending) await sending;
    if (!dirty || stopped) return;
    dirty = false;
    sending = send();
    await sending;
    sending = null;
  }
  document.getElementById('watchlist').addEventListener('pinschange', () => queue());
  document.addEventListener('visibilitychange', () => { if (document.hidden) void flush(); });
  onNote('Trades and watchlist are saved to your account.');
  return flush;
}

/** Hands a visitor's trades and watchlist to the account they just created. */
export async function carryOver(state) {
  const response = await fetch(url, {method: 'PUT', credentials: 'same-origin', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({...state, revision: 0})});
  if (!response.ok) throw new Error('Your account is ready, but the trades you made before signing up could not be saved.');
}
