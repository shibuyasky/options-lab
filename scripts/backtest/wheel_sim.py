#!/usr/bin/env python3
"""Headless Monte Carlo Wheel backtest (cash-secured put -> assignment -> covered calls).

Model, not history: regime parameters below are stated assumptions, not fitted to market data.
Enforces docs/obsidian/03-Wheel-Invariants.md: |delta| <= 0.30, 0-45 DTE (0 DTE never traded),
30-day term yield 5-10% (puts on strike x 100, calls on the current value of the shares),
call strikes never below the original share cost basis, 50% take-profit, close at 21 DTE.

  python scripts/backtest/wheel_sim.py                  # 1,000,000 cycles -> data/backtest-summary.json
  python scripts/backtest/wheel_sim.py --cycles 100000 --no-yield-gate --out other.json
  python scripts/backtest/wheel_sim.py --self-test
"""
import argparse
import json
import math
import time
from pathlib import Path
from statistics import NormalDist

import numpy as np

ROOT = Path(__file__).resolve().parents[2]

# Invariants: docs/obsidian/03-Wheel-Invariants.md
MAX_ABS_DELTA = 0.30
MAX_DTE = 45
YIELD_30D = (0.05, 0.10)
MANAGE_DTE = 21
TAKE_PROFIT = 0.50

DELTAS = (0.10, 0.15, 0.20, 0.25, 0.30)
DTES = (7, 14, 21, 30, 45)
FEE = 0.65               # USD per contract per leg
MIN_SPREAD = 0.05        # USD per share, one tick wide at minimum
IV_NOISE = 0.15          # lognormal dispersion of entry IV around the regime level
MAX_CC_ROUNDS = 12       # shortcut: shares still held after 12 calls are sold at market; raise if long holds matter
assert max(DELTAS) <= MAX_ABS_DELTA and 0 < min(DTES) and max(DTES) <= MAX_DTE

# Assumed regimes for a single high-IV Wheel underlying (not an index).
# rv_ratio = realized / implied vol, mu = annual drift, jumps = jumps per year (lognormal size), spread = bid-ask as share of mid.
REGIMES = (
    dict(name='calm',     iv=0.30, rv_ratio=0.85, mu=0.10,  jumps=1.0, jump_mu=-0.02, jump_sd=0.04, spread=0.04),
    dict(name='normal',   iv=0.50, rv_ratio=0.90, mu=0.08,  jumps=2.0, jump_mu=-0.03, jump_sd=0.06, spread=0.06),
    dict(name='elevated', iv=0.75, rv_ratio=0.95, mu=0.04,  jumps=4.0, jump_mu=-0.05, jump_sd=0.08, spread=0.08),
    dict(name='crisis',   iv=1.10, rv_ratio=1.10, mu=-0.20, jumps=8.0, jump_mu=-0.08, jump_sd=0.12, spread=0.12),
)
# Regime transition per cycle slot (roughly monthly). Rows sum to 1.
TRANSITION = np.array([
    [0.85, 0.13, 0.02, 0.00],
    [0.10, 0.80, 0.09, 0.01],
    [0.02, 0.18, 0.72, 0.08],
    [0.00, 0.05, 0.35, 0.60],
])
PARAM = {k: np.array([r[k] for r in REGIMES]) for k in REGIMES[0] if k != 'name'}
D1_PUT = np.array([NormalDist().inv_cdf(1 - d) for d in DELTAS])   # put delta -d  => N(d1) = 1 - d
D1_CALL = np.array([NormalDist().inv_cdf(d) for d in DELTAS])      # call delta d  => N(d1) = d


def norm_cdf(x):
    # Abramowitz-Stegun 7.1.26, |error| < 1.5e-7. SciPy is not a dependency here.
    z = np.abs(x) / math.sqrt(2)
    t = 1 / (1 + 0.3275911 * z)
    poly = ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t
    return 0.5 * (1 + np.sign(x) * (1 - poly * np.exp(-z * z)))


def bs_price(S, K, iv, t, call):
    """European Black-Scholes with r = q = 0; t in years, t <= 0 gives intrinsic value."""
    v = iv * np.sqrt(np.maximum(t, 1e-12))
    d1 = (np.log(S / K) + 0.5 * v * v) / v
    c = S * norm_cdf(d1) - K * norm_cdf(d1 - v)
    price = np.where(call, c, c - S + K)  # put-call parity
    intrinsic = np.where(call, np.maximum(S - K, 0), np.maximum(K - S, 0))
    return np.where(t > 0, np.maximum(price, 0), intrinsic)


def strike_for_delta(S, iv, dte, d1):
    v = iv * np.sqrt(dte / 365)
    return S * np.exp(-d1 * v + 0.5 * v * v)


def half_spread(mid, spread):
    return np.maximum(MIN_SPREAD / 2, spread * mid / 2)


def short_option(rng, S0, K, credit, has_opt, iv, dte, reg, call):
    """Sell one option at `credit` per share and run daily marks to exit.

    Exit order: 50% take-profit (buy back at the ask), close at 21 DTE when opened above 21 DTE,
    else expiry (assigned when strictly in the money). Rows with has_opt False just hold for dte days.
    Returns exit_day, buyback per share, spot at exit, assigned, reason (0 expired, 1 take-profit, 2 21-DTE, 3 assigned).
    """
    n, dt = len(S0), 1 / 365
    if not n:
        z = np.zeros(0)
        return z.astype(int), z, z, z.astype(bool), z.astype(int)
    D = int(dte.max())
    rv, mu, lam = iv * PARAM['rv_ratio'][reg], PARAM['mu'][reg], PARAM['jumps'][reg]
    jm, js = PARAM['jump_mu'][reg], PARAM['jump_sd'][reg]
    nj = rng.poisson(lam[:, None] * dt, (n, D))
    jump = nj * jm[:, None] + np.sqrt(nj) * js[:, None] * rng.standard_normal((n, D))
    compensator = lam * (np.exp(jm + 0.5 * js * js) - 1)  # keeps the expected drift at mu
    step = ((mu - 0.5 * rv * rv - compensator) * dt)[:, None] + (rv * math.sqrt(dt))[:, None] * rng.standard_normal((n, D)) + jump
    S = S0[:, None] * np.exp(np.cumsum(step, axis=1))       # S[:, i] = close of day i + 1
    rem = dte[:, None] - np.arange(1, D + 1)[None, :]       # days to expiry after that close
    mark = bs_price(S, K[:, None], iv[:, None], np.maximum(rem, 0) / 365, call)
    ask = mark + half_spread(mark, PARAM['spread'][reg][:, None])
    tp = (ask <= TAKE_PROFIT * credit[:, None]) & (rem > 0)
    manage = (dte[:, None] > MANAGE_DTE) & (rem == MANAGE_DTE)
    close = (tp | manage) & has_opt[:, None]
    closed = close.any(axis=1)
    rows = np.arange(n)
    idx = np.where(closed, close.argmax(axis=1), dte.astype(int) - 1)
    s_exit = S[rows, idx]
    itm = s_exit > K if call else s_exit < K
    assigned = has_opt & ~closed & itm
    reason = np.where(closed, np.where(tp[rows, idx], 1, 2), np.where(assigned, 3, 0))
    return idx + 1, np.where(closed, ask[rows, idx], 0.0), s_exit, assigned, reason


def run_cycles(rng, regime, di, ti, gate=True):
    """One Wheel cycle per row: a put, then covered calls on assignment until called away."""
    n = len(regime)
    dte = np.array(DTES)[ti].astype(float)
    sp = PARAM['spread'][regime]
    iv = PARAM['iv'][regime] * np.exp(IV_NOISE * rng.standard_normal(n) - 0.5 * IV_NOISE ** 2)
    S0 = np.full(n, 100.0)
    Kp = strike_for_delta(S0, iv, dte, D1_PUT[di])
    mid = bs_price(S0, Kp, iv, dte / 365, False)
    credit = np.maximum(mid - half_spread(mid, sp), 0)
    y30 = credit / Kp * 30 / dte                               # bid credit / (strike x 100), per 30 days
    traded = (y30 >= YIELD_30D[0]) & (y30 <= YIELD_30D[1]) if gate else credit > 0

    out = {k: np.zeros(n) for k in ('premium', 'stock', 'cc_rounds')}
    out['days'] = dte.copy()                                   # a skipped slot waits in cash for its DTE
    out['put_reason'] = np.full(n, -1)
    out['called_away'] = np.zeros(n, bool)
    out['liquidated'] = np.zeros(n, bool)
    out['traded'], out['y30'], out['delta'], out['dte'] = traded, y30, np.array(DELTAS)[di], dte

    t = np.flatnonzero(traded)
    day, buy, s_exit, assigned, reason = short_option(rng, S0[t], Kp[t], credit[t], np.ones(len(t), bool),
                                                      iv[t], dte[t], regime[t], call=False)
    out['days'][t] = day
    out['premium'][t] = (credit[t] - buy) * 100 - FEE * (1 + (buy > 0))
    out['put_reason'][t] = reason

    hold, S, basis = t[assigned], s_exit[assigned], Kp[t][assigned]   # original share cost basis = put strike
    for _ in range(MAX_CC_ROUNDS):
        if not hold.size:
            break
        Kc = np.maximum(strike_for_delta(S, iv[hold], dte[hold], D1_CALL[di[hold]]), basis)  # never below basis
        mid = bs_price(S, Kc, iv[hold], dte[hold] / 365, True)
        cc = np.maximum(mid - half_spread(mid, sp[hold]), 0)
        y = cc / S * 30 / dte[hold]                            # credit / current value of the 100 shares
        has = ((y >= YIELD_30D[0]) & (y <= YIELD_30D[1]) if gate else cc > 0)
        day, buy, s_exit, called, _ = short_option(rng, S, np.where(has, Kc, S), np.where(has, cc, 0), has,
                                                   iv[hold], dte[hold], regime[hold], call=True)
        out['days'][hold] += day
        out['premium'][hold] += np.where(has, (cc - buy) * 100 - FEE * (1 + (buy > 0)), 0)
        out['cc_rounds'][hold] += has
        out['stock'][hold[called]] += (Kc[called] - basis[called]) * 100
        out['called_away'][hold[called]] = True
        keep = ~called
        hold, S, basis = hold[keep], s_exit[keep], basis[keep]
    out['stock'][hold] += (S - basis) * 100                    # shortcut: sold at the close, no stock spread modeled
    out['liquidated'][hold] = True
    out['ret'] = (out['premium'] + out['stock']) / (Kp * 100)
    return out


def regime_paths(rng, accounts, slots):
    pi = np.linalg.matrix_power(TRANSITION, 512)[0]          # stationary distribution
    cum = TRANSITION.cumsum(axis=1)
    reg = np.empty((accounts, slots), int)
    reg[:, 0] = rng.choice(len(REGIMES), accounts, p=pi)
    for s in range(1, slots):
        reg[:, s] = np.minimum((rng.random(accounts)[:, None] > cum[reg[:, s - 1]]).sum(axis=1), len(REGIMES) - 1)
    return reg


def cycle_stats(o, mask):
    tr = mask & o['traded']
    n, k = int(mask.sum()), max(int(tr.sum()), 1)
    pnl = o['premium'] + o['stock']
    reason = o['put_reason']
    return dict(
        cycles=n, traded=int(tr.sum()), eligibility=tr.sum() / max(n, 1),
        win_rate=(pnl[tr] > 0).sum() / k,
        assignment_rate=(reason[tr] == 3).sum() / k,
        take_profit_rate=(reason[tr] == 1).sum() / k,
        managed_21dte_rate=(reason[tr] == 2).sum() / k,
        expired_rate=(reason[tr] == 0).sum() / k,
        called_away_rate=o['called_away'][tr].sum() / k,
        liquidated_rate=o['liquidated'][tr].sum() / k,
        mean_return_traded=float(o['ret'][tr].mean()) if tr.any() else 0.0,
        p05_return_traded=float(np.percentile(o['ret'][tr], 5)) if tr.any() else 0.0,
        mean_days_traded=float(o['days'][tr].mean()) if tr.any() else 0.0,
        premium_pnl_per_traded_usd=float(o['premium'][tr].mean()) if tr.any() else 0.0,
        stock_pnl_per_traded_usd=float(o['stock'][tr].mean()) if tr.any() else 0.0,
    )


def account_stats(ret, days):
    """Each account compounds its cycles at full collateral. Drawdown and Sharpe are cycle-granular."""
    eq = np.cumprod(1 + ret, axis=1)
    years = days.sum(axis=1) / 365
    cagr = eq[:, -1] ** (1 / years) - 1
    peak = np.maximum.accumulate(np.concatenate([np.ones((len(eq), 1)), eq], axis=1), axis=1)[:, 1:]
    mdd = (1 - eq / peak).max(axis=1)
    sd = ret.std(axis=1)
    sharpe = np.where(sd > 0, ret.mean(axis=1) / np.where(sd > 0, sd, 1) * np.sqrt(365 / days.mean(axis=1)), 0)
    med = lambda a: float(np.median(a))
    return dict(cagr_median=med(cagr), cagr_p10=float(np.percentile(cagr, 10)), cagr_p90=float(np.percentile(cagr, 90)),
                max_drawdown_median=med(mdd), max_drawdown_p90=float(np.percentile(mdd, 90)),
                sharpe_median=med(sharpe), years_per_account=med(years))


def simulate(cycles, per_bucket, seed, gate, chunk):
    nb = len(DELTAS) * len(DTES)
    accounts = nb * per_bucket
    slots = cycles // accounts
    assert slots >= 2, 'too few cycles for the account count'
    rng = np.random.default_rng(seed)
    bucket = np.arange(accounts) % nb                          # each account trades one delta/DTE bucket
    regime = regime_paths(rng, accounts, slots).ravel()
    di = np.repeat(bucket // len(DTES), slots)
    ti = np.repeat(bucket % len(DTES), slots)
    parts = [run_cycles(rng, regime[i:i + chunk], di[i:i + chunk], ti[i:i + chunk], gate)
             for i in range(0, len(regime), chunk)]
    o = {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}
    o['regime'], o['bucket'] = regime, np.repeat(bucket, slots)
    return o, accounts, slots


def summarize(o, accounts, slots):
    ret, days = o['ret'].reshape(accounts, slots), o['days'].reshape(accounts, slots)
    acct_bucket = o['bucket'].reshape(accounts, slots)[:, 0]
    all_rows = np.ones(len(ret.ravel()), bool)
    buckets = []
    for b in range(len(DELTAS) * len(DTES)):
        row = dict(delta=DELTAS[b // len(DTES)], dte=DTES[b % len(DTES)])
        row.update(cycle_stats(o, o['bucket'] == b))
        row.update(account_stats(ret[acct_bucket == b], days[acct_bucket == b]))
        buckets.append(row)
    ranked = sorted(buckets, key=lambda r: r['sharpe_median'], reverse=True)
    pick = lambda r: {k: r[k] for k in ('delta', 'dte', 'sharpe_median', 'cagr_median', 'max_drawdown_median',
                                        'win_rate', 'assignment_rate', 'eligibility')}
    return dict(
        overall={**cycle_stats(o, all_rows), **account_stats(ret, days)},
        by_regime=[{'regime': r['name'], 'iv': r['iv'], **cycle_stats(o, o['regime'] == i)} for i, r in enumerate(REGIMES)],
        by_bucket=buckets,
        optimal_by_sharpe=[pick(r) for r in ranked[:5]],
        optimal_by_cagr=pick(max(buckets, key=lambda r: r['cagr_median'])),
    )


def rounded(x):
    if isinstance(x, float):
        return round(x, 6)
    if isinstance(x, dict):
        return {k: rounded(v) for k, v in x.items()}
    if isinstance(x, list):
        return [rounded(v) for v in x]
    return x


def self_test():
    S, K, iv, t = np.array([100.0, 80.0]), np.array([95.0, 90.0]), np.array([0.5, 1.0]), np.array([30 / 365, 7 / 365])
    c, p = bs_price(S, K, iv, t, True), bs_price(S, K, iv, t, False)
    assert np.allclose(c - p, S - K, atol=1e-6), 'put-call parity'
    assert abs(norm_cdf(np.array([1.96]))[0] - 0.9750021) < 1e-6
    for i, d in enumerate(DELTAS):
        k = strike_for_delta(np.array([100.0]), np.array([0.6]), np.array([30.0]), D1_PUT[i])
        v = 0.6 * math.sqrt(30 / 365)
        assert abs(norm_cdf((np.log(100 / k) + v * v / 2) / v)[0] - 1 + d) < 1e-6, 'put strike hits target delta'
    o, accounts, slots = simulate(cycles=25 * 4 * 20, per_bucket=4, seed=1, gate=True, chunk=400)
    tr = o['traded']
    assert tr.any() and (~tr).any()
    assert (o['delta'] <= MAX_ABS_DELTA).all() and (o['dte'] > 0).all() and (o['dte'] <= MAX_DTE).all()
    assert ((o['y30'][tr] >= YIELD_30D[0]) & (o['y30'][tr] <= YIELD_30D[1])).all(), '30-day yield gate'
    assert np.isfinite(o['ret']).all() and (o['ret'] > -1).all()
    assert (o['ret'][~tr] == 0).all() and (o['put_reason'][~tr] == -1).all()
    assert not (o['called_away'] & o['liquidated']).any()
    assert ((o['put_reason'] == 3) == (o['called_away'] | o['liquidated'])).all(), 'every assignment ends called away or sold'
    summarize(o, accounts, slots)
    print('self-test ok')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--cycles', type=int, default=1_000_000)
    ap.add_argument('--accounts-per-bucket', type=int, default=40)
    ap.add_argument('--seed', type=int, default=20261212)
    ap.add_argument('--chunk', type=int, default=50_000)
    ap.add_argument('--no-yield-gate', action='store_true', help='ignore the 5-10%% 30-day yield target (comparison only)')
    ap.add_argument('--out', type=Path, default=ROOT / 'data' / 'backtest-summary.json')
    ap.add_argument('--self-test', action='store_true')
    a = ap.parse_args()
    if a.self_test:
        return self_test()
    start = time.perf_counter()
    o, accounts, slots = simulate(a.cycles, a.accounts_per_bucket, a.seed, not a.no_yield_gate, a.chunk)
    result = summarize(o, accounts, slots)
    if not a.no_yield_gate:  # same seed without the yield target, to show what the gate costs
        u = summarize(*simulate(a.cycles, a.accounts_per_bucket, a.seed, False, a.chunk))
        result['comparison_without_yield_gate'] = {'overall': u['overall'], 'optimal_by_sharpe': u['optimal_by_sharpe']}
    summary = dict(
        model='Monte Carlo Wheel, regime-switching jump diffusion; assumptions, not historical data',
        cycles=accounts * slots, accounts=accounts, cycles_per_account=slots, seed=a.seed,
        runtime_seconds=round(time.perf_counter() - start, 1),
        invariants=dict(max_abs_delta=MAX_ABS_DELTA, dte_window=[1, MAX_DTE], yield_30d_target=list(YIELD_30D),
                        yield_gate_applied=not a.no_yield_gate, take_profit=TAKE_PROFIT, manage_dte=MANAGE_DTE,
                        call_strike_floor='original share cost basis (put strike)'),
        assumptions=dict(regimes=list(REGIMES), transition_per_cycle=TRANSITION.tolist(), iv_noise=IV_NOISE,
                         fee_per_contract_leg=FEE, min_spread=MIN_SPREAD, max_covered_call_rounds=MAX_CC_ROUNDS,
                         sharpe='cycle returns, rf = 0, annualized by mean cycle length',
                         drawdown='cycle-granular (between cycles, not intraday)',
                         not_modeled=['early assignment', 'IV change within a cycle', 'dividends', 'interest on cash',
                                      'strike grid rounding', 'stock spread on liquidation', 'taxes']),
        **result,
    )
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(rounded(summary), indent=2) + '\n')
    print(f"{summary['cycles']:,} cycles in {summary['runtime_seconds']}s -> {a.out}")


if __name__ == '__main__':
    main()
