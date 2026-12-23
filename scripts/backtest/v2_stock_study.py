"""Can free single-stock quotes show whether Wheel Score v2 ranks puts better? Steps 1 and 2: data check and blind power check.

  python scripts/backtest/v2_stock_study.py fetch <cache folder>            resumable, about 45 minutes
  python scripts/backtest/v2_stock_study.py check <cache folder> [out.json]
  python scripts/backtest/v2_stock_study.py --self-test

Rules and stop marks: docs/obsidian/research/13-v2-single-stock-real-quotes-plan.md, committed before the first run. Needs numpy.
"""
import datetime as dt, json, math, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from fractions import Fraction
import numpy as np

DOW = 'MMM AXP AAPL BA CAT CVX CSCO KO DWDP XOM GS HD IBM INTC JNJ JPM MCD MRK MSFT NKE PFE PG TRV UNH UTX VZ V WBA WMT DIS'.split()
LATER = {'DWDP': 'DD', 'UTX': 'RTX'}; ONE = {v: k for k, v in LATER.items()} | {t: t for t in DOW}
START, FEE, GATE_SE = dt.date(2020, 1, 6), .0065, .20
day = dt.date.fromisoformat

def read(url, tries=7):
    for n in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=100) as r: o = json.load(r)
            if o.get('query_execution_status', 'Success') == 'Success': return o, n
            error = o['query_execution_status'] + ' ' + o['query_execution_message']
        except Exception as e: error = repr(e)
        time.sleep(5 * 2 ** min(n, 4))
    raise RuntimeError(error[:200])

def cached(folder, name, get):
    file = os.path.join(folder, name + '.json')
    if not os.path.exists(file):
        value = get()
        with open(file + '.part', 'w') as f: json.dump(value, f)
        os.replace(file + '.part', file)
    with open(file) as f: return json.load(f)

def dolt(repo, query):
    o, failed = read(f'https://www.dolthub.com/api/v1alpha1/post-no-preference/{repo}/master?' + urllib.parse.urlencode({'q': query}))
    return {'rows': o['rows'], 'failedTries': failed}

def yahoo(folder, symbol):
    """Closes as quoted on the day, and every split or spin-off as (date, ratio, is spin-off)."""
    def get():
        c = read(f'https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?interval=1d&events=split&period1=1546300800&period2={int(time.time())}')[0]['chart']['result'][0]
        iso = lambda t: dt.datetime.fromtimestamp(t, dt.timezone.utc).date().isoformat()
        return {'close': {iso(t): x for t, x in zip(c['timestamp'], c['indicators']['quote'][0]['close']) if x}, 'splits': [[iso(s['date']), s['splitRatio']] for s in c.get('events', {}).get('splits', {}).values()]}
    o = cached(folder, 'yahoo_' + symbol, get); return undo(o['close'], o['splits'])

def undo(close, splits):
    events = []
    for d, ratio in sorted(splits):
        r = Fraction(*map(int, ratio.split(':'))); events.append((d, float(r), max(r.numerator, r.denominator) > 20))
    return {d: x * math.prod(r for e, r, _ in events if d < e) for d, x in close.items()}, events

def weeks_of(sessions):
    out = {}
    for d in sorted(sessions):
        x = day(d); out.setdefault((x - dt.timedelta(x.weekday())).isoformat(), []).append(d)
    return out

def fetch(folder):
    os.makedirs(folder, exist_ok=True); names = ','.join(f"'{t}'" for t in DOW + list(LATER.values()))
    for t in DOW:
        if t != 'WBA': yahoo(folder, LATER.get(t, t)); time.sleep(.3)
    sessions = yahoo(folder, 'KO')[0]; weeks = weeks_of(d for d in sessions if d >= START.isoformat())
    def one(week):
        for d in weeks[week]:
            a, b = ((day(d) + dt.timedelta(k)).isoformat() for k in (21, 35))
            o = cached(folder, 'chain_' + d, lambda: dolt('options', f"select act_symbol,expiration,strike,call_put,bid,ask,vol,delta from option_chain where date='{d}' and act_symbol in ({names}) and expiration between '{a}' and '{b}' and ((call_put='Put' and delta between -0.62 and -0.04) or (call_put='Call' and delta between 0.38 and 0.62))"))
            if o['rows']: return
    def prices(year):
        for half in (0, 1):
            ds = [d for d in sorted(sessions) if d[:4] == str(year) and (d[5:7] > '06') == bool(half)]
            if ds: cached(folder, f'ohlcv_{year}_{half}', lambda: dolt('stocks', "select date,act_symbol,close from ohlcv where act_symbol in ('WBA','UTX','KO','WMT','MMM') and date in (" + ','.join(f"'{d}'" for d in ds) + ')'))
    def early(month): cached(folder, f'early_2019_{month:02}', lambda: dolt('options', f"select distinct date from option_chain where act_symbol='AAPL' and date between '2019-{month:02}-01' and '2019-{month:02}-31'".replace("-02-31'", "-02-28'").replace("-04-31'", "-04-30'").replace("-06-31'", "-06-30'").replace("-09-31'", "-09-30'").replace("-11-31'", "-11-30'")))
    jobs = [(cached, folder, 'earnings', lambda: dolt('earnings', f'select act_symbol,date from earnings_calendar where act_symbol in ({names})'))] + [(prices, y) for y in range(2020, 2027)] + [(one, w) for w in weeks] + [(early, m) for m in range(1, 13)]
    failed = []
    def run(job):
        try: job[0](*job[1:])
        except Exception as e: failed.append([str([x for x in job[1:] if isinstance(x, (str, int)) and x != folder]), str(e)])
    with ThreadPoolExecutor(4) as pool:
        for i, _ in enumerate(pool.map(run, jobs)):
            if i % 40 == 0: print(i, 'of', len(jobs), 'failed', len(failed), flush=True)
    with open(os.path.join(folder, 'failed.json'), 'w') as f: json.dump(failed, f)
    print('done, failed:', failed)

def valid(r):
    b, a, v, x = (None if r[k] is None else float(r[k]) for k in ('bid', 'ask', 'vol', 'delta'))
    return None not in (b, a, v, x) and .10 <= abs(x) <= .30 and b >= .05 and a > b and (a - b) / ((a + b) / 2) <= .25 and .01 < v < 5

def settle(strike, entry, end, close, events):
    """Loss per share at expiry in entry-day shares, or None when a spin-off or a missing close makes it unknown."""
    inside = [(r, spin) for d, r, spin in events if entry < d <= end]
    if any(spin for _, spin in inside) or end not in close: return None
    return max(0, strike - close[end] * math.prod(r for r, _ in inside))

def longest_ok(flags, run=260, share=.85):
    c = np.cumsum([0] + [int(f) for f in flags]); return any(c[i + run] - c[i] >= share * run for i in range(len(flags) - run + 1))

def sharpe(x): return math.sqrt(13) * x.mean(-1) / x.std(-1, ddof=1)

def power(book, weeks, rng, pairs=200, reps=1000):
    """Standard error of the Sharpe difference between two random baskets of the same weeks. Uses no score."""
    x = np.zeros((pairs, 2, len(weeks)))
    for i, w in enumerate(weeks):
        names = sorted(book[w])
        for p in range(pairs):
            for s in range(2):
                chosen = rng.permutation(len(names))[:5]
                x[p, s, i] = sum(book[w][names[j]][rng.integers(len(book[w][names[j]]))] for j in chosen) / 5
    m = np.lib.stride_tricks.sliding_window_view(x, 4, axis=2).mean(-1); n = m.shape[2]; blocks = math.ceil(n / 8)
    pick = ((rng.integers(n, size=(reps, blocks, 1)) + np.arange(8)) % n).reshape(reps, -1)[:, :n]
    se, rho = [], []
    for p in range(pairs):
        a, b = sharpe(m[p, 0][pick]), sharpe(m[p, 1][pick]); se.append((a - b).std(ddof=1)); rho.append(np.corrcoef(m[p])[0, 1])
    return np.array(se), np.array(rho), sharpe(m)

def check(folder, out=None):
    load = lambda n: json.load(open(os.path.join(folder, n + '.json')))
    prices = {t: yahoo(folder, LATER.get(t, t)) for t in DOW if t != 'WBA'}; other = {}
    for y in range(2020, 2027):
        for h in (0, 1):
            if os.path.exists(os.path.join(folder, f'ohlcv_{y}_{h}.json')):
                for r in load(f'ohlcv_{y}_{h}')['rows']:
                    if r['close']: other.setdefault(r['act_symbol'], {})[r['date']] = float(r['close'])
    prices['WBA'] = (other['WBA'], []); gap = {t: [abs(x / prices[t][0][d] - 1) for d, x in other[t].items() if d in prices[t][0]] for t in ('UTX', 'KO', 'WMT', 'MMM')}
    sessions = sorted(d for d in prices['KO'][0] if d >= START.isoformat()); weeks = weeks_of(sessions); last = sessions[-1]
    cash = lambda e: max((d for d in sessions if d <= e), default=None)  # An expiry on a holiday settles on the session before.
    book, seen, log, parity, late, entry = {}, {t: {} for t in DOW}, {t: [0, 0] for t in DOW}, [], 0, {}
    lost = {'spinOffOrNoClose': {}}; tries = missing = 0
    for w, ds in weeks.items():
        if (day(ds[0]) + dt.timedelta(35)).isoformat() > last: continue
        rows = []
        for d in ds:
            if os.path.exists(os.path.join(folder, f'chain_{d}.json')):
                o = load('chain_' + d); tries += o['failedTries']; rows = o['rows']
                if rows: break
        entry[w] = d if rows else None; missing += not rows; book[w] = {}; by = {}
        for r in rows: by.setdefault(ONE[r['act_symbol']], []).append(r)
        for t in DOW:
            mine = by.get(t, []); puts = [r for r in mine if r['call_put'] == 'Put' and r['delta'] and .10 <= abs(float(r['delta'])) <= .30]; good = [r for r in puts if valid(r)]
            log[t][0] += len(puts); log[t][1] += len(puts) - len(good); seen[t][w] = bool(good)
            close, events = prices[t]
            if mine and entry[w] in close:
                pairs = {}
                for r in mine:
                    if r['bid'] and r['ask']: pairs.setdefault((r['expiration'], float(r['strike'])), {})[r['call_put']] = (float(r['bid']) + float(r['ask'])) / 2
                both = [(abs(k - close[entry[w]]), k + v['Call'] - v['Put']) for (e, k), v in pairs.items() if len(v) == 2]
                if both: parity.append((abs(min(both)[1] / close[entry[w]] - 1), t, w))
            if not good: continue
            e = min({r['expiration'] for r in good}, key=lambda e: (abs((day(e) - day(entry[w])).days - 28), -day(e).toordinal())); late += (day(e) - day(w)).days >= 28
            results = [(float(r['bid']) - FEE - loss) / float(r['strike']) for r in good if r['expiration'] == e for loss in [settle(float(r['strike']), entry[w], cash(e), close, events)] if loss is not None]
            if results: book[w][t] = results
            else: lost['spinOffOrNoClose'].setdefault(t, []).append(w)
    ws = list(book); years = sorted({w[:4] for w in ws}); r3 = lambda x: None if x is None else round(float(x), 3)
    earnings = {}
    for r in load('earnings')['rows']: earnings.setdefault(ONE[r['act_symbol']], set()).add(r['date'])
    tickers = {t: {'weeksWithPutPct': {y: r3(100 * np.mean([seen[t][w] for w in ws if w[:4] == y])) for y in years} | {'all': r3(100 * np.mean([seen[t][w] for w in ws]))}, 'passes': longest_ok([seen[t][w] for w in ws]),
                   'rejectedPct': r3(100 * log[t][1] / max(1, log[t][0])), 'events': [[d, r3(r), 'spin-off' if s else 'split'] for d, r, s in prices[t][1] if d >= START.isoformat()],
                   'earningsPerYear': {y: sum(d[:4] == y for d in earnings.get(t, ())) for y in years}} for t in DOW}
    counts = np.array([sum(seen[t][w] for t in DOW) for w in ws]); thin = 100 * (counts < 15).mean(); passing = sum(x['passes'] for x in tickers.values())
    gaps = np.array([p[0] for p in parity])
    step1 = {'weeks': len(ws), 'first': ws[0], 'last': ws[-1], 'weeksWithoutQuotes': [w for w in ws if not entry[w]], 'entryNotMonday': sum(bool(entry[w]) and entry[w] != w for w in ws), 'mondayTradedButNoQuotes': sum(weeks[w][0] == w and entry[w] != w for w in ws),
             'tickersPassing': passing, 'weeksUnder15TickersPct': r3(thin), 'eligibleTickersPerWeek': {'median': r3(np.median(counts)), 'min': int(counts.min())}, 'failedTriesInCache': tries, 'expiresAfterNextEntryPct': r3(100 * late / max(1, sum(len(b) for b in book.values()))),
             'eligiblePutsPerTicker': r3(np.mean([len(v) for b in book.values() for v in b.values()])), 'droppedTrades': {t: v for t, v in lost['spinOffOrNoClose'].items()},
             'parityGapPct': {'checked': len(gaps), 'median': r3(100 * np.median(gaps)), 'p95': r3(100 * np.percentile(gaps, 95)), 'over2Pct': r3(100 * (gaps > .02).mean())}, 'priceSourcesGapPctMax': {t: r3(100 * max(g)) for t, g in gap.items() if g},
             'quoteDates2019': sorted({r['date'] for m in range(1, 13) if os.path.exists(os.path.join(folder, f'early_2019_{m:02}.json')) for r in load(f'early_2019_{m:02}')['rows']}), 'tickers': tickers, 'stop': bool(passing < 24 or thin > 10)}
    result = {'generated': dt.date.today().isoformat(), 'step1': step1, 'step2': None, 'verdict': 'STOPPED AT STEP 1 (INSUFFICIENT FREE DATA)'}
    if not step1['stop']:
        se, rho, sr = power(book, ws, np.random.default_rng(20261223)); s = float(np.median(se)); cdf = lambda x: .5 * math.erfc(-x / math.sqrt(2))
        result['step2'] = {'pairs': len(se), 'se': r3(s), 'seRange': [r3(x) for x in np.percentile(se, [5, 95])], 'pairsAtOrUnderGatePct': r3(100 * (se <= GATE_SE).mean()), 'mde80': r3(3.083 * s), 'correlation': r3(np.median(rho)), 'chanceToPassOneComparison': {str(d): r3(1 - cdf(2.241 - d / s)) for d in (0, .15, .25, .4)}, 'spreadOfDifferenceAcrossPairs': r3((sr[:, 0] - sr[:, 1]).std(ddof=1)), 'stop': s > GATE_SE}
        result['verdict'] = 'STOPPED AT STEP 2 (INSUFFICIENT POWER)' if s > GATE_SE else 'STEP 3 MAY RUN'
    if out:
        with open(out, 'w', newline='\n') as f: f.write(json.dumps(result, indent=1) + '\n')
    print(json.dumps({k: v for k, v in step1.items() if k not in ('tickers', 'quoteDates2019')}, indent=1)); print(json.dumps(result['step2'], indent=1)); print(result['verdict'])

def self_test():
    close, events = undo({'2024-01-05': 10., '2024-02-05': 11., '2024-03-05': 6.}, [['2024-02-01', '3:1'], ['2024-03-01', '1046:1000']])
    assert abs(close['2024-01-05'] - 31.38) < 1e-9 and events[0][1:] == (3., False) and events[1][2]
    assert abs(settle(40, '2024-01-05', '2024-02-05', close, events) - (40 - 3 * close['2024-02-05'])) < 1e-9
    assert settle(40, '2024-02-05', '2024-03-05', close, events) is None and settle(40, '2024-01-05', '2024-02-06', close, events) is None and settle(5, '2024-01-05', '2024-02-05', close, events) == 0
    q = {'bid': '1.00', 'ask': '1.20', 'vol': '0.3', 'delta': '-0.2'}; assert valid(q) and not valid(q | {'ask': '1.00'}) and not valid(q | {'delta': '-0.31'}) and not valid(q | {'ask': '1.40'}) and not valid(q | {'vol': None})
    assert longest_ok([0] * 50 + [1] * 225 + [0] * 35) and not longest_ok([1] * 259) and not longest_ok([1, 1, 1, 0] * 100)
    rng = np.random.default_rng(1); shock = rng.normal(0, .02, 300); book = {i: {t: [.01 + shock[i] + rng.normal(0, 1e-9)] for t in 'abcdef'} for i in range(300)}
    se, rho, _ = power(book, list(book), rng, 3, 200); assert se.max() < 1e-4 and rho.min() > .999
    book = {i: {t: [rng.normal(.002, .02)] for t in range(400)} for i in range(360)}; se, rho, _ = power(book, list(book), rng, 20, 400); assert .35 < np.median(se) < .70 and abs(np.median(rho)) < .2  # Independent baskets: about sqrt(2 / 6.9 years) = 0.54.
    print('self-test passed')

if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']: self_test()
    else: {'fetch': fetch, 'check': check}[sys.argv[1]](*sys.argv[2:])
