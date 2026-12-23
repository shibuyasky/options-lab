"""Does the IV Rank 30-70 entry gate help cash-secured puts on real SPY, QQQ and IWM quotes?

  python scripts/backtest/ivr_gate_study.py <folder with the data-v1 parquet files> [out.json]
  python scripts/backtest/ivr_gate_study.py --self-test

Rules and marks: docs/obsidian/research/11-ivr-gate-real-quotes-plan.md, committed before the first run. Needs numpy and pyarrow.
"""
import bisect, datetime as dt, json, math, os, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from real_quote_calibration import yahoo

FUNDS, INDEX = ('SPY', 'QQQ', 'IWM'), {'SPY': '^VIX', 'QQQ': '^VXN'}
LOAD_FROM, FIRST_WEEK, SPLIT, FEE, SPAN = '2011-12-01', '2013-01-07', '2020-01-01', .0065, 7
REPS, BLOCK, CAPITAL = 5000, 8, 1_000_000
EXITS, COSTS = ('hold', 'early'), ('normal', 'doubled')
num = lambda d: dt.date.fromisoformat(d).toordinal()
monday = lambda n: n - (n - 1) % 7

def load(folder, fund):
    """Rows by day (ordinal) that expire within 60 days: expiry, is put, strike, bid, ask, iv, delta. Doubles and other roots are gone."""
    import pyarrow.compute as pc, pyarrow.parquet as pq, pyarrow as pa
    source, days, removed = pq.ParquetFile(os.path.join(folder, fund + '_options.parquet')), {}, 0
    epoch = dt.date(1970, 1, 1).toordinal()
    for g in range(source.metadata.num_row_groups):
        t = source.read_row_group(g, columns=['contract_id', 'date', 'expiration', 'strike', 'type', 'bid', 'ask', 'implied_volatility', 'delta'])
        t = t.filter(pc.greater_equal(t['date'], pa.scalar(dt.datetime.fromisoformat(LOAD_FROM), pa.timestamp('ns'))))
        if not t.num_rows: continue
        day, end = (t[c].to_numpy().astype('datetime64[D]').astype(int) + epoch for c in ('date', 'expiration'))
        near = (end - day >= 0) & (end - day <= 61); t = t.filter(pa.array(near)); day, end = day[near], end[near]
        own = pc.match_substring_regex(t['contract_id'], '^' + fund + r'\d').to_numpy(zero_copy_only=False)
        puts = pc.equal(pc.utf8_lower(pc.utf8_slice_codeunits(t['type'].cast(pa.string()), 0, 1)), 'p').to_numpy(zero_copy_only=False)
        table = np.column_stack([end, puts] + [t[c].to_numpy().astype(float) for c in ('strike', 'bid', 'ask', 'implied_volatility', 'delta')])
        removed += int((~own).sum()); table, day = table[own], day[own]
        for d in np.unique(day): days.setdefault(int(d), []).append(table[day == d])
    for d, parts in days.items():
        rows = np.concatenate(parts); _, at, n = np.unique(rows[:, :3], axis=0, return_index=True, return_counts=True)
        removed += len(rows) - int((n == 1).sum()); days[d] = rows[at[n == 1]]
    return days, removed

def good(rows):
    bid, ask, iv, delta = rows[:, 3], rows[:, 4], rows[:, 5], np.abs(rows[:, 6])
    with np.errstate(invalid='ignore', divide='ignore'):
        return (bid >= .05) & (ask > bid) & ((ask - bid) / ((ask + bid) / 2) <= .25) & (delta > 0) & (delta < 1) & (iv > .01) & (iv < 5)

def iv30(rows, today, spot, settle):
    """Implied volatility for 30 days from the strikes nearest the stock price, and whether the fallback was used."""
    def at(end):
        sides = []
        for put in (0, 1):
            side = rows[(rows[:, 0] == end) & (rows[:, 1] == put)]
            if len(side): sides.append(side[np.argmin(np.abs(side[:, 2] - spot)), 5])
        return float(np.mean(sides))
    ends = {settle(int(e)) - today: e for e in np.unique(rows[:, 0])}
    before, after = [t for t in ends if 7 <= t <= 30], [t for t in ends if 30 < t <= 60]
    if before and max(before) == 30: return at(ends[30]), False
    if before and after:
        a, b = max(before), min(after); w = (b - 30) / (b - a)
        return math.sqrt((w * a * at(ends[a]) ** 2 + (1 - w) * b * at(ends[b]) ** 2) / 30), False
    near = [t for t in ends if 14 <= t <= 45]
    return (at(ends[min(near, key=lambda t: abs(t - 30))]), True) if near else (None, False)

def rank(values, i):
    past = [v for v in values[max(0, i - 252):i] if v is not None]
    if values[i] is None or len(past) < 200 or max(past) <= min(past): return np.nan
    return min(100., max(0., 100 * (values[i] - min(past)) / (max(past) - min(past))))

def trade(entry, strike, end, spots, sessions, quote, rate, early):
    """Results above T-bills by week since entry, per unit of strike, for each cost level."""
    i, j = bisect.bisect_left(sessions, entry), bisect.bisect_left(sessions, end)
    bid, ask = quote(entry); mid, gap = (bid + ask) / 2, ask - bid
    result = {}
    for cost in COSTS:
        out = np.zeros(SPAN); sold = bid if cost == 'normal' else max(0, mid - gap)
        out[0] = sold - FEE - mid; owed = mid
        for d in sessions[i + 1:j + 1]:
            q, paid = quote(d), None
            if d == end: paid = max(0, strike - spots[d])
            elif early and q and (q[1] <= .5 * bid or end - d <= 7):
                paid = (q[1] if cost == 'normal' else sum(q) / 2 + q[1] - q[0]) + FEE
            now = paid if paid is not None else sum(q) / 2 if q else owed
            out[(monday(d) - monday(entry)) // 7] += owed - now + rate(d) * owed; owed = now
            if paid is not None: break
        result[cost] = out / strike
    return result

def study(job):
    folder, fund, weeks = job
    import pyarrow.parquet as pq
    close, irx = ({num(k): v for k, v in yahoo(n, folder).items()} for n in (fund, '^IRX'))  # yahoo() stops on a split.
    index = {num(k): v for k, v in yahoo(INDEX[fund], folder).items()} if fund in INDEX else {}
    t = pq.read_table(os.path.join(folder, fund + '_underlying.parquet'), columns=['date', 'close']).to_pydict()
    own = {num(str(d)[:10]): c for d, c in zip(t['date'], t['close'])}
    days, removed = load(folder, fund); last = max(days)
    sessions = [d for d in sorted(close) if num(LOAD_FROM) <= d <= last]; known = sorted(irx)
    settle = lambda e: sessions[bisect.bisect_right(sessions, e) - 1] if e <= last else e
    rate = lambda d: irx[known[bisect.bisect_left(known, d) - 1]] / 100 / 252
    log = {'sessions': len(sessions), 'noChainDays': 0, 'rows': 0, 'rowsRejected': 0, 'foreignOrDouble': removed, 'ivFallbackDays': 0, 'ivMissingDays': 0, 'priceMismatchDays': 0,
           'maxOpen': 0, 'daysWithoutMark': 0, 'daysHeld': 0, 'primary': {}, 'examples': []}
    clean, level = {}, []
    for d in sessions:
        rows, spot = days.get(d), own.get(d)
        if rows is None or spot is None: log['noChainDays'] += 1; level.append(None); continue
        if abs(spot / close[d] - 1) > .01: log['priceMismatchDays'] += 1; level.append(None); continue
        ok = good(rows); log['rows'] += len(rows); log['rowsRejected'] += int((~ok).sum()); clean[d] = rows[ok]
        value, fell = iv30(clean[d], d, spot, settle); level.append(value); log['ivFallbackDays'] += fell; log['ivMissingDays'] += value is None
    cboe = [index.get(d) for d in sessions]
    pairs = [(a, b) for a, b in zip(level, cboe) if a and b]
    if pairs: log['ivCorrelationWithIndex'] = round(float(np.corrcoef(np.array(pairs).T)[0, 1]), 4); log['ivMinusIndexPoints'] = round(float(np.mean([100 * a - b for a, b in pairs])), 2)
    shape = (5, len(weeks)); ranks, index_ranks, scale = np.full(shape, np.nan), np.full(shape, np.nan), np.zeros(shape)
    results, trades = np.zeros((5, 2, 2, len(weeks), SPAN)), []
    for c in range(5):
        spans, why = [], {}
        for w, start in enumerate(weeks):
            inside = [d for d in range(start + c, start + 5) if d in close and d <= last]
            def drop(reason):
                why[reason] = why.get(reason, 0) + 1
                if c == 0 and len(log['examples']) < 25: log['examples'].append(reason + ' ' + dt.date.fromordinal(inside[0] if inside else start).isoformat())
            if not inside: drop('noSession'); continue
            d = inside[0]; i = bisect.bisect_left(sessions, d)
            ranks[c, w], index_ranks[c, w] = rank(level, i), rank(cboe, i) if index else np.nan
            if d not in clean: drop('noChain'); continue
            rows, spot = clean[d], own[d]
            ends = {settle(int(e)) - d: e for e in np.unique(rows[rows[:, 1] == 1, 0])}
            fit = [t for t in ends if 14 <= t <= 35]
            if not fit: drop('noExpiry'); continue
            term = min(fit, key=lambda t: (abs(t - 25), -t)); listed = ends[term]; end = d + term
            if end > last or end not in close: drop('expiresAfterData'); continue
            chain = rows[rows[:, 0] == listed]; puts, calls = (chain[chain[:, 1] == k] for k in (1, 0))
            both = np.intersect1d(puts[:, 2], calls[:, 2])
            if not len(both): drop('parity'); continue
            k = both[np.argmin(np.abs(both - spot))]; p, q = (x[x[:, 2] == k][0] for x in (puts, calls))
            if abs(((q[3] + q[4] - p[3] - p[4]) / 2 + k * math.exp(-rate(d) * 252 * term / 365)) / spot - 1) > .01: drop('parity'); continue
            size = np.abs(puts[:, 6]); puts = puts[(size >= .10) & (size <= .30)]
            if not len(puts): drop('noPut'); continue
            chosen = min(puts, key=lambda r: (round(abs(abs(r[6]) - .20), 6), r[2])); strike = float(chosen[2])
            def quote(x):
                r = days.get(x)
                if r is None: return None
                r = r[(r[:, 0] == listed) & (r[:, 1] == 1) & (r[:, 2] == strike)]
                return (float(r[0, 3]), float(r[0, 4])) if len(r) and r[0, 4] > 0 and r[0, 4] >= r[0, 3] >= 0 else None
            for e, name in enumerate(EXITS):
                for m, out in enumerate(trade(d, strike, end, own | {x: close[x] for x in (end,) if x not in own}, sessions, quote, rate, name == 'early').values()): results[c, e, m, w] = out
            scale[c, w] = math.floor(CAPITAL / 15 / (100 * strike)) * 100 * strike / (CAPITAL / 15); spans.append((d, end))
            if c == 0:
                held = [x for x in sessions if d < x < end]; log['daysHeld'] += len(held); log['daysWithoutMark'] += sum(quote(x) is None for x in held)
                trades.append([fund, dt.date.fromordinal(d).isoformat(), dt.date.fromordinal(end).isoformat(), strike, float(chosen[3]), float(chosen[4]), round(float(chosen[6]), 4), own[d], close[end],
                               None if np.isnan(ranks[c, w]) else round(ranks[c, w], 2), round(100 * float(results[0, 0, 0, w].sum()), 5)])
        log['maxOpen'] = max([log['maxOpen']] + [sum(a <= d < b for a, b in spans) for d, _ in spans])
        if c == 0: log['primary'] = {'weeks': len(weeks), 'trades': len(spans), 'withoutRank': int(np.isnan(ranks[0]).sum()), 'dropped': why}
    return {'ranks': ranks, 'index': index_ranks, 'scale': scale, 'results': results, 'log': log, 'trades': trades}

def series(mask, results, share=15):
    """Weekly results of the entries in the mask (funds x entry weeks) as a share of capital."""
    picked = (results * mask[:, :, None]).sum(0) / share; out = np.zeros(picked.shape[0] + SPAN)
    for k in range(SPAN): out[k:k + picked.shape[0]] += picked[:, k]
    return out

def sharpe(x):
    sd = x.std(axis=-1, ddof=1)
    return np.where(sd > 0, x.mean(axis=-1) / np.where(sd > 0, sd, 1), 0) * math.sqrt(52)

def draws(n, rng):
    starts = rng.integers(0, n, (REPS, math.ceil(n / BLOCK)))
    return ((starts[:, :, None] + np.arange(BLOCK)) % n).reshape(REPS, -1)[:, :n]

GATES = {'ivr30': lambda r: r >= 30, 'ivr30to70': lambda r: (r >= 30) & (r <= 70)}
r3 = lambda x: round(float(x), 3)

def compare(results, ranks, inside, share=15, rng=None, shifted=False, keep=None):
    """Sharpe ratios and differences for one setting on the calendar weeks in `inside`."""
    keep = np.ones(ranks.shape, bool) if keep is None else keep
    with np.errstate(invalid='ignore'): masks = {'none': np.ones(ranks.shape, bool)} | {g: f(ranks) for g, f in GATES.items()}
    base = series(masks['none'] & keep, results, share)[inside]; traded = np.abs(results).sum(-1) > 0
    out = {'none': {'sharpe': r3(sharpe(base)), 'meanPctPerYear': r3(5200 * base.mean())}}
    pick = draws(len(base), rng) if rng is not None else None
    for g in GATES:
        x = series(masks[g] & keep, results, share)[inside]; delta = sharpe(x) - sharpe(base)
        out[g] = {'sharpe': r3(sharpe(x)), 'delta': r3(delta), 'meanPctPerYear': r3(5200 * x.mean())}
        if pick is not None:
            d = sharpe(x[pick]) - sharpe(base[pick]); se = d.std(ddof=1)
            out[g] |= {'interval975': [r3(v) for v in np.percentile(d, [1.25, 98.75])], 'se': r3(se), 'detectable80': r3(3.083 * se)}
        if shifted:
            s = np.array([sharpe(series(np.roll(masks[g], 4 * k, axis=1), results, share)[inside]) - sharpe(base) for k in range(1, 51)])
            out[g] |= {'shiftedMedian': r3(np.median(s)), 'beatsShiftedPct': r3(100 * (delta > s).mean())}
        begun = inside[:results.shape[1]]
        out[g]['tradesTakenPct'] = r3(100 * (masks[g] & traded)[:, begun].sum() / max(1, traded[:, begun].sum()))
    for k, x in (('none', base), *((g, series(masks[g] & keep, results, share)[inside]) for g in GATES)):
        wealth = np.cumsum(x); out[k]['worstDropPct'] = r3(100 * (np.maximum.accumulate(np.maximum(wealth, 0)) - wealth).max()); out[k]['worstWeekPct'] = r3(100 * x.min())
    return out

def without_events(results, inside):
    """Leaves out the best and the worst four consecutive entry weeks of the ungated basket."""
    n = results.shape[1]; total = results.sum((0, 2)); begun = np.flatnonzero(inside[:n])
    sums = {s: total[s:s + 4].sum() for s in begun if s + 4 <= begun[-1] + 1}; keep = np.ones((results.shape[0], n), bool); cut = []
    for choose in (max, min):
        s = choose(sums, key=sums.get); keep[:, s:s + 4] = False; cut.append(int(s))
    return keep, cut

def passes(main, doubled, trimmed, g):
    m = main[g]
    return {'delta>=0.15': m['delta'] >= .15, 'lowerEnd>-0.15': m['interval975'][0] > -.15, 'sharpe>0': m['sharpe'] > 0, 'beatsMedianShift': m['delta'] > m['shiftedMedian'],
            'doubledSpread>0': doubled[g]['delta'] > 0, 'withoutEvents>0': trimmed[g]['delta'] > 0}

def self_test():
    values = [float(v) for v in range(1, 253)] + [127.]
    assert abs(rank(values, 252) - 100 * 126 / 251) < 1e-9 and np.isnan(rank(values[:150], 149))
    rows = np.array([[e, p, 100, 1, 1.1, v, .5] for e, v in ((20, .2), (40, .3)) for p in (0, 1)], float)
    assert abs(iv30(rows, 0, 101, lambda e: e)[0] - math.sqrt((.5 * 20 * .04 + .5 * 40 * .09) / 30)) < 1e-12
    start = num('2024-01-08'); sessions = [start + i for i in range(26) if (start + i - 1) % 7 < 5]; end = sessions[-1]
    spots = dict.fromkeys(sessions, 100.) | {end: 90.}
    held = trade(start, 95., end, spots, sessions, lambda d: (1., 1.2), lambda d: 0., False)
    assert abs(held['normal'].sum() * 95 - (1 - FEE - 5)) < 1e-9 and abs(held['doubled'].sum() * 95 - (.9 - FEE - 5)) < 1e-9
    quick = trade(start, 95., end, spots, sessions, lambda d: (1., 1.2) if d == start else (.3, .4), lambda d: 0., True)
    assert abs(quick['normal'].sum() * 95 - (1 - .4 - 2 * FEE)) < 1e-9 and abs(quick['doubled'].sum() * 95 - (.9 - .45 - 2 * FEE)) < 1e-9
    unit = np.zeros((1, 3, SPAN)); unit[0, :, 1] = [1, 2, 4]
    assert series(np.array([[1, 0, 1]], bool), unit, 1)[:4].tolist() == [0, 1, 0, 4]
    print('self-test passed')

if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']: self_test(); sys.exit()
    folder = sys.argv[1]; weeks = list(range(num(FIRST_WEEK), num('2026-01-01'), 7)); rng = np.random.default_rng(20261222)
    with ProcessPoolExecutor(3) as pool: data = dict(zip(FUNDS, pool.map(study, [(folder, f, weeks) for f in FUNDS])))
    stack = lambda key, funds=FUNDS: np.stack([data[f][key] for f in funds]); R, V = stack('results'), stack('ranks')
    calendar = np.array([weeks[0] + 7 * i for i in range(len(weeks) + SPAN)]); real = calendar < num('2026-01-01')
    periods = {'2013-2019': real & (calendar < num(SPLIT)), '2020-2025': real & (calendar >= num(SPLIT)), 'all': real}
    out = {'generated': dt.date.today().isoformat(), 'coverage': {f: data[f]['log'] for f in FUNDS}, 'periods': {}}
    for name, inside in periods.items():
        base = R[:, 0, 0, 0]; keep, cut = without_events(base, inside); p = {'weeks': int(inside.sum())}
        p['main'] = compare(base, V[:, 0], inside, rng=rng, shifted=True); p['doubledSpread'] = compare(R[:, 0, 0, 1], V[:, 0], inside, rng=rng, shifted=True)
        p['withoutEvents'] = compare(base, V[:, 0], inside, keep=keep) | {'cutFrom': [dt.date.fromordinal(weeks[s]).isoformat() for s in cut]}
        p['earlyExit'] = compare(R[:, 0, 1, 0], V[:, 0], inside, rng=rng); p['earlyExitDoubled'] = compare(R[:, 0, 1, 1], V[:, 0], inside)
        p['weekday'] = {d: compare(R[:, c, 0, 0], V[:, c], inside) for c, d in enumerate(('first', 'Tue', 'Wed', 'Thu', 'Fri'))}
        p['fund'] = {f: compare(R[i:i + 1, 0, 0, 0], V[i:i + 1, 0], inside, share=5, rng=rng) for i, f in enumerate(FUNDS)}
        p['spyQqq'] = {'chainRank': compare(R[:2, 0, 0, 0], V[:2, 0], inside, share=10), 'indexRank': compare(R[:2, 0, 0, 0], stack('index', FUNDS[:2])[:, 0], inside, share=10)}
        whole = stack('scale')[:, 0]; p['wholeContracts'] = compare(base * whole[:, :, None], V[:, 0], inside) | {'meanShareOfTarget': r3(whole[whole > 0].mean()), 'tradesTooBig': int(((whole == 0) & (np.abs(base).sum(-1) > 0)).sum())}
        out['periods'][name] = p
    check, choose = out['periods']['2020-2025'], out['periods']['2013-2019']
    tests = {g: passes(check['main'], check['doubledSpread'], check['withoutEvents'], g) for g in GATES}
    lead = {n: r3(p['main']['ivr30to70']['delta'] - p['main']['ivr30']['delta']) for n, p in (('2013-2019', choose), ('2020-2025', check))}
    keep70 = all(tests['ivr30to70'].values()) and all(v >= .05 for v in lead.values())
    low, high = check['main']['ivr30to70' if keep70 else 'ivr30']['interval975']
    out['decision'] = {'tests': tests, 'leadOf30to70Over30': lead, 'verdict': ('KEEP 30-70' if keep70 else 'SIMPLIFY to >= 30' if all(tests['ivr30'].values()) else 'REMOVE') +
                       (' (PROVISIONAL)' if (keep70 or all(tests['ivr30'].values())) and low <= 0 <= high else '')}
    if len(sys.argv) > 2:
        with open(sys.argv[2], 'w', newline='\n') as f: f.write(json.dumps(out, indent=1) + '\n')
        with open(os.path.join(folder, 'ivr_trades.json'), 'w') as f: json.dump([t for x in FUNDS for t in data[x]['trades']], f)  # Raw quotes stay in the ignored folder.
    print(json.dumps(out['decision'], indent=1))
