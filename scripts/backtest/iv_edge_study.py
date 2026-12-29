"""Do cash-secured puts pay more when implied volatility is high against the stock's own recent movement?

  python scripts/backtest/iv_edge_study.py <dolthub cache folder> [out.json]
  python scripts/backtest/iv_edge_study.py --self-test

Uses the quotes and closes that v2_stock_study.py fetched: 30 large stocks, weekly, 2020 to 2026. Needs numpy.

Rules, fixed before the first run:
- Trade: as in v2_stock_study.py. Puts of 0.10 to 0.30 delta with a usable quote, in the expiry nearest 28 days, sold at the bid less
  $0.65 and held to expiry. A stock's result in a week is the mean over its puts, in % of strike.
- Signal: median IV of those puts divided by the stock's 20-session realized volatility up to the session BEFORE entry.
- Two results: the plain one, and one without the stock's move (short |delta| shares at the entry close, never adjusted). The second
  shows whether the option itself was overpriced; the first also contains the gain or loss from owning stock risk.
- Primary: each week, the third of stocks with the highest signal minus the third with the lowest, without the stock's move.
  EDGE needs all of: 95% interval above zero (whole weeks resampled in blocks of eight), above zero in 2020-2022 and in 2023-2026,
  and above zero at doubled spreads. Anything else is NOT SHOWN.
- Described only, never a verdict: all puts together, earnings before expiry, the two halves of the delta band, the plain result.
"""
import datetime as dt, json, math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from v2_stock_study import DOW, FEE, LATER, ONE, START, day, valid, weeks_of, yahoo

HV, REPS, BLOCK = 20, 5000, 8

def realized(days, close, events, entry):
    """Annualized volatility of the last 20 daily moves that ended before the entry day."""
    past = [d for d in days if d < entry][-HV - 1:]
    if len(past) <= HV or (day(entry) - day(past[0])).days > 45: return None
    split = {d: r for d, r, _ in events}
    moves = [math.log(close[b] * split.get(b, 1) / close[a]) for a, b in zip(past, past[1:])]
    return float(np.std(moves, ddof=1)) * math.sqrt(252)

def trade(r, spot, end, double=False):
    """(plain, without the stock's move) in % of strike. `end` is the closing price in entry-day shares."""
    k, bid, ask, d = float(r['strike']), float(r['bid']), float(r['ask']), abs(float(r['delta']))
    credit = max(0, (bid + ask) / 2 - (ask - bid)) if double else bid
    plain = credit - FEE - max(0, k - end)
    return 100 * plain / k, 100 * (plain - d * (end - spot)) / k

def interval(x, rng):
    x = np.asarray(x, float); n = len(x); blocks = math.ceil(n / BLOCK)
    pick = ((rng.integers(n, size=(REPS, blocks, 1)) + np.arange(BLOCK)) % n).reshape(REPS, -1)[:, :n]
    means = np.nanmean(x[pick], axis=1)
    return {'mean': round(float(np.nanmean(x)), 3), 'low': round(float(np.percentile(means, 2.5)), 3), 'high': round(float(np.percentile(means, 97.5)), 3), 'weeks': int(np.isfinite(x).sum())}

def thirds(rows, key):
    """Highest third minus lowest third of the week's stocks by signal."""
    rows = sorted(rows, key=lambda r: r['signal']); n = len(rows) // 3
    return float('nan') if n < 3 else np.mean([r[key] for r in rows[-n:]]) - np.mean([r[key] for r in rows[:n]])

def build(folder):
    load = lambda n: json.load(open(os.path.join(folder, n + '.json')))
    prices = {t: yahoo(folder, LATER.get(t, t)) for t in DOW if t != 'WBA'}; wba = {}
    for y in range(2020, 2027):
        for h in (0, 1):
            for r in load(f'ohlcv_{y}_{h}')['rows']:
                if r['act_symbol'] == 'WBA' and r['close']: wba[r['date']] = float(r['close'])
    prices['WBA'] = (wba, [])
    sessions = sorted(d for d in prices['KO'][0] if d >= START.isoformat()); order = {t: sorted(prices[t][0]) for t in DOW}
    earnings = {}
    for r in load('earnings')['rows']: earnings.setdefault(ONE[r['act_symbol']], []).append(r['date'])
    book = {}
    for w, ds in weeks_of(sessions).items():
        if (day(ds[0]) + dt.timedelta(35)).isoformat() > sessions[-1]: continue
        rows, entry = [], None
        for d in ds:
            if os.path.exists(os.path.join(folder, f'chain_{d}.json')):
                rows, entry = load('chain_' + d)['rows'], d
                if rows: break
        by, book[w] = {}, []
        for r in rows:
            if r['call_put'] == 'Put' and valid(r): by.setdefault(ONE[r['act_symbol']], []).append(r)
        for t, puts in by.items():
            close, events = prices[t]
            e = min({r['expiration'] for r in puts}, key=lambda e: (abs((day(e) - day(entry)).days - 28), -day(e).toordinal())); puts = [r for r in puts if r['expiration'] == e]
            end = max(d for d in sessions if d <= e); inside = [(r, spin) for d, r, spin in events if entry < d <= end]; hv = realized(order[t], close, events, entry)
            if any(s for _, s in inside) or entry not in close or end not in close or not hv: continue
            last = close[end] * math.prod(r for r, _ in inside); one = [trade(r, close[entry], last) for r in puts]; two = [trade(r, close[entry], last, True) for r in puts]
            book[w].append({'t': t, 'signal': float(np.median([float(r['vol']) for r in puts])) / hv, 'plain': np.mean([x[0] for x in one]), 'neutral': np.mean([x[1] for x in one]), 'neutral2': np.mean([x[1] for x in two]), 'plain2': np.mean([x[0] for x in two]),
                            'win': np.mean([last >= float(r['strike']) for r in puts]), 'earnings': any(entry <= d <= e for d in earnings.get(t, ())),
                            'far': [x[1] for r, x in zip(puts, one) if abs(float(r['delta'])) < .2], 'near': [x[1] for r, x in zip(puts, one) if abs(float(r['delta'])) >= .2]})
    return book

def study(folder, out=None):
    book = build(folder); ws = [w for w in book if book[w]]; rng = np.random.default_rng(20261229)
    weekly = lambda f, keep=lambda w: True: [f(book[w]) for w in ws if keep(w)]
    mean = lambda key, ok=lambda r: True: lambda rows: np.mean(x) if (x := [r[key] for r in rows if ok(r)]) else float('nan')
    flat = lambda key: lambda rows: np.mean(x) if (x := [v for r in rows for v in r[key]]) else float('nan')
    early, late = (lambda w: w < '2023'), (lambda w: w >= '2023')
    main = {'all': interval(weekly(lambda r: thirds(r, 'neutral')), rng), '2020-2022': interval(weekly(lambda r: thirds(r, 'neutral'), early), rng), '2023-2026': interval(weekly(lambda r: thirds(r, 'neutral'), late), rng), 'doubledSpread': interval(weekly(lambda r: thirds(r, 'neutral2')), rng)}
    edge = main['all']['low'] > 0 and all(main[k]['mean'] > 0 for k in ('2020-2022', '2023-2026', 'doubledSpread'))
    rank = lambda hi: lambda rows: (lambda s: np.mean([r['neutral'] for r in (s[-(len(s) // 3):] if hi else s[:len(s) // 3])]) if len(s) >= 9 else float('nan'))(sorted(rows, key=lambda r: r['signal']))
    se = (main['all']['high'] - main['all']['low']) / 3.92
    signals = [r['signal'] for w in ws for r in book[w]]
    result = {'generated': dt.date.today().isoformat(), 'weeks': len(ws), 'first': ws[0], 'last': ws[-1], 'stockWeeks': len(signals), 'winRatePct': round(100 * float(np.mean([r['win'] for w in ws for r in book[w]])), 1), 'signalQuartiles': [round(float(x), 2) for x in np.percentile(signals, [25, 50, 75])],
              'primary': main, 'smallestDetectable80': round(2.8 * se, 3), 'verdict': 'EDGE' if edge else 'NOT SHOWN',
              'described': {'allPutsPlain': interval(weekly(mean('plain')), rng), 'allPutsNeutral': interval(weekly(mean('neutral')), rng), 'allPutsNeutralDoubledSpread': interval(weekly(mean('neutral2')), rng), 'allPutsNeutral2020-2022': interval(weekly(mean('neutral'), early), rng), 'allPutsNeutral2023-2026': interval(weekly(mean('neutral'), late), rng),
                            'topThirdNeutral': interval(weekly(rank(True)), rng), 'bottomThirdNeutral': interval(weekly(rank(False)), rng), 'thirdsPlain': interval(weekly(lambda r: thirds(r, 'plain')), rng),
                            'earningsNeutral': interval(weekly(mean('neutral', lambda r: r['earnings'])), rng), 'noEarningsNeutral': interval(weekly(mean('neutral', lambda r: not r['earnings'])), rng), 'delta10to20Neutral': interval(weekly(flat('far')), rng), 'delta20to30Neutral': interval(weekly(flat('near')), rng)}}
    if out:
        with open(out, 'w', newline='\n') as f: f.write(json.dumps(result, indent=1) + '\n')
    print(json.dumps(result, indent=1))

def self_test():
    q = {'strike': '100', 'bid': '1.00', 'ask': '1.20', 'delta': '-0.25'}
    assert np.allclose(trade(q, 105, 105), (1 - FEE, 1 - FEE)) and np.allclose(trade(q, 105, 95), (1 - FEE - 5, 1 - FEE - 5 + 2.5)) and np.allclose(trade(q, 105, 109)[1], -FEE)
    assert np.allclose(trade(q, 105, 105, True)[0], .9 - FEE)
    days = [(dt.date(2024, 1, 1) + dt.timedelta(i)).isoformat() for i in range(30)]; close = {d: 100 * 1.01 ** (i % 2) for i, d in enumerate(days)}
    base = realized(days, close, [], days[25]); halved = {d: x / (2 if i >= 15 else 1) for i, (d, x) in enumerate(close.items())}
    assert abs(base - math.log(1.01) * math.sqrt(20 / 19 * 252)) < 1e-9 and abs(realized(days, halved, [(days[15], 2., False)], days[25]) - base) < 1e-9
    assert realized(days, close | {days[25]: 500.}, [], days[25]) == base and realized(days, close, [], days[20]) is None  # The entry day is never used.
    assert thirds([{'signal': i, 'x': i} for i in range(9)], 'x') == 6 and math.isnan(thirds([{'signal': 1, 'x': 1}] * 8, 'x'))
    rng = np.random.default_rng(1); hits = [r['low'] < 1 < r['high'] for _ in range(100) for r in [interval(rng.normal(1, 1, 200), rng)]]; assert 88 <= sum(hits) <= 99  # A 95% interval.
    print('self-test passed')

if __name__ == '__main__': self_test() if sys.argv[1:] == ['--self-test'] else study(*sys.argv[1:])
