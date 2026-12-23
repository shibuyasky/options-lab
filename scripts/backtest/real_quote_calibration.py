"""How far are our modelled put premiums from real quotes? Stage 1 of docs/obsidian/research/10-real-quote-calibration-plan.md.

  python scripts/backtest/real_quote_calibration.py <folder with the data-v1 parquet files> [out.json]
  python scripts/backtest/real_quote_calibration.py --self-test

Needs numpy and pyarrow. Prices come from Yahoo and are kept in the same folder. Rules were fixed before the first run.
"""
import bisect, datetime as dt, json, math, os, sys, urllib.parse, urllib.request
import numpy as np

FUNDS = {'SPY': '^VIX', 'QQQ': '^VXN', 'IWM': None}  # Yahoo no longer serves ^RVX.
START, CHECK_FROM, SPREAD, SKEW, REPS, BLOCK = '2012-01-01', '2020-01-01', .05, .35, 5000, 8
MODELS = ('A', 'A2', 'B', 'Q')
cdf = lambda x: .5 * math.erfc(-x / math.sqrt(2))
day = dt.date.fromisoformat

def put(spot, strike, iv, years, rate):
    """Price and |delta| of a European put without dividends, as in score_v2_study.mjs."""
    root = iv * math.sqrt(years)
    d1 = (math.log(spot / strike) + (rate + iv * iv / 2) * years) / root
    return strike * math.exp(-rate * years) * cdf(root - d1) - spot * cdf(-d1), cdf(-d1)

def skewed(spot, strike, base, years, rate):
    """The volatility base * (1 + SKEW * (.5 - delta)) whose own delta belongs to this strike."""
    low, high = 0., 1.
    for _ in range(50):
        mid = (low + high) / 2
        if put(spot, strike, base * (1 + SKEW * (.5 - mid)), years, rate)[1] > mid: low = mid
        else: high = mid
    return base * (1 + SKEW * (.5 - (low + high) / 2))

def yahoo(name, folder):
    file = os.path.join(folder, 'yahoo_' + name.replace('^', '_') + '.json')
    if not os.path.exists(file):
        url = ('https://query1.finance.yahoo.com/v8/finance/chart/' + urllib.parse.quote(name) +
               '?interval=1d&events=split&period1=1262304000&period2=1767571200')
        request = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
        chart = json.load(urllib.request.urlopen(request, timeout=20))['chart']['result'][0]
        offset = chart['meta']['gmtoffset']
        rows = [[dt.datetime.fromtimestamp(t + offset, dt.timezone.utc).date().isoformat(), c]
                for t, c in zip(chart['timestamp'], chart['indicators']['quote'][0]['close']) if c]
        splits = [s for s in (chart.get('events') or {}).get('splits', {}).values()]
        assert not splits, name + ' split in the period: closes would need converting'
        with open(file, 'w') as out: json.dump(rows, out)
    with open(file) as source: return dict(json.load(source))

def chains(folder, fund, entries):
    """Rows of the entry days that expire in 7 to 45 days, by entry date."""
    import pyarrow as pa, pyarrow.compute as pc, pyarrow.parquet as pq
    source = pq.ParquetFile(os.path.join(folder, fund + '_options.parquet'))
    wanted = pa.array([dt.datetime.fromisoformat(d) for d in entries], pa.timestamp('ns'))
    result = {}
    for group in range(source.metadata.num_row_groups):
        t = source.read_row_group(group, columns=['contract_id', 'date', 'expiration', 'strike', 'type', 'bid', 'ask', 'implied_volatility', 'delta'])
        t = t.filter(pc.is_in(t['date'], value_set=wanted))
        if not t.num_rows: continue
        dates, ends = (t[c].to_numpy().astype('datetime64[D]') for c in ('date', 'expiration'))
        keep = np.flatnonzero(((ends - dates).astype(int) >= 7) & ((ends - dates).astype(int) <= 45))
        part = t.take(pa.array(keep)).to_pydict()
        for i, k in enumerate(keep):
            result.setdefault(str(dates[k]), []).append((str(ends[k]), part['type'][i].lower()[0], part['strike'][i], part['bid'][i], part['ask'][i],
                                                         part['implied_volatility'][i], part['delta'][i], part['contract_id'][i]))
    return result

def rows_of(folder, fund, fit, counts):
    import pyarrow.parquet as pq
    close, index, rates, vix = (yahoo(n, folder) if n else {} for n in (fund, FUNDS[fund], '^IRX', '^VIX'))
    own = pq.read_table(os.path.join(folder, fund + '_underlying.parquet'), columns=['date', 'close']).to_pydict()
    own = {str(d)[:10]: c for d, c in zip(own['date'], own['close'])}
    days = sorted(close); logs = [0.] + [math.log(close[b] / close[a]) for a, b in zip(days, days[1:])]
    week = lambda d: (day(d) - dt.timedelta(days=day(d).weekday())).isoformat()
    entries = [d for prev, d in zip(days, days[1:]) if d >= START and prev < week(d)]
    entries = [d for d in entries if d <= max(own)]
    table = chains(folder, fund, entries); out = []
    miss = counts.setdefault(fund, {'weeks': len(entries), 'noChain': 0, 'priceMismatch': 0, 'noExpiry': 0, 'parityMismatch': 0, 'notExpiredYet': 0, 'noEligiblePut': 0,
                                    'usedWeeks': 0, 'missingIvOrDelta': 0, 'duplicateOrForeign': 0, 'wideSpread': 0, 'crossed': 0, 'contracts': 0, 'examples': []})
    def drop(reason, date):
        miss[reason] += 1
        if len(miss['examples']) < 25: miss['examples'].append(reason + ' ' + date)
    session = lambda d: days[bisect.bisect_right(days, d) - 1]
    for date in entries:
        spot, i = close[date], days.index(date)
        if date not in table: drop('noChain', date); continue
        if date not in own or abs(own[date] / spot - 1) > .01: drop('priceMismatch', date); continue
        by_end = {}
        for r in table[date]: by_end.setdefault(session(r[0]) if r[0] <= days[-1] else r[0], []).append(r)
        dte_of = lambda end: (day(end) - day(date)).days
        ends = [e for e in by_end if 14 <= dte_of(e) <= 35]
        if not ends: drop('noExpiry', date); continue
        end = min(ends, key=lambda e: (abs(dte_of(e) - 25), dte_of(e)))
        if end not in close: drop('notExpiredYet', date); continue
        dte = dte_of(end); years = dte / 365; rate = rates.get(session(date), rates.get(days[i - 1], 0)) / 100
        listed = {}
        for r in by_end[end]: listed.setdefault((r[1], r[2]), []).append(r)
        clean = {k: v[0] for k, v in listed.items() if len(v) == 1 and v[0][7].startswith(fund) and v[0][7][len(fund)].isdigit()}
        miss['duplicateOrForeign'] += len(by_end[end]) - len(clean)
        both = [k for (kind, k) in clean if kind == 'c' and ('p', k) in clean and clean['c', k][3] > 0 and clean['p', k][3] > 0]
        if not both: drop('parityMismatch', date); continue
        k = min(both, key=lambda x: abs(x - spot)); mid = lambda r: (r[3] + r[4]) / 2
        if abs((mid(clean['c', k]) - mid(clean['p', k]) + k * math.exp(-rate * years)) / spot - 1) > .01: drop('parityMismatch', date); continue
        hv, slow = (np.std(logs[i - n + 1:i + 1], ddof=1) * math.sqrt(252) for n in (20, 252))
        fitted = math.exp(fit[0] + fit[1] * math.log(hv) + fit[2] * math.log(slow)); found = 0
        for (kind, strike), (_, _, _, bid, ask, iv, delta, _) in clean.items():
            if kind != 'p' or strike >= spot or not bid or bid < .05: continue
            if iv is None or delta is None or not iv > 0 or not math.isfinite(delta) or delta == 0: miss['missingIvOrDelta'] += 1; continue
            if not .10 <= abs(delta) <= .30: continue
            if ask < bid: miss['crossed'] += 1; continue
            middle = (bid + ask) / 2
            if (ask - bid) / middle > .25: miss['wideSpread'] += 1; continue
            loss = max(0, strike - close[end]); level = index.get(date)
            vols = {'A': hv, 'A2': skewed(spot, strike, fitted, years, rate), 'B': level and skewed(spot, strike, level / 100, years, rate), 'Q': iv}
            row = {'fund': fund, 'week': week(date), 'vix': vix.get(date), 'spread': (ask - bid) / middle, 'real': 100 * (bid - loss) / strike,
                   'doubled': 100 * (max(0, middle - (ask - bid)) - loss) / strike}
            for name, vol in vols.items():
                price = put(spot, strike, vol, years, rate)[0] if vol else None
                row[name] = None if price is None else (price * (1 - SPREAD / 2) - bid) / bid
                row[name + '_bias'] = None if price is None else 100 * (price * (1 - SPREAD / 2) - bid) / strike
                if name == 'Q': row['Q_mid'] = price / middle - 1
            out.append(row); found += 1
        if found: miss['usedWeeks'] += 1; miss['contracts'] += found
        else: drop('noEligiblePut', date)
    return out

def interval(rows, key, rng):
    """95% interval of the mean over contracts, resampling blocks of whole weeks."""
    weeks = sorted({r['week'] for r in rows}); at = {w: i for i, w in enumerate(weeks)}; n = len(weeks)
    total, count = np.zeros(n), np.zeros(n)
    for r in rows: total[at[r['week']]] += r[key]; count[at[r['week']]] += 1
    starts = rng.integers(0, n, (REPS, math.ceil(n / BLOCK)))
    pick = ((starts[:, :, None] + np.arange(BLOCK)) % n).reshape(REPS, -1)[:, :n]
    return [round(float(x), 4) for x in np.percentile(total[pick].sum(1) / count[pick].sum(1), [2.5, 97.5])]

def summary(rows, rng):
    result = {'contracts': len(rows), 'weeks': len({r['week'] for r in rows})}
    if result['weeks'] < 30: return result | {'note': 'too few weeks'}
    spread = np.array([r['spread'] for r in rows])
    result |= {'medianSpreadPct': round(100 * float(np.median(spread)), 2), 'medianSpreadErrPct': round(100 * float(np.median(spread)) - 100 * SPREAD, 2),
               'meanRealRocPct': round(float(np.mean([r['real'] for r in rows])), 4), 'meanDoubledSpreadRocPct': round(float(np.mean([r['doubled'] for r in rows])), 4)}
    for m in MODELS:
        have = [r for r in rows if r[m] is not None]
        if not have: continue
        error = np.array([r[m] for r in have]); low, middle, high = np.percentile(error, [25, 50, 75])
        result[m] = {'medianErrPct': round(100 * float(middle), 1), 'quartilesPct': [round(100 * float(low), 1), round(100 * float(high), 1)],
                     'medapePct': round(100 * float(np.median(np.abs(error))), 1), 'meanBiasPctOfStrike': round(float(np.mean([r[m + '_bias'] for r in have])), 4),
                     'bias95': interval(have, m + '_bias', rng)}
    result['Q']['medianErrOfMidPct'] = round(100 * float(np.median([r['Q_mid'] for r in rows])), 2)
    return result

def self_test():
    price, delta = put(100, 95, .2, 30 / 365, .04)
    call = 100 * cdf((math.log(100 / 95) + .06 * 30 / 365) / (.2 * math.sqrt(30 / 365))) - 95 * math.exp(-.04 * 30 / 365) * cdf((math.log(100 / 95) + .02 * 30 / 365) / (.2 * math.sqrt(30 / 365)))
    assert abs(call - price - 100 + 95 * math.exp(-.04 * 30 / 365)) < 1e-9 and 0 < delta < .5
    iv = skewed(100, 95, .2, 30 / 365, .04)
    assert abs(iv - .2 * (1 + SKEW * (.5 - put(100, 95, iv, 30 / 365, .04)[1]))) < 1e-9 and iv > .2
    rows = [{'week': f'{i:03}', 'x': 1.} for i in range(40)]
    assert interval(rows, 'x', np.random.default_rng(1)) == [1., 1.]
    print('self-test passed')

if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']: self_test(); sys.exit()
    folder = sys.argv[1]; here = os.path.dirname(os.path.abspath(__file__))
    with open(os.path.join(here, '../../data/score-v2-study.json')) as f: fit = json.load(f)['calibrated']['fit']
    counts, rng = {}, np.random.default_rng(20261222)
    rows = [r for fund in FUNDS for r in rows_of(folder, fund, fit, counts)]
    periods = {'all': lambda r: True, '2012-2019': lambda r: r['week'] < CHECK_FROM, '2020-2025': lambda r: r['week'] >= CHECK_FROM}
    regimes = {'': lambda r: True, ' calm': lambda r: r['vix'] is not None and r['vix'] <= 25, ' stressed': lambda r: r['vix'] is not None and r['vix'] > 25}
    result = {'generated': dt.date.today().isoformat(), 'source': 'lambdaclass/options_portfolio_backtester data-v1', 'fit': fit, 'skew': SKEW, 'coverage': counts,
              'pooled': {p + g: summary([r for r in rows if keep(r) and inside(r)], rng) for p, keep in periods.items() for g, inside in regimes.items()},
              'byFund': {f: summary([r for r in rows if r['fund'] == f], rng) for f in FUNDS}}
    result['mark'] = {m: {'medapeOver15': s['medapePct'] > 15, 'biasOver0.15': abs(s['meanBiasPctOfStrike']) > .15 and s['bias95'][0] * s['bias95'][1] > 0}
                      for m in ('A', 'A2') for s in [result['pooled']['all'][m]]}
    text = json.dumps(result, indent=1); print(text)
    if len(sys.argv) > 2:
        with open(sys.argv[2], 'w', newline='\n') as out: out.write(text + '\n')
