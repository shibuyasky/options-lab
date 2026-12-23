// Leaderboard · Top 10 Traders: the public ranking, my own standing and the Ranked Paper account behind it.
import {badge, dateLabel, feedback, metricGrid, money, node, skeleton, timeLabel} from '../ui.js';
import {latestRequest} from '../lib/safeFetch.js';
import {marketDay} from './optionMath.js';

const WINDOWS = [['weekly', 'Weekly'], ['monthly', 'Monthly'], ['all', 'All time']];
const pct = value => Number.isFinite(value) ? value.toFixed(1) + '%' : '—';
const signedPct = value => (value > 0 ? '+' : '') + pct(value);
const count = value => Number.isFinite(value) ? String(value) : '—';
const HORIZON_MS = 60 * 86_400_000, BOARD_SIZE = 10; // The server refuses contracts more than 60 days out.
const contractName = p => p.ticker + ' ' + money(p.strike) + ' ' + p.kind.toLowerCase() + ' · ' + dateLabel(p.expiration);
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
/** How old the ranked net liquidity is. An older server does not say, so it reads as an estimate. */
export function valueNote({status, netLiqAsOf: asOf, netLiqEstimated: estimated}) {
  if (status === 'not_opened' || (estimated === false && !asOf)) return '';
  return asOf ? (estimated === false ? 'As of ' : 'Estimated · as of ') + dateLabel(asOf) + ' close' : asOf === null ? 'Based on fill prices' : 'Estimated';
}
/** Title and detail of one ledger line. An expiration or assignment has no price and no fee. */
export function fillText(f) {
  const shares = f.contracts * 100 + ' shares at ' + money(f.strike), done = {EXPIRE: ['Expired', f.contracts + ' × ended worthless'], ASSIGN: ['Assigned', 'Bought ' + shares], CALLED: ['Called away', 'Sold ' + shares]}[f.type];
  return [(done?.[0] ?? f.type) + ' ' + contractName(f), (done?.[1] ?? f.contracts + ' × ' + money(f.price) + ' · fee ' + money(f.fee)) + ' · ' + timeLabel(f.at)];
}
/** Title and detail of a dividend, a split or a strike lowered by a special dividend. */
export const actionText = e => e.settledAt != null ? [e.ticker + ' settled in cash', (e.type === 'SPLIT' ? 'Split or spin-off' : 'Special dividend') + ' on ' + dateLabel(e.date) + ' · shares and options closed at the ' + money(e.settledAt) + ' close before it'] :
  e.type === 'SPLIT' ? [e.ticker + ' split ' + e.ratio + ' for 1', dateLabel(e.date)] :
  e.type === 'ADJUST' ? [e.ticker + ' strikes lowered by ' + money(e.strikeCut), 'Special dividend · ' + dateLabel(e.date)] :
  [e.ticker + ' dividend', e.shares + ' shares · +' + money(e.cash) + ' · ' + dateLabel(e.date)];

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
  let mode = 'paper', period = 'weekly', built = false, minimum;
  const pending = new Map(); // Every order without an answer keeps its key, so repeating it after another order cannot fill it twice.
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
    minimum = minCohort;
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
  // An open roll form survives a refresh of the account, so a lost reply never clears what was typed.
  let rolls = new Map();
  const figures = node('div'), book = node('div'), orderNotice = node('p'), orderForm = buildForm();
  orderNotice.setAttribute('role', 'status');
  orderNotice.tabIndex = -1;
  function renderRanked(account) {
    ranked.box.dataset.status = account.status;
    if (account.status === 'unavailable') return ranked.body.replaceChildren(node('p', 'Ranked Paper is not available right now. Your Practice account is not affected.'), action('Try again', loadRanked));
    figures.replaceChildren(metricGrid([['Net liquidity', money(account.netLiq)], ['Buying power', money(account.buyingPower)], ['Cash', money(account.cash)], ['Held for puts', money(account.reserved)]]));
    const note = valueNote(account);
    if (note) figures.append(node('small', 'Net liquidity: ' + note));
    if (account.paused) figures.append(node('p', 'This account is paused. ' + account.paused, 'impact-warning'));
    orderForm.hidden = Boolean(account.paused);
    const list = node('ul', undefined, 'ranked-list'), kept = rolls;
    rolls = new Map();
    for (const p of account.positions) {
      const item = node('li'), close = action('Buy to Close', () => {
        if (!confirm('Buy back ' + p.contracts + ' × ' + contractName(p) + ' at the current ask? This is permanent.')) return;
        void order({action: 'BTC', ticker: p.ticker, kind: p.kind, strike: p.strike, expiration: p.expiration, contracts: p.contracts}, close);
      });
      close.setAttribute('aria-label', 'Buy to Close ' + contractName(p));
      const key = [contractName(p), p.contracts].join(), roll = kept.get(key) ?? rollForm(p);
      rolls.set(key, roll);
      item.append(node('strong', contractName(p)), node('span', p.contracts + (p.contracts === 1 ? ' contract' : ' contracts') + ' sold at ' + money(p.entryPrice)), close, roll);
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
        const item = node('li'), [title, detail] = fillText(f);
        item.append(node('strong', title), node('span', detail));
        fills.append(item);
      }
      past.append(node('summary', 'Recent fills (' + account.recent.length + ')'), fills);
      book.append(past);
    }
    const events = account.corporateActions ?? []; // Missing on an older server.
    if (events.length) {
      const past = node('details'), items = node('ul', undefined, 'ranked-list');
      for (const e of events) {
        const item = node('li'), [title, detail] = actionText(e);
        item.append(node('strong', title), node('span', detail));
        items.append(item);
      }
      past.append(node('summary', 'Dividends and splits (' + events.length + ')'), items);
      book.append(past);
    }
    if (!orderForm.isConnected) {
      const note = node('p', undefined, 'ranked-note');
      note.append(badge('Simulated', 'warning'), ' No real money and no broker order. This account is permanent: $100,000 once, no reset, and every fill stays on record. It is separate from your Practice account.');
      ranked.body.replaceChildren(note, figures, book, orderForm, orderNotice);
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
