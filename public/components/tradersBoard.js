// Leaderboard · Top 10 Traders: the public ranking, my own standing and the Ranked Paper account behind it.
import {badge, feedback, metricGrid, money, node, skeleton, timeLabel} from '../ui.js';
import {latestRequest} from '../lib/safeFetch.js';
import {marketDay} from './optionMath.js';
import {accountBook, accountFigures, contractName, facts, quoteTag} from './rankedPortfolio.js';

const WINDOWS = [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['all', 'All time']];
const pct = value => Number.isFinite(value) ? value.toFixed(1) + '%' : '—';
const signedPct = value => (value > 0 ? '+' : '') + pct(value);
const count = value => Number.isFinite(value) ? String(value) : '—';
const HORIZON_MS = 60 * 86_400_000, BOARD_SIZE = 10; // The server refuses contracts more than 60 days out.
const action = (text, run, css) => { const b = node('button', text, css); b.type = 'button'; b.onclick = run; return b; };
const field = (label, input) => { const box = node('label', label); box.append(input); return box; };
const input = attributes => Object.assign(node('input'), {required: true, autocomplete: 'off'}, attributes);
const section = (title, css) => { const box = node('section', undefined, 'data-card ' + css), body = node('div', undefined, 'traders-body'); box.append(node('h2', title), body); return {box, body}; };

/** What a member who joined may believe about their place. Only a published rank inside the first ten is on the board. */
export function standing({status, rank, eligibility}, minCohort = 10) {
  if (status === 'published' && rank) return rank <= BOARD_SIZE ? 'You are on the board at #' + rank + '.' : 'Ranked #' + rank + '. The board shows the first ' + BOARD_SIZE + '.';
  if (!eligibility.eligible) return 'You joined, but you do not qualify yet.';
  return 'You qualify. ' + (status === 'published' ? 'Your rank appears after the next daily update.' : status === 'cohort_building' ? 'The ranking opens at ' + minCohort + ' traders.' : 'The ranking is not published right now.');
}

function bar(have, need, label) {
  const row = node('div', undefined, 'need-row'), line = node('div', undefined, 'need-line'), track = node('div', undefined, 'need-track'), fill = node('i');
  const done = have >= need;
  line.append(node('span', label), node('strong', (done ? '✓ ' : '') + have + ' of ' + need));
  track.setAttribute('aria-hidden', 'true'); // The numbers beside it say the same.
  fill.style.width = Math.min(100, need > 0 ? 100 * have / need : 0) + '%';
  track.append(fill);
  row.append(line, track);
  return row;
}

/** api(path, method, signal, body) throws errors with status and code. signIn() opens the account screen. */
export function setupTraders(root, {api, signedIn, signIn}) {
  const switcher = node('div', undefined, 'lb-boards segmented'), panel = node('div', undefined, 'traders');
  switcher.setAttribute('role', 'group');
  switcher.setAttribute('aria-label', 'Leaderboard');
  const boards = [['picks', 'Weekly Contract Picks'], ['traders', 'Top 10 Traders']].map(([key, title]) => {
    const b = action(title, () => choose(key));
    b.dataset.board = key;
    switcher.append(b);
    return b;
  });
  root.prepend(switcher);
  root.append(panel);
  const boardRequest = latestRequest(), meRequest = latestRequest(), rankedRequest = latestRequest();
  let mode = 'paper', period = 'weekly', who = 'all', built = false, minimum, shown, bot = null;
  const pending = new Map(); // Every order without an answer keeps its key, so repeating it after another order cannot fill it twice.
  const controls = node('div', undefined, 'traders-controls'), notice = node('p');
  notice.setAttribute('role', 'status');
  const group = (label, items, pick, update = load) => {
    const box = node('div', undefined, 'segmented');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label);
    for (const [key, title] of items) { const b = action(title, () => { pick(key); paintControls(); void update(); }); b.dataset.value = key; box.append(b); }
    controls.append(box);
    return box;
  };
  const modes = group('Account type', [['paper', 'Ranked Paper'], ['live', 'Live']], key => { mode = key; });
  const windows = group('Period', WINDOWS, key => { period = key; });
  const groups = group('Traders', [['all', 'All'], ['people', 'Humans'], ['bots', 'AI Bots']], key => { who = key; }, () => { if (shown) renderBoard(shown); });
  groups.hidden = true;
  const ranking = section('Top 10 Traders', 'traders-ranking'), mine = section('My standing', 'traders-me'), ranked = section('Ranked Paper account', 'traders-ranked');

  function paintControls() {
    for (const [box, value] of [[modes, mode], [windows, period], [groups, who]]) for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === value));
  }
  function choose(key) {
    root.dataset.board = key;
    for (const b of boards) b.setAttribute('aria-pressed', String(b.dataset.board === key));
    if (key !== 'traders') { boardRequest.cancel(); meRequest.cancel(); return; }
    if (!built) { built = true; panel.append(controls, notice, ranking.box, mine.box, ranked.box); paintControls(); }
    void load();
    void loadRanked();
  }
  const failed = (body, error, retry) => body.replaceChildren(node('p', error.message || 'Could not load this. Try again.'), action('Try again', retry));
  const query = () => '?' + new URLSearchParams({mode, window: period});

  async function load() {
    feedback(notice);
    const request = boardRequest.start();
    shown = null;
    if (!ranking.body.childElementCount) ranking.body.replaceChildren(skeleton());
    ranking.box.setAttribute('aria-busy', 'true');
    void loadMe();
    try {
      const data = await api('leaderboard/users' + query(), 'GET', request.signal);
      if (request.current()) renderBoard(data);
    } catch (error) {
      if (!request.ignore(error)) failed(ranking.body, error, load);
    } finally {
      if (request.current()) ranking.box.setAttribute('aria-busy', 'false');
    }
  }
  function renderBoard(data) {
    shown = data;
    // Two separate rankings: a bot never takes a place, or a number, among people. Older servers send no bots.
    const bots = mode === 'paper' ? data.bots ?? [] : [];
    groups.hidden = !bots.length;
    ranking.box.dataset.status = data.status;
    ranking.body.replaceChildren(...(bots.length && who === 'bots' ? [] : people(data)), ...(bots.length && who !== 'people' ? botList(bots) : []));
  }
  function botList(bots) {
    const list = node('ul', undefined, 'trader-list bot-list');
    for (const b of bots) {
      const item = node('li'), tags = node('span', undefined, 'bot-tags');
      tags.append(badge('AI Bot', 'positive'), badge(b.strategyLabel), quoteTag(b.quoteSource, b.delayed));
      item.append(node('strong', b.name), tags, facts([['Total equity', money(b.equity)], ['Total return', signedPct(b.totalReturnPct)], [b.days < 30 ? 'Since start' : 'Last 30 days', signedPct(b.return30dPct)],
        ['Max drawdown', pct(b.maxDrawdownPct)], ['Win rate', pct(b.winRatePct)], ['Closed trades', count(b.closedTrades)], ['Open positions', count(b.openPositions)], ['Updated', timeLabel(b.asOf)]]));
      list.append(item);
    }
    return [node('h3', 'AI Bots'), list, node('small', 'Simulated accounts that trade by automated rules at real quotes. They are listed apart from people. Past results do not predict future ones.')];
  }
  function people({status, asOf, minCohort, eligibleCount, rows = []}) {
    minimum = minCohort;
    if (status === 'published') {
      const list = node('ol', undefined, 'trader-list');
      for (const row of rows) {
        const item = node('li'), score = node('span', Number.isFinite(row.score) ? row.score.toFixed(1) : '—', 'trader-score');
        score.title = 'Trader score';
        item.append(node('span', '#' + row.rank, 'trader-rank'), node('strong', row.pseudonym), score,
          facts([['Return', signedPct(row.twrPct)], ['Max drawdown', pct(row.maxDrawdownPct)], ['Win rate', pct(row.winRatePct)], ['Closed cycles', count(row.closedCycles)]]));
        list.append(item);
      }
      return [list, node('small', eligibleCount + ' eligible traders' + (asOf ? ' · Updated ' + timeLabel(asOf) : '') + '. Traders appear under a name they chose, and only if they opted in.')];
    }
    if (status === 'cohort_building') return [node('p', 'The ranking opens when ' + minCohort + ' traders qualify, so nobody is ranked against a handful of people.'), bar(eligibleCount, minCohort, 'Eligible traders')];
    if (status === 'disabled') return [node('p', 'Live account ranking is switched off. Ranked Paper is the one that counts for now.'),
      action('Show Ranked Paper', () => { mode = 'paper'; paintControls(); void load(); })];
    return [node('p', 'The trader ranking is not available right now. Weekly Contract Picks still works.'), action('Try again', load)];
  }

  function signedOut(body, text) {
    body.replaceChildren(node('p', text), action('Sign in or create an account', signIn, 'button-primary'));
  }
  async function loadMe() {
    const request = meRequest.start();
    if (!signedIn()) return signedOut(mine.body, 'Sign in to see your progress and choose whether to appear on the board.');
    if (!mine.body.childElementCount) mine.body.replaceChildren(skeleton());
    try {
      const data = await api('leaderboard/users/me' + query(), 'GET', request.signal);
      if (request.current()) renderMe(data);
    } catch (error) {
      if (request.ignore(error)) return;
      if (error.status === 401) signedOut(mine.body, error.message);
      else failed(mine.body, error, loadMe);
    }
  }
  function renderMe(me) {
    mine.box.dataset.status = me.status;
    if (bot) return mine.body.replaceChildren(node('p', 'This account trades automatically. AI bots have their own list and never take a place among people.'));
    if (me.status === 'disabled' || me.status === 'unavailable') {
      return mine.body.replaceChildren(node('p', me.status === 'disabled' ? 'Live accounts cannot join yet.' : 'Your standing is not available right now.'));
    }
    const {eligible, requirements} = me.eligibility;
    const parts = [metricGrid([['Rank', me.rank ? '#' + me.rank : '—'], ['Score', Number.isFinite(me.score) ? me.score.toFixed(1) : '—'], ['Return', signedPct(me.metrics.twrPct)], ['Max drawdown', pct(me.metrics.maxDrawdownPct)]]),
      node('h3', eligible ? 'You qualify for this period' : 'What you still need'), ...requirements.map(r => bar(r.have, r.need, r.label))];
    const cooling = me.cooldownUntil && Date.parse(me.cooldownUntil) > Date.now();
    if (me.optedIn) {
      const leave = action('Leave the leaderboard', () => prefer(leave, {mode, optIn: false}));
      const line = node('p', standing(me, minimum) + ' Your public name is ');
      line.append(node('strong', me.pseudonym), '. Your real name, account and trades are never shown.');
      parts.push(line, leave, node('small', 'Leaving works at once. You can join again after 7 days.'));
    } else {
      const form = node('form'), name = node('input'), join = node('button', 'Join the leaderboard', 'button-primary');
      Object.assign(name, {name: 'pseudonym', required: true, minLength: 3, maxLength: 20, pattern: '[A-Za-z0-9][A-Za-z0-9 _\\-]{2,19}', autocomplete: 'off', value: me.pseudonym ?? '', title: '3 to 20 letters, numbers, spaces, hyphens or underscores'});
      join.type = 'submit';
      name.disabled = join.disabled = Boolean(cooling);
      form.className = 'traders-form';
      form.append(field('Public name', name), join);
      form.onsubmit = event => { event.preventDefault(); void prefer(join, {mode, optIn: true, pseudonym: name.value.trim()}); };
      parts.push(form, node('small', cooling ? 'You left the board recently. You can join again on ' + timeLabel(me.cooldownUntil) + '.'
        : 'Results count from the day you join. Earlier trades do not count. Joining is optional: only this name, your score and the percentages above become public. Do not use your real name or username.'));
    }
    mine.body.replaceChildren(...parts);
  }
  async function prefer(button, body) {
    button.disabled = true;
    try {
      const saved = await api('leaderboard/users/preferences', 'PATCH', undefined, body);
      await load();
      feedback(notice, saved.optedIn ? 'You joined as ' + saved.pseudonym + '.' : 'You left the leaderboard.', 'success');
    } catch (error) {
      button.disabled = false;
      feedback(notice, error.message, 'error');
      if (error.code === 'cooldown_active') void loadMe();
    }
  }

  async function loadRanked() {
    const request = rankedRequest.start();
    if (!signedIn()) {
      bot = null;
      return signedOut(ranked.body, 'The ranked account is simulated: $100,000 once, with no reset. Sign in to open it.');
    }
    if (!ranked.body.childElementCount) ranked.body.replaceChildren(skeleton());
    try {
      const data = await api('ranked-paper/account', 'GET', request.signal);
      if (request.current()) renderRanked(data);
    } catch (error) {
      if (request.ignore(error)) return;
      if (error.status === 401) signedOut(ranked.body, error.message);
      else failed(ranked.body, error, loadRanked);
    }
  }
  // An open roll form survives a refresh of the account, so a lost reply never clears what was typed.
  let rolls = new Map();
  const figures = node('div'), book = node('div'), orderNotice = node('p'), orderForm = buildForm();
  orderNotice.setAttribute('role', 'status');
  orderNotice.tabIndex = -1;
  function renderRanked(account) {
    ranked.box.dataset.status = account.status;
    if (account.status === 'unavailable') return ranked.body.replaceChildren(node('p', 'Ranked Paper is not available right now. Your Practice account is not affected.'), action('Try again', loadRanked));
    const wasBot = Boolean(bot), kept = rolls;
    bot = account.bot ?? null;
    if (Boolean(bot) !== wasBot) void loadMe(); // The join form belongs to people only.
    figures.replaceChildren(...accountFigures(account));
    orderForm.hidden = Boolean(account.paused);
    rolls = new Map();
    book.replaceChildren(...accountBook(account, p => {
      if (bot) return [];
      const close = action('Buy to Close', () => {
        if (!confirm('Buy back ' + p.contracts + ' × ' + contractName(p) + ' at the current ask? This is permanent.')) return;
        void order({action: 'BTC', ticker: p.ticker, kind: p.kind, strike: p.strike, expiration: p.expiration, contracts: p.contracts}, close);
      });
      close.setAttribute('aria-label', 'Buy to Close ' + contractName(p));
      const key = [contractName(p), p.contracts].join(), roll = kept.get(key) ?? rollForm(p);
      rolls.set(key, roll);
      return [close, roll];
    }));
    if (bot || !orderForm.isConnected) {
      const note = node('p', undefined, 'ranked-note');
      note.append(badge('Simulated', 'warning'), bot ? ' This account trades automatically: ' + bot.strategyLabel + '. Real quotes, simulated fills, no broker order. It takes no manual orders.' :
        ' No real money and no broker order. This account is permanent: $100,000 once, no reset, and every fill stays on record. It is separate from your Practice account.');
      ranked.body.replaceChildren(note, figures, book, ...(bot ? [] : [orderForm, orderNotice]));
    }
  }
  /** One order for both legs. The browser limits only what the server will refuse: an earlier date, a lower call or a higher put. */
  function rollForm(p) {
    const box = node('details', undefined, 'ranked-roll'), name = node('summary', 'Roll'), form = node('form', undefined, 'traders-form');
    const strike = input({type: 'number', min: p.kind === 'CALL' ? p.strike : '.01', max: p.kind === 'CALL' ? '' : p.strike, step: '.01', value: p.strike, inputMode: 'decimal'});
    const expiration = input({type: 'date', min: new Date(Date.parse(p.expiration) + 86_400_000).toISOString().slice(0, 10), max: marketDay(Date.now() + HORIZON_MS)});
    const contracts = input({type: 'number', min: '1', max: p.contracts, step: '1', value: p.contracts, inputMode: 'numeric'}), send = node('button', 'Roll position', 'button-primary');
    name.setAttribute('aria-label', 'Roll ' + contractName(p));
    send.type = 'submit';
    form.append(field('New strike', strike), field('New expiration', expiration), field('Contracts to roll', contracts), send,
      node('small', (p.kind === 'CALL' ? 'Same strike or higher' : 'Same strike or lower') + ', later date. The server buys back at the live ask and sells at the live bid, with a $0.65 fee per contract on each side. Both fill or neither does.'));
    form.onsubmit = event => {
      event.preventDefault();
      const next = {...p, strike: strike.valueAsNumber, expiration: expiration.value}, count = contracts.valueAsNumber;
      if (!confirm('Roll ' + count + ' × ' + contractName(p) + ' to ' + contractName(next) + ' at current quotes? This is permanent.')) return;
      void order({action: 'ROLL', ticker: p.ticker, kind: p.kind, strike: p.strike, expiration: p.expiration, contracts: count, rollTo: {strike: next.strike, expiration: next.expiration}}, send);
    };
    box.append(name, form);
    return box;
  }
  function buildForm() {
    const form = node('form', undefined, 'traders-form ranked-order'), kind = node('select');
    kind.append(new Option('Put (cash-secured)', 'PUT'), new Option('Call (covered)', 'CALL'));
    const ticker = input({maxLength: 15, pattern: '[A-Za-z][A-Za-z0-9.\\-]{0,14}', title: 'A stock ticker such as SPY'});
    ticker.setAttribute('autocapitalize', 'characters');
    const strike = input({type: 'number', min: '.01', step: '.01', inputMode: 'decimal'}), expiration = input({type: 'date', min: marketDay(Date.now()), max: marketDay(Date.now() + HORIZON_MS)});
    const contracts = input({type: 'number', min: '1', max: '1000', step: '1', value: '1', inputMode: 'numeric'}), send = node('button', 'Sell to Open', 'button-primary');
    send.type = 'submit';
    form.append(node('h3', 'New ranked order'), field('Ticker', ticker), field('Put or call', kind), field('Strike', strike), field('Expiration', expiration), field('Contracts', contracts), send,
      node('small', 'Up to 60 days out. You do not enter a price. The server fills at the live bid with a $0.65 fee per contract, while the market is open.'));
    form.onsubmit = event => {
      event.preventDefault();
      void order({action: 'STO', ticker: ticker.value.trim().toUpperCase(), kind: kind.value, strike: strike.valueAsNumber, expiration: expiration.value, contracts: contracts.valueAsNumber}, send);
    };
    return form;
  }
  /** One key per intended order. An unanswered order keeps its key, so sending it again can never fill twice. */
  async function order(body, button) {
    const same = JSON.stringify(body);
    if (!pending.has(same)) pending.set(same, crypto.randomUUID());
    button.disabled = true;
    feedback(orderNotice, 'Sending the simulated order…');
    try {
      const {order: fill, account, replayed} = await api('ranked-paper/orders', 'POST', undefined, {idempotencyKey: pending.get(same), ...body});
      pending.delete(same);
      rankedRequest.cancel();
      renderRanked(account);
      feedback(orderNotice, (replayed ? 'This order had already filled. Nothing new was sent: ' : 'Simulated fill: ') + (body.action === 'ROLL' ? 'rolled into' : fill.type) + ' ' + fill.contracts + ' × ' + contractName(fill) + ' at ' + money(fill.price) + '.', 'success');
      void loadMe();
    } catch (error) {
      if (error.code === 'idempotency_conflict') pending.delete(same);
      const answered = error.status >= 400 && error.status < 500;
      feedback(orderNotice, error.message + (answered ? '' : ' If you send the same order again it cannot fill twice.'), 'error');
      if (!answered) void loadRanked(); // It may have filled before the reply was lost.
    } finally {
      button.disabled = false;
      // A disabled or replaced button drops the keyboard focus.
      if (document.activeElement === document.body) (button.isConnected ? button : orderNotice).focus();
    }
  }

  // Signing in or out, or coming back to this tab, refreshes every panel here.
  const again = new MutationObserver(() => { if (root.dataset.board === 'traders' && !root.hidden) { void load(); void loadRanked(); } });
  again.observe(document.body, {attributes: true, attributeFilter: ['data-account']});
  again.observe(root, {attributes: true, attributeFilter: ['hidden']});
  choose('picks');
}
