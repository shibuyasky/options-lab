export function liveReady(session, health) {
  return session?.authenticated === true && session.mode === 'live' && session.capabilities?.snaptrade === true &&
    health?.core?.live === true && health.checks?.encryption === 'ok' && health.checks?.snaptrade === 'ok' &&
    ['ok', 'configured', 'public_fallback'].includes(health.checks?.marketFeed);
}

export function setupLiveMode({readSession, readHealth, readPortfolio, activate, signIn, connect, paper, leaderboardActive}) {
  const byId = id => document.getElementById(id);
  const drawer = byId('live-drawer');
  const status = byId('live-setup-status');
  const toggle = byId('mode-live');
  const action = byId('live-connect');
  let session;
  let pending = false;
  let generation = 0;

  function cancel() {
    generation++;
    pending = false;
    toggle.disabled = false;
    if (drawer.open) drawer.close();
  }

  function show(health) {
    const checks = byId('live-checks');
    checks.replaceChildren();
    for (const [key, label] of [['database', 'Database'], ['encryption', 'Encryption'], ['snaptrade', 'SnapTrade'], ['marketFeed', 'Market Data']]) {
      const row = document.createElement('div');
      const name = document.createElement('dt');
      const value = document.createElement('dd');
      name.textContent = label;
      const result = health?.checks?.[key];
      value.textContent = ({ok: 'Ready', configured: 'Provider configured', public_fallback: 'Public delayed feed; availability varies', unconfigured: 'Setup needed', theoretical: 'Setup needed', failed: 'Unavailable'})[result] ?? 'Could not check';
      value.dataset.ready = String(result === 'ok' || result === 'configured');
      row.append(name, value);
      checks.append(row);
    }
    action.disabled=false;
    const aliasOnly = !session?.authenticated && byId('login')?.dataset?.aliasOnly === 'true';
    action.textContent=session?.authenticated?'Connect brokerage':aliasOnly?'Open Preview Alias':'Sign in';
    status.textContent=session?.authenticated?'Session active. Connect a brokerage to load holdings.':
      aliasOnly?'Sign-in is available at the fixed Preview address.':'Sign in to access your brokerage. Service health checks do not establish a user session.';
    action.hidden = session?.liveBlocked === true;
    if (action.hidden) status.textContent = 'Live brokerage is available to the owner account only. Paper and the Leaderboard work for everyone.';
    if (!drawer.open) drawer.showModal();
  }

  async function open() {
    if (pending) return;
    const current = ++generation;
    pending = true;
    toggle.disabled = true;
    let health;
    try {
      const results = await Promise.allSettled([readSession(), readHealth()]);
      if (current !== generation) return;
      session = results[0].status === 'fulfilled' ? results[0].value : null;
      health = results[1].status === 'fulfilled' ? results[1].value : null;
      // Public rankings need no linked brokerage. The app still validates the Live session on activation.
      if (leaderboardActive?.() && session?.authenticated === true && session.mode === 'live') {
        if (drawer.open) drawer.close();
        await activate();
        return;
      }
      if (liveReady(session, health)) {
        const portfolio = await readPortfolio();
        if (current !== generation) return;
        if (portfolio.connected === true) {
          if (drawer.open) drawer.close();
          await activate();
          return;
        }
      }
      show(health);
    } catch (error) {
      if (current === generation) {show(health);status.textContent=error.message||'Portfolio check failed. Retry Live.';action.disabled=true;}
    } finally {
      if (current === generation) {
        pending = false;
        toggle.disabled = false;
      }
    }
  }

  toggle.addEventListener('click', open);
  byId('mode-paper').addEventListener('click', () => { cancel(); paper(); });
  byId('live-paper').addEventListener('click', () => { cancel(); paper(); });
  byId('close-live-drawer').addEventListener('click', cancel);
  drawer.addEventListener('cancel', cancel);
  action.addEventListener('click', async () => {
    action.disabled = true;
    status.textContent = 'Opening secure sign-in and brokerage connection…';
    try {
      if (!session?.authenticated) await signIn();
      else await connect();
    } catch (error) {
      status.textContent = error.message || 'Could not open setup. Try again or continue in Paper Mode.';
    } finally { action.disabled = false; }
  });
  return {open, cancel};
}
