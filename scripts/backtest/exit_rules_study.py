"""Hold, 50% profit, 21 days left, or either: which exit is better for cash-secured puts on real SPY, QQQ and IWM quotes?

  python scripts/backtest/exit_rules_study.py <folder with the data-v1 parquet files> [out.json]
  python scripts/backtest/exit_rules_study.py --self-test

Rules and marks: docs/obsidian/research/12-exit-rules-real-quotes-plan.md, committed before the first run. Needs numpy and pyarrow.
"""
import bisect, datetime as dt, json, math, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from real_quote_calibration import yahoo
from ivr_gate_study import COSTS, FEE, FIRST_WEEK, FUNDS, SPLIT, draws, good, load, monday, num, r3, sharpe

RULES, PLACES = ('Hold', 'TP50', 'DTE21', 'TP50_DTE21'), 6
SHARE = 1 / (len(FUNDS) * PLACES)

def closes(rule, bid, ask, left):
    return rule != 'Hold' and ('TP50' in rule and ask <= .5 * bid or 'DTE21' in rule and left <= 21)

def outcome(c, rule=None, after=None):
    """Exit index within the trade (last = expiry) for a rule, or for a fixed number of calendar days."""
    for k in range(1, len(c['days']) - 1):
        q = c['quotes'][k]
        if q and (closes(rule, c['bid'], q[1], c['days'][-1] - c['days'][k]) if rule else c['days'][k] - c['days'][0] >= after): return k
    return len(c['days']) - 1

def cash(c, k, cost):
    """Credit received and amount paid at exit k, per share, fees included."""
    mid, gap = (c['bid'] + c['ask']) / 2, c['ask'] - c['bid']
    sold = (c['bid'] if cost == 'normal' else max(0, mid - gap)) - FEE
    if k == len(c['days']) - 1: return sold, max(0, c['strike'] - c['final'])
    b, a = c['quotes'][k]
    return sold, (a if cost == 'normal' else (a + b) / 2 + a - b) + FEE

def path(c, k, cost, rate):
    """Daily results above T-bills from entry to exit, per unit of strike, marked at mid."""
    sold, paid = cash(c, k, cost); owed = (c['bid'] + c['ask']) / 2; out = [sold - owed]
    for i in range(1, k + 1):
        q = c['quotes'][i]; now = paid if i == k else sum(q) / 2 if q else owed
        out.append(owed - now + rate(c['days'][i]) * owed); owed = now
    return np.array(out) / c['strike']

def candidates(job):
    """The put each session would sell, with its later quotes, and the highest-bid put of the band."""
    folder, fund = job
    import pyarrow.parquet as pq
    close = {num(k): v for k, v in yahoo(fund, folder).items()}; irx = {num(k): v for k, v in yahoo('^IRX', folder).items()}  # Stops on a split.
    t = pq.read_table(os.path.join(folder, fund + '_underlying.parquet'), columns=['date', 'close']).to_pydict()
    own = {num(str(d)[:10]): c for d, c in zip(t['date'], t['close'])}
    days, _ = load(folder, fund); last = max(days); first = num(FIRST_WEEK)
    sessions = [d for d in sorted(close) if first <= d <= last]; known = sorted(irx); every = sorted(close)
    settle = lambda e: every[bisect.bisect_right(every, e) - 1] if e <= last else e
    rates = {d: irx[known[bisect.bisect_left(known, d) - 1]] / 100 / 252 for d in sessions}
    log, picks, rich, why = {'rows': 0, 'rejected': 0, 'daysHeld': 0, 'daysWithoutQuote': 0}, {}, {}, {}
    for i, d in enumerate(sessions):
        rows, spot = days.get(d), own.get(d)
        if rows is None or spot is None: why[d] = 'noChain'; continue
        if abs(spot / close[d] - 1) > .01: why[d] = 'priceMismatch'; continue
        ok = good(rows); log['rows'] += len(rows); log['rejected'] += int((~ok).sum()); rows = rows[ok]
        ends = {settle(int(e)) - d: e for e in np.unique(rows[rows[:, 1] == 1, 0])}
        fit = [t for t in ends if 30 <= t <= 45]
        if not fit: why[d] = 'noExpiry'; continue
        term = min(fit, key=lambda t: (abs(t - 42), -t)); listed, end = ends[term], d + term
        if end > last or end not in close: why[d] = 'expiresAfterData'; continue
        chain = rows[rows[:, 0] == listed]; puts, calls = (chain[chain[:, 1] == k] for k in (1, 0)); both = np.intersect1d(puts[:, 2], calls[:, 2])
        if not len(both): why[d] = 'parity'; continue
        k = both[np.argmin(np.abs(both - spot))]; p, q = (x[x[:, 2] == k][0] for x in (puts, calls))
        if abs(((q[3] + q[4] - p[3] - p[4]) / 2 + k * math.exp(-rates[d] * 252 * term / 365)) / spot - 1) > .01: why[d] = 'parity'; continue
        size = np.abs(puts[:, 6]); puts = puts[(size >= .10) & (size <= .30)]
        if not len(puts): why[d] = 'noPut'; continue
        def follow(row):
            life = sessions[i:bisect.bisect_left(sessions, end) + 1]; quotes = []
            for x in life:
                r = days.get(x)
                if r is not None: r = r[(r[:, 0] == listed) & (r[:, 1] == 1) & (r[:, 2] == row[2])]
                quotes.append((float(r[0, 3]), float(r[0, 4])) if r is not None and len(r) and r[0, 4] > 0 and r[0, 4] >= r[0, 3] >= 0 else None)
            log['daysHeld'] += len(life) - 2; log['daysWithoutQuote'] += sum(q is None for q in quotes[1:-1])
            return {'days': life, 'quotes': quotes, 'strike': float(row[2]), 'bid': float(row[3]), 'ask': float(row[4]), 'delta': float(row[6]), 'final': close[end]}
        picks[d] = follow(min(puts, key=lambda r: (round(abs(abs(r[6]) - .20), 6), r[2])))
        if d == next(x for x in sessions[max(0, i - 6):] if monday(x) == monday(d)): rich[d] = follow(max(puts, key=lambda r: (r[3], -r[2])))
    return {'sessions': sessions, 'rates': rates, 'picks': picks, 'rich': rich, 'why': why, 'log': log}

def cohort(data, weeks, offset):
    """Entry session per fund and week: the first one on or after Monday + offset within the week."""
    return {f: {w: next((d for d in range(w + offset, w + 5) if d in data[f]['rates']), None) for w in weeks} for f in data}

def totals(trades, weeks):
    """Results and strike-days by entry week."""
    pnl, used, at = np.zeros(len(weeks)), np.zeros(len(weeks)), {w: i for i, w in enumerate(weeks)}
    for w, c, k, cost in trades:
        sold, paid = cash(c, k, cost); pnl[at[w]] += sold - paid; used[at[w]] += c['strike'] * (c['days'][k] - c['days'][0])
    return pnl, used

aer = lambda pnl, used, pick=...: 36500 * pnl[pick].sum(-1) / used[pick].sum(-1)

def paired(data, entries, weeks, inside, source='picks', cost='normal', rng=None, keep=None, funds=FUNDS):
    use = [w for w in weeks if inside(w) and (keep is None or w in keep)]
    live = [(w, data[f][source][d]) for f in funds for w in use for d in [entries[f][w]] if d in data[f][source]]
    out, parts = {}, {r: totals([(w, c, outcome(c, r), cost) for w, c in live], use) for r in (RULES if source == 'picks' else ('Hold',))}
    pick = draws(len(use), rng) if rng is not None else None; base = aer(*parts['Hold'])
    for r, (pnl, used) in parts.items():
        ks = [(c, outcome(c, r)) for _, c in live]
        out[r] = {'aer': r3(aer(pnl, used)), 'trades': len(live), 'daysHeld': r3(np.mean([c['days'][k] - c['days'][0] for c, k in ks])),
                  'closedEarlyPct': r3(100 * np.mean([k < len(c['days']) - 1 for c, k in ks])), 'lossPct': r3(100 * np.mean([np.subtract(*cash(c, k, cost)) < 0 for c, k in ks]))}
        if r == 'Hold': continue
        out[r]['delta'] = r3(aer(pnl, used) - base)
        if pick is not None:
            a, b = aer(pnl, used, pick), aer(*parts['Hold'], pick); se = (a - b).std(ddof=1)
            out[r] |= {'interval9833': [r3(x) for x in np.percentile(a - b, [100 * .05 / 6, 100 - 100 * .05 / 6])], 'se': r3(se), 'detectable80': r3(3.236 * se), 'correlationWithHold': r3(np.corrcoef(a, b)[0, 1])}
    return out

def shifted(data, entries, weeks, inside):
    """Change against Hold when each rule's holding times are moved to other entries of the same fund."""
    rows = {f: [(w, data[f]['picks'][entries[f][w]]) for w in weeks if entries[f][w] in data[f]['picks']] for f in FUNDS}; use = [w for w in weeks if inside(w)]; out = {}
    base = aer(*totals([(w, c, len(c['days']) - 1, 'normal') for f in FUNDS for w, c in rows[f] if inside(w)], use))
    for r in RULES[1:]:
        held = {f: [None if k == len(c['days']) - 1 else c['days'][k] - c['days'][0] for _, c in rows[f] for k in [outcome(c, r)]] for f in FUNDS}
        out[r] = np.array([aer(*totals([(w, c, len(c['days']) - 1 if h is None else outcome(c, after=h), 'normal') for f in FUNDS for i, (w, c) in enumerate(rows[f]) if inside(w)
                                        for h in [held[f][(i - 4 * s) % len(rows[f])]]], use)) - base for s in range(1, 51)])
    return out

def portfolio(data, rule, cost, late=0):
    """Daily results of 18 places that sell a new put on the session after each exit."""
    sessions = data[FUNDS[0]]['sessions']; at = {d: i for i, d in enumerate(sessions)}; n = len(sessions); starts = sorted({monday(d) for d in sessions})
    out = {'daily': np.zeros(n), 'open': np.zeros(n), 'trips': np.zeros(n), 'drag': np.zeros(n), 'held': [], 'strikes': []}
    for f in FUNDS:
        picks, rates = data[f]['picks'], data[f]['rates']
        for place in range(PLACES):
            i = next(j for j, d in enumerate(sessions) if d >= starts[place]) + late
            while i < n:
                c = picks.get(sessions[i])
                if c is None: i += 1; continue
                k = outcome(c, rule); steps = path(c, k, cost, rates.__getitem__); where = [at[d] for d in c['days'][:k + 1]]
                out['daily'][where] += SHARE * steps; out['open'][where[:-1]] += SHARE; out['trips'][i] += 1
                sold, paid = cash(c, k, cost); early = k < len(c['days']) - 1
                out['drag'][i] += SHARE * ((c['bid'] + c['ask']) / 2 - sold + (paid - sum(c['quotes'][k]) / 2 if early else 0)) / c['strike']
                out['held'].append((sessions[i], c['days'][k] - c['days'][0])); out['strikes'].append(c['strike']); i = where[-1] + 1
    return out

def ladder(data, entries, weeks, rule, sessions, cost='normal'):
    """Added after the first run (plan, amendment 1): all weekly entries side by side, scaled each day to full use of capital, so places cannot merge."""
    at = {d: i for i, d in enumerate(sessions)}; pnl, used = np.zeros((len(FUNDS), len(sessions))), np.zeros((len(FUNDS), len(sessions)))
    for j, f in enumerate(FUNDS):
        for w in weeks:
            c = data[f]['picks'].get(entries[f][w])
            if c is None: continue
            k = outcome(c, rule); where = [at[d] for d in c['days'][:k + 1]]; steps = path(c, k, cost, data[f]['rates'].__getitem__); steps[1] += steps[0]
            pnl[j, where[1:]] += steps[1:]; used[j, where[1:]] += 1
    return {'daily': np.divide(pnl, used, out=np.zeros_like(pnl), where=used > 0).mean(0), 'open': (used > 0).mean(0), 'trips': np.zeros(len(sessions)), 'drag': np.zeros(len(sessions)), 'held': [(sessions[0], 0), (sessions[-1], 0)]}

def distinct(data, rule, sessions):
    """Average number of different contracts among a fund's six places, by period."""
    at = {d: i for i, d in enumerate(sessions)}; starts = sorted({monday(d) for d in sessions}); split = num(SPLIT); seen = {'2013-2019': [], '2020-2025': []}
    for f in FUNDS:
        held = [set() for _ in sessions]
        for place in range(PLACES):
            i = next(j for j, d in enumerate(sessions) if d >= starts[place])
            while i < len(sessions):
                c = data[f]['picks'].get(sessions[i])
                if c is None: i += 1; continue
                end = at[c['days'][outcome(c, rule)]]
                for x in range(i, end): held[x].add((c['days'][-1], c['strike'], sessions[i]))
                i = end + 1
        for d, h in zip(sessions, held):
            if h: seen['2013-2019' if monday(d) < split else '2020-2025'].append(len(h))
    return {n: r3(np.mean(v)) for n, v in seen.items()}

def risk(p, sessions, inside):
    mask = np.array([inside(monday(d)) for d in sessions]); x = p['daily'][mask]; years = len(x) / 252; wealth = np.cumsum(x); weeks = {}
    for d, v in zip(np.array(sessions)[mask], x): weeks[monday(d)] = weeks.get(monday(d), 0) + v
    return {'inUsePct': r3(100 * p['open'][mask].mean()), 'aboveTbillsPctPerYear': r3(100 * x.sum() / years), 'sharpe': r3(sharpe(np.array(list(weeks.values())))),
            'worstDropPct': r3(100 * (np.maximum.accumulate(np.maximum(wealth, 0)) - wealth).max()), 'worstFiveSessionsPct': r3(100 * np.convolve(x, np.ones(5), 'valid').min()),
            'daysHeld': r3(np.mean([h for d, h in p['held'] if inside(monday(d))])), 'roundTripsPerPlacePerYear': r3(p['trips'][mask].sum() / 18 / years), 'tradingCostPctPerYear': r3(100 * p['drag'][mask].sum() / years)}

def decide(periods):
    now, before = periods['2020-2025'], periods['2013-2019']; tests = {}
    drop = lambda p, r, key='worstDropPct': (p['portfolio']['normal']['Hold'][key] - p['portfolio']['normal'][r][key]) * (1 if key == 'worstDropPct' else -1)
    for r in RULES[1:]:
        m = now['main'][r]; low, high = m['interval9833']
        gain = {'interval>0': low > 0, 'doubledSpread>0': now['doubledSpread'][r]['delta'] > 0, 'withoutEvents>0': now['withoutEvents'][r]['delta'] > 0,
                'beatsMedianShift': m['delta'] > m['shiftedMedian'], 'dropNoWorseThan2': drop(now, r) >= -2}
        safer = {'lowerEnd>=-0.5': low >= -.5, 'dropCut4Both': min(drop(now, r), drop(before, r)) >= 4, 'fiveSessionsCut2Both': min(drop(p, r, 'worstFiveSessionsPct') for p in (now, before)) >= 2}
        tests[r] = {'byReturn': gain, 'byRisk': safer, 'passes': all(gain.values()) or all(safer.values()), 'below0': high < 0, 'dropCut': r3(drop(now, r))}
    singles = [r for r in ('TP50', 'DTE21') if tests[r]['passes']]
    verdict = 'KEEP TP50_DTE21' if tests['TP50_DTE21']['passes'] else 'CHANGE TO ' + max(singles, key=lambda r: now['main'][r]['delta']) if singles else \
        'CHANGE TO Hold' if all(t['below0'] and t['dropCut'] < 3 for t in tests.values()) else 'NOT ENOUGH EVIDENCE'
    return {'tests': tests, 'verdict': verdict}

def self_test():
    start = num('2024-01-08'); days = [start + i for i in range(43) if (start + i - 1) % 7 < 5]
    make = lambda asks, final=100.: {'days': days, 'quotes': [(a - .1, a) if a else None for a in asks], 'strike': 95., 'bid': 1., 'ask': 1.1, 'final': final}
    flat = make([1.1] * len(days)); assert [outcome(flat, r) for r in RULES] == [len(days) - 1, len(days) - 1, 15, 15] and days[-1] - days[15] == 21
    fast = make([1.1, 1.1, None, .5] + [.4] * (len(days) - 4)); assert [outcome(fast, r) for r in RULES] == [len(days) - 1, 3, 15, 3]
    gap = make([1.1 if i != 15 else None for i in range(len(days))]); assert outcome(gap, 'DTE21') == 16 and outcome(flat, after=3) == 3
    for c, k in ((fast, 3), (make([1.1] * len(days), 90.), len(days) - 1)):
        for cost in COSTS: assert abs(path(c, k, cost, lambda d: 0).sum() * 95 - np.subtract(*cash(c, k, cost))) < 1e-9
    assert np.allclose(cash(fast, 3, 'normal'), (1 - FEE, .5 + FEE)) and np.allclose(cash(fast, 3, 'doubled'), (.95 - FEE, .55 + FEE)) and cash(make([1.1] * len(days), 90.), len(days) - 1, 'normal')[1] == 5
    pnl, used = totals([(0, fast, 3, 'normal')], [0]); assert abs(aer(pnl, used) - 36500 * (.5 - 2 * FEE) / (95 * 3)) < 1e-9
    print('self-test passed')

if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']: self_test(); sys.exit()
    folder = sys.argv[1]; rng = np.random.default_rng(20261222)
    with ProcessPoolExecutor(3) as pool: data = dict(zip(FUNDS, pool.map(candidates, [(folder, f) for f in FUNDS])))
    sessions = data['SPY']['sessions']; assert all(set(data[f]['rates']) >= set(sessions[:-5]) for f in FUNDS)
    short = min((data[f]['sessions'] for f in FUNDS), key=len)
    for f in FUNDS: data[f]['sessions'] = short
    sessions = short; weeks = sorted({monday(d) for d in sessions}); split = num(SPLIT); entries = cohort(data, weeks, 0)
    iso = lambda n: dt.date.fromordinal(n).isoformat()
    coverage = {}
    for f in FUNDS:
        x = data[f]; reasons, years = {}, {}
        for w in weeks:
            d = entries[f][w]; filled = d in x['picks']; year = iso(w)[:4]; a, b = years.get(year, (0, 0)); years[year] = (a + filled, b + 1)
            if not filled: why = x['why'].get(d, 'noSession'); reasons[why] = reasons.get(why, 0) + 1
        coverage[f] = x['log'] | {'rejectedPct': r3(100 * x['log']['rejected'] / x['log']['rows']), 'weeks': len(weeks), 'entries': sum(a for a, _ in years.values()), 'skipped': reasons, 'fillByYear': {y: f'{a}/{b}' for y, (a, b) in years.items()},
                                  'lastEntry': iso(max(x['picks'])), 'sessionsWithoutPick': {k: sum(v == k for v in x['why'].values()) for k in sorted(set(x['why'].values()))}}
    books = {(r, c, s): portfolio(data, r, c, s) for r in RULES for c in COSTS for s in (range(5) if c == 'normal' else (0,))}
    out = {'generated': dt.date.today().isoformat(), 'coverage': coverage, 'periods': {}}
    for name, inside in {'2013-2019': lambda w: w < split, '2020-2025': lambda w: w >= split, 'all': lambda w: True}.items():
        p = {'main': paired(data, entries, weeks, inside, rng=rng)}
        for r, s in shifted(data, entries, weeks, inside).items(): p['main'][r] |= {'shiftedMedian': r3(np.median(s)), 'beatsShiftedPct': r3(100 * (p['main'][r]['delta'] > s).mean())}
        p['doubledSpread'] = paired(data, entries, weeks, inside, cost='doubled', rng=rng); p['highestBidHold'] = paired(data, entries, weeks, inside, source='rich')['Hold']
        use = [w for w in weeks if inside(w)]; hold = totals([(w, c, len(c['days']) - 1, 'normal') for f in FUNDS for w in use for d in [entries[f][w]] if d in data[f]['picks'] for c in [data[f]['picks'][d]]], use)
        sums = {i: (hold[0][i:i + 4]).sum() for i in range(len(use) - 3)}; cut = [f(sums, key=sums.get) for f in (max, min)]
        p['withoutEvents'] = paired(data, entries, weeks, inside, keep={w for i, w in enumerate(use) if not any(c <= i < c + 4 for c in cut)}, rng=rng) | {'cutFrom': [iso(use[c]) for c in cut]}
        p['weekday'] = {d: paired(data, cohort(data, weeks, i), weeks, inside) for i, d in enumerate(('first', 'Tue', 'Wed', 'Thu', 'Fri'))}
        p['fund'] = {f: paired(data, entries, weeks, inside, rng=rng, funds=(f,)) for f in FUNDS}
        p['portfolio'] = {c: {r: risk(books[r, c, 0], sessions, inside) for r in RULES} for c in COSTS}
        p['startMoved'] = {r: [{k: v for k, v in risk(books[r, 'normal', s], sessions, inside).items() if k in ('aboveTbillsPctPerYear', 'sharpe', 'worstDropPct', 'worstFiveSessionsPct')} for s in range(5)] for r in RULES}
        out['periods'][name] = p
    strikes = np.array(books['TP50_DTE21', 'normal', 0]['strikes'])
    out['wholeContracts'] = {str(c): {'tooBigPct': r3(100 * (strikes * 100 > c * SHARE).mean()), 'meanShareUsedPct': r3(100 * np.mean(np.floor(c * SHARE / (100 * strikes)) * 100 * strikes / (c * SHARE)))} for c in (1_000_000, 2_000_000)}
    out['decision'] = decide(out['periods'])
    keys = ('aboveTbillsPctPerYear', 'sharpe', 'worstDropPct', 'worstFiveSessionsPct'); out['afterTheFact'] = {'differentTradesPerSixPlaces': {r: distinct(data, r, sessions) for r in RULES}, 'ladder': {}}
    for name, inside in {'2013-2019': lambda w: w < split, '2020-2025': lambda w: w >= split}.items():
        out['afterTheFact']['ladder'][name] = {day: {r: {k: v for k, v in risk(ladder(data, cohort(data, weeks, i), weeks, r, sessions), sessions, inside).items() if k in keys} for r in RULES} for i, day in enumerate(('first', 'Tue', 'Wed', 'Thu', 'Fri'))}
    if len(sys.argv) > 2:
        with open(sys.argv[2], 'w', newline='\n') as f: f.write(json.dumps(out, indent=1) + '\n')
        with open(os.path.join(folder, 'exit_trades.json'), 'w') as f:  # Raw quotes stay in the ignored folder.
            json.dump([[u, iso(d), iso(c['days'][-1]), c['strike'], c['bid'], c['ask'], c['final'], *[iso(c['days'][outcome(c, r)]) for r in RULES], *[round(float(np.subtract(*cash(c, outcome(c, r), 'normal'))), 6) for r in RULES]]
                       for u in FUNDS for w in weeks for d in [entries[u][w]] if d in data[u]['picks'] for c in [data[u]['picks'][d]]], f)
    print(json.dumps(out['decision'], indent=1))
