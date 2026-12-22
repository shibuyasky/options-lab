// Leaderboard · Top 10 Traders: the public ranking, my own standing and the Ranked Paper account behind it.
import {badge, dateLabel, feedback, metricGrid, money, node, skeleton, timeLabel} from '../ui.js';
import {latestRequest} from '../lib/safeFetch.js';
import {marketDay} from './optionMath.js';

const WINDOWS = [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['all', 'All time']];
const pct = value => Number.isFinite(value) ? value.toFixed(1) + '%' : '—';
const signedPct = value => (value > 0 ? '+' : '') + pct(value);
const count = value => Number.isFinite(value) ? String(value) : '—';
const contractName = p => p.ticker + ' ' + money(p.strike) + ' ' + p.kind.toLowerCase() + ' · ' + dateLabel(p.expiration);
const action = (text, run, css) => { const b = node('button', text, css); b.type = 'button'; b.onclick = run; return b; };
const field = (label, input) => { const box = node('label', label); box.append(input); return box; };
const section = (title, css) => { const box = node('section', undefined, 'data-card ' + css), body = node('div', undefined, 'traders-body'); box.append(node('h2', title), body); return {box, body}; };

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
  let mode = 'paper', period = 'weekly', built = false, pending = null;
  const controls = node('div', undefined, 'traders-controls'), notice = node('p');
  notice.setAttribute('role', 'status');
  const group = (label, items, pick) => {
    const box = node('div', undefined, 'segmented');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label);
    for (const [key, title] of items) { const b = action(title, () => { pick(key); paintControls(); void load(); }); b.dataset.value = key; box.append(b); }
    controls.append(box);
    return box;
  };
  const modes = group('Account type', [['paper', 'Ranked Paper'], ['live', 'Live']], key => { mode = key; });
  const windows = group('Period', WINDOWS, key => { period = key; });
  const ranking = section('Top 10 Traders', 'traders-ranking'), mine = section('My standing', 'traders-me'), ranked = section('Ranked Paper account', 'traders-ranked');

  function paintControls() {
    for (const [box, value] of [[modes, mode], [windows, period]]) for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === value));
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
  function renderBoard({status, asOf, minCohort, eligibleCount, rows = []}) {
    ranking.box.dataset.status = status;
    if (status === 'published') {
      const list = node('ol', undefined, 'trader-list');
      for (const row of rows) {
        const item = node('li'), facts = node('dl');
        for (const [label, value] of [['Return', signedPct(row.twrPct)], ['Max drawdown', pct(row.maxDrawdownPct)], ['Win rate', pct(row.winRatePct)], ['Closed cycles', count(row.closedCycles)]]) {
          const pair = node('div');
          pair.append(node('dt', label), node('dd', value));
          facts.append(pair);
        }
        const score = node('span', Number.isFinite(row.score) ? row.score.toFixed(1) : '—', 'trader-score');
        score.title = 'Trader score';
        item.append(node('span', '#' + row.rank, 'trader-rank'), node('strong', row.pseudonym), score, facts);
        list.append(item);
      }
      ranking.body.replaceChildren(list, node('small', eligibleCount + ' eligible traders' + (asOf ? ' · Updated ' + timeLabel(asOf) : '') + '. Traders appear under a name they chose, and only if they opted in.'));
    } else if (status === 'cohort_building') {
      ranking.body.replaceChildren(node('p', 'The ranking opens when ' + minCohort + ' traders qualify, so nobody is ranked against a handful of people.'), bar(eligibleCount, minCohort, 'Eligible traders'));
    } else if (status === 'disabled') {
      ranking.body.replaceChildren(node('p', 'Live account ranking is switched off. Ranked Paper is the one that counts for now.'),
        action('Show Ranked Paper', () => { mode = 'paper'; paintControls(); void load(); }));
    } else ranking.body.replaceChildren(node('p', 'The trader ranking is not available right now. Weekly Contract Picks still works.'), action('Try again', load));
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
    if (me.status === 'disabled' || me.status === 'unavailable') {
      return mine.body.replaceChildren(node('p', me.status === 'disabled' ? 'Live accounts cannot join yet.' : 'Your standing is not available right now.'));
    }
    const {eligible, requirements} = me.eligibility;
    const parts = [metricGrid([['Rank', me.rank ? '#' + me.rank : '—'], ['Score', Number.isFinite(me.score) ? me.score.toFixed(1) : '—'], ['Return', signedPct(me.metrics.twrPct)], ['Max drawdown', pct(me.metrics.maxDrawdownPct)]]),
      node('h3', eligible ? 'You qualify for this period' : 'What you still need'), ...requirements.map(r => bar(r.have, r.need, r.label))];
    const cooling = me.cooldownUntil && Date.parse(me.cooldownUntil) > Date.now();
    if (me.optedIn) {
      const leave = action('Leave the leaderboard', () => prefer(leave, {mode, optIn: false}));
      const line = node('p', eligible ? 'You are on the board as ' : 'You joined. Once you qualify you appear as ');
      line.append(node('strong', me.pseudonym), '. Your name, account and trades are never shown.');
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
        : 'Optional. Only this name, your score and the percentages above become public. Do not use your real name or username.'));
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
      feedback(notice, error.data?.cooldownUntil ? 'You can join again on ' + timeLabel(error.data.cooldownUntil) + '.' : error.message, 'error');
      if (error.code === 'cooldown_active') void loadMe();
    }
  }

  async function loadRanked() {
    const request = rankedRequest.start();
    if (!signedIn()) return signedOut(ranked.body, 'The ranked account is simulated: $100,000 once, with no reset. Sign in to open it.');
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
  const figures = node('div'), book = node('div'), orderNotice = node('p'), orderForm = buildForm();
  orderNotice.setAttribute('role', 'status');
  function renderRanked(account) {
    ranked.box.dataset.status = account.status;
    if (account.status === 'unavailable') return ranked.body.replaceChildren(node('p', 'Ranked Paper is not available right now. Your Practice account is not affected.'), action('Try again', loadRanked));
    figures.replaceChildren(metricGrid([['Net liquidity', money(account.netLiq)], ['Buying power', money(account.buyingPower)], ['Cash', money(account.cash)], ['Held for puts', money(account.reserved)]]));
    const list = node('ul', undefined, 'ranked-list');
    for (const p of account.positions) {
      const item = node('li'), close = action('Buy to Close', () => {
        if (!confirm('Buy back ' + p.contracts + ' × ' + contractName(p) + ' at the current ask? This is permanent.')) return;
        void order({action: 'BTC', ticker: p.ticker, kind: p.kind, strike: p.strike, expiration: p.expiration, contracts: p.contracts}, close);
      });
      close.setAttribute('aria-label', 'Buy to Close ' + contractName(p));
      item.append(node('strong', contractName(p)), node('span', p.contracts + (p.contracts === 1 ? ' contract' : ' contracts') + ' sold at ' + money(p.entryPrice)), close);
      list.append(item);
    }
    for (const s of account.shares) {
      const item = node('li');
      item.append(node('strong', s.ticker + ' shares'), node('span', s.shares + ' held · ' + s.available + ' free for calls · cost ' + money(s.costBasis)));
      list.append(item);
    }
    book.replaceChildren(node('h3', 'Open positions'), list.childElementCount ? list : node('p', account.status === 'not_opened' ? 'Not opened yet. Your first accepted order opens it with ' + money(account.startingCash) + '.' : 'No open position.'));
    if (account.recent.length) {
      const past = node('details'), fills = node('ul', undefined, 'ranked-list');
      for (const f of account.recent) {
        const item = node('li');
        item.append(node('strong', f.type + ' ' + contractName(f)), node('span', f.contracts + ' × ' + money(f.price) + ' · fee ' + money(f.fee) + ' · ' + timeLabel(f.at)));
        fills.append(item);
      }
      past.append(node('summary', 'Recent fills (' + account.recent.length + ')'), fills);
      book.append(past);
    }
    if (!orderForm.isConnected) {
      const note = node('p', undefined, 'ranked-note');
      note.append(badge('Simulated', 'warning'), ' No real money and no broker order. This account is permanent: $100,000 once, no reset, and every fill counts. It is separate from your Practice account.');
      ranked.body.replaceChildren(note, figures, book, orderForm, orderNotice);
    }
  }
  function buildForm() {
    const form = node('form', undefined, 'traders-form ranked-order'), kind = node('select');
    kind.append(new Option('Put (cash-secured)', 'PUT'), new Option('Call (covered)', 'CALL'));
    const input = attributes => Object.assign(node('input'), {required: true, autocomplete: 'off'}, attributes);
    const ticker = input({maxLength: 15, pattern: '[A-Za-z][A-Za-z0-9.\\-]{0,14}', title: 'A stock ticker such as SPY'});
    ticker.setAttribute('autocapitalize', 'characters');
    const strike = input({type: 'number', min: '.01', step: '.01', inputMode: 'decimal'}), expiration = input({type: 'date', min: marketDay(Date.now())});
    const contracts = input({type: 'number', min: '1', max: '1000', step: '1', value: '1', inputMode: 'numeric'}), send = node('button', 'Sell to Open', 'button-primary');
    send.type = 'submit';
    form.append(node('h3', 'New ranked order'), field('Ticker', ticker), field('Put or call', kind), field('Strike', strike), field('Expiration', expiration), field('Contracts', contracts), send,
      node('small', 'You do not enter a price. The server fills at the live bid with a $0.65 fee per contract, while the market is open.'));
    form.onsubmit = event => {
      event.preventDefault();
      void order({action: 'STO', ticker: ticker.value.trim().toUpperCase(), kind: kind.value, strike: strike.valueAsNumber, expiration: expiration.value, contracts: contracts.valueAsNumber}, send);
    };
    return form;
  }
  /** One key per intended order. An unanswered order keeps its key, so sending it again can never fill twice. */
  async function order(body, button) {
    const same = JSON.stringify(body);
    if (pending?.same !== same) pending = {same, key: crypto.randomUUID()};
    button.disabled = true;
    feedback(orderNotice, 'Sending the simulated order…');
    try {
      const {order: fill, account} = await api('ranked-paper/orders', 'POST', undefined, {idempotencyKey: pending.key, ...body});
      pending = null;
      rankedRequest.cancel();
      renderRanked(account);
      feedback(orderNotice, 'Simulated fill: ' + fill.type + ' ' + fill.contracts + ' × ' + contractName(fill) + ' at ' + money(fill.price) + '.', 'success');
      void loadMe();
    } catch (error) {
      if (error.code === 'idempotency_conflict') pending = null;
      const answered = error.status >= 400 && error.status < 500;
      feedback(orderNotice, error.message + (answered ? '' : ' If you send the same order again it cannot fill twice.'), 'error');
      if (!answered) void loadRanked(); // It may have filled before the reply was lost.
    } finally {
      button.disabled = false;
    }
  }

  // Signing in or out, or coming back to this tab, refreshes every panel here.
  const again = new MutationObserver(() => { if (root.dataset.board === 'traders' && !root.hidden) { void load(); void loadRanked(); } });
  again.observe(document.body, {attributes: true, attributeFilter: ['data-account']});
  again.observe(root, {attributes: true, attributeFilter: ['hidden']});
  choose('picks');
}
