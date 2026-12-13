#!/usr/bin/env python3
"""Headless Monte Carlo Wheel backtest: entry-gate comparison (B1), covered-call repair (B2), reinvestment sleeves.

Model, not history: regime parameters below are stated assumptions, not fitted to market data.
Wheel invariants (docs/obsidian/03-Wheel-Invariants.md): |delta| <= 0.30, 1-45 DTE (0 DTE never traded),
50% take-profit, call strikes never below the original share cost basis.
Calibrated v3: at 21 DTE only out-of-the-money options are closed; in-the-money ones run to expiry and are
assigned or called away (B4). Reserved and idle cash earns RF (T-bills). The B2 "repair" runs break the basis
rule on purpose and are labeled repair=true; sleeves run on the repaired Wheel.

Entry gates; every run sees the same regimes, IVs and daily shocks (Common Random Numbers):
  yield          (a)  hard 5-10% 30-day yield on puts and calls, full 5x5 delta/DTE grid (the original study)
  yield_matched  (a') the same gate on 0.25-0.30 delta / 30-45 DTE, like for like with (b) and (c)
  ivr            (b)  IV Rank >= 30, 0.25-0.30 delta, 30-45 DTE
  ivr_band       (b') IV Rank 30-70 (skips dead markets and crisis spikes), 0.25-0.30 delta, 30-45 DTE
  delta          (c)  0.25 delta only, 30-45 DTE
Sleeves run on each gate's repaired Wheel: 10% and 20% of each winning Wheel cycle's profit moves into an
index sleeve (Core ETF, bull put spreads, PMCC, naked short puts on margin). Sleeve 1 keeps it all in the Wheel.

  python scripts/backtest/wheel_sim.py                  # 1,000,000 cycles per run -> data/backtest-summary.json
  python scripts/backtest/wheel_sim.py --cycles 100000 --out other.json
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
IVR_MIN = 30             # gates (b) and (b')
IVR_MAX = 70             # gate (b') skips crisis spikes
RF = 0.045               # annual T-bill yield on reserved and idle cash
IVR_WINDOW = 12          # IV Rank lookback in cycle slots (Wheel) or 30-day periods (sleeves), about a year
FRICTION = 0.20          # haircut on every winning cycle or period's option P&L; losses kept whole
RUIN_FLOOR = 0.10        # ruined = total equity at or below 10% of start at any point
START_USD = 100_000      # paper starting cash, scales $/day
assert max(DELTAS) <= MAX_ABS_DELTA and 0 < min(DTES) and max(DTES) <= MAX_DTE

GATES = {
    'yield': dict(gate='yield', deltas=DELTAS, dtes=DTES, label='(a) hard 5-10% 30d yield, full grid'),
    'yield_matched': dict(gate='yield', deltas=(0.25, 0.30), dtes=(30, 45), label="(a') hard 5-10% yield, 0.25-0.30 delta, 30-45 DTE"),
    'ivr': dict(gate='ivr', deltas=(0.25, 0.30), dtes=(30, 45), label='(b) IVR >= 30, 0.25-0.30 delta, 30-45 DTE'),
    'ivr_band': dict(gate='ivr_band', deltas=(0.25, 0.30), dtes=(30, 45), label="(b') IVR 30-70 band, 0.25-0.30 delta, 30-45 DTE"),
    'delta': dict(gate='delta', deltas=(0.25,), dtes=(30, 45), label='(c) 0.25 delta only, 30-45 DTE'),
}

# Assumed regimes for a single high-IV Wheel underlying (not an index).
# rv_ratio = realized / implied vol, mu = annual drift, jumps = jumps per year (lognormal size), spread = bid-ask as share of mid.
REGIMES = (
    dict(name='calm',     iv=0.30, rv_ratio=0.85, mu=0.10,  jumps=1.0, jump_mu=-0.02, jump_sd=0.04, spread=0.04),
    dict(name='normal',   iv=0.50, rv_ratio=0.90, mu=0.08,  jumps=2.0, jump_mu=-0.03, jump_sd=0.06, spread=0.06),
    dict(name='elevated', iv=0.75, rv_ratio=0.95, mu=0.04,  jumps=4.0, jump_mu=-0.05, jump_sd=0.08, spread=0.08),
    dict(name='crisis',   iv=1.10, rv_ratio=1.10, mu=-0.20, jumps=8.0, jump_mu=-0.08, jump_sd=0.12, spread=0.12),
)
# The sleeves trade an assumed SPY-like index in the same regime as the Wheel underlying.
INDEX_REGIMES = (
    dict(name='calm',     iv=0.13, rv_ratio=0.85, mu=0.12,  jumps=0.5, jump_mu=-0.02, jump_sd=0.02, spread=0.02),
    dict(name='normal',   iv=0.18, rv_ratio=0.90, mu=0.09,  jumps=1.0, jump_mu=-0.03, jump_sd=0.03, spread=0.03),
    dict(name='elevated', iv=0.28, rv_ratio=0.95, mu=0.03,  jumps=2.0, jump_mu=-0.04, jump_sd=0.04, spread=0.05),
    dict(name='crisis',   iv=0.50, rv_ratio=1.05, mu=-0.25, jumps=6.0, jump_mu=-0.06, jump_sd=0.06, spread=0.08),
)
# Regime transition per cycle slot (roughly monthly). Rows sum to 1.
TRANSITION = np.array([
    [0.85, 0.13, 0.02, 0.00],
    [0.10, 0.80, 0.09, 0.01],
    [0.02, 0.18, 0.72, 0.08],
    [0.00, 0.05, 0.35, 0.60],
])
PARAM = {k: np.array([r[k] for r in REGIMES]) for k in REGIMES[0] if k != 'name'}
IDX = {k: np.array([r[k] for r in INDEX_REGIMES]) for k in INDEX_REGIMES[0] if k != 'name'}
D1_PUT = np.array([NormalDist().inv_cdf(1 - d) for d in DELTAS])   # put delta -d  => N(d1) = 1 - d
D1_CALL = np.array([NormalDist().inv_cdf(d) for d in DELTAS])      # call delta d  => N(d1) = d

SLEEVE_DAYS = 30
SLEEVE_ALLOC = (0.10, 0.20)
SPREAD_IVR = 40          # bull put spreads open only when index IVR > 40
SPREAD_STOP = 2.0        # close a spread when its loss reaches 200% of the credit
LEAPS_DTE, LEAPS_EXIT_DTE = 180, 60  # PMCC long call bought at 180 DTE, sold and rebuilt at 60 DTE
LEAPS_MIN_DELTA = 0.50   # ...or earlier once it falls below 0.50 delta, so it never covers short calls from a near-zero base
REG_T = (0.20, 0.15, 0.10)  # naked put: initial % of underlying, maintenance %, floor % of strike
SLEEVES = (('2 Wheel -> Core ETF', 'core'), ('3 Wheel -> Bull put spreads', 'spread'),
           ('4 Wheel -> PMCC / LEAPS', 'pmcc'), ('5 Wheel -> Naked short puts (control)', 'naked'))
D1_P25, D1_P10 = NormalDist().inv_cdf(0.75), NormalDist().inv_cdf(0.90)
D1_C25, D1_C80 = NormalDist().inv_cdf(0.25), NormalDist().inv_cdf(0.80)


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


def bid_ask(mid, spread):
    h = half_spread(mid, spread)
    return np.maximum(mid - h, 0), mid + h


def haircut(r):
    return np.where(r > 0, (1 - FRICTION) * r, r)


def net_of_friction(r, carry):
    """Friction haircut on the trading return only; T-bill interest is not slippage."""
    return haircut(r - carry) + carry


def iv_rank(iv, w=IVR_WINDOW):
    """0-100 rank of each IV inside its trailing w values (itself included); 0 while the window is flat."""
    pad = np.concatenate([np.repeat(iv[:, :1], w - 1, axis=1), iv], axis=1)
    win = np.lib.stride_tricks.sliding_window_view(pad, w, axis=1)
    lo, hi = win.min(axis=2), win.max(axis=2)
    return np.where(hi > lo, (iv - lo) / np.where(hi > lo, hi - lo, 1), 0.0) * 100


def price_paths(S0, iv, reg, P, z, nj, zj):
    """Daily closes of a jump diffusion at realized vol iv * rv_ratio; the jump compensator keeps the drift at mu."""
    dt = 1 / 365
    rv, mu, lam = iv * P['rv_ratio'][reg], P['mu'][reg], P['jumps'][reg]
    jm, js = P['jump_mu'][reg], P['jump_sd'][reg]
    jump = nj * jm[:, None] + np.sqrt(nj) * js[:, None] * zj
    compensator = lam * (np.exp(jm + 0.5 * js * js) - 1)
    step = ((mu - 0.5 * rv * rv - compensator) * dt)[:, None] + (rv * math.sqrt(dt))[:, None] * z + jump
    return S0[:, None] * np.exp(np.cumsum(step, axis=1))       # [:, i] = close of day i + 1


def first_exit(trigger):
    """Per row: whether any day triggers, and the first such day (else the last day)."""
    hit = trigger.any(axis=1)
    return hit, np.where(hit, trigger.argmax(axis=1), trigger.shape[1] - 1)


def short_option(S0, K, credit, has_opt, iv, dte, reg, call, shocks):
    """Sell one option at `credit` per share and run daily marks to exit.

    Exit order: 50% take-profit (buy back at the ask), close at 21 DTE when opened above 21 DTE and out of the
    money at that close, else expiry (assigned when strictly in the money). Rows with has_opt False just hold for dte days.
    Returns exit_day, buyback per share, spot at exit, assigned, reason (0 expired, 1 take-profit, 2 21-DTE, 3 assigned).
    """
    n = len(S0)
    if not n:
        z = np.zeros(0)
        return z.astype(int), z, z, z.astype(bool), z.astype(int)
    D = int(dte.max())
    S = price_paths(S0, iv, reg, PARAM, *(a[:, :D] for a in shocks))
    rem = dte[:, None] - np.arange(1, D + 1)[None, :]       # days to expiry after that close
    mark = bs_price(S, K[:, None], iv[:, None], np.maximum(rem, 0) / 365, call)
    ask = mark + half_spread(mark, PARAM['spread'][reg][:, None])
    tp = (ask <= TAKE_PROFIT * credit[:, None]) & (rem > 0)
    otm = S <= K[:, None] if call else S >= K[:, None]
    manage = (dte[:, None] > MANAGE_DTE) & (rem == MANAGE_DTE) & otm  # B4: in-the-money options go to assignment
    closed, idx = first_exit((tp | manage) & has_opt[:, None])
    idx = np.where(closed, idx, dte.astype(int) - 1)
    rows = np.arange(n)
    s_exit = S[rows, idx]
    itm = s_exit > K if call else s_exit < K
    assigned = has_opt & ~closed & itm
    reason = np.where(closed, np.where(tp[rows, idx], 1, 2), np.where(assigned, 3, 0))
    return idx + 1, np.where(closed, ask[rows, idx], 0.0), s_exit, assigned, reason


def run_cycles(rng, regime, iv, ivr, di, ti, gate, repair):
    """One Wheel cycle per row: a put, then covered calls on assignment until called away or sold."""
    n = len(regime)
    dte = np.array(DTES, float)[ti]
    sp = PARAM['spread'][regime]
    lam = PARAM['jumps'][regime][:, None] / 365

    def shocks():  # drawn for every row on every leg, so the draws never depend on trade decisions (CRN)
        return rng.standard_normal((n, MAX_DTE)), rng.poisson(lam, (n, MAX_DTE)), rng.standard_normal((n, MAX_DTE))

    def in_band(y):
        return (y >= YIELD_30D[0]) & (y <= YIELD_30D[1])

    S0 = np.full(n, 100.0)
    Kp = strike_for_delta(S0, iv, dte, D1_PUT[di])
    mid = bs_price(S0, Kp, iv, dte / 365, False)
    credit = np.maximum(mid - half_spread(mid, sp), 0)
    y30 = credit / Kp * 30 / dte                               # bid credit / (strike x 100), per 30 days
    traded = {'yield': in_band(y30), 'ivr': (ivr >= IVR_MIN) & (credit > 0),
              'ivr_band': (ivr >= IVR_MIN) & (ivr <= IVR_MAX) & (credit > 0), 'delta': credit > 0}[gate]

    out = {k: np.zeros(n) for k in ('premium', 'stock', 'cc_rounds', 'repair_calls')}
    out['days'] = dte.copy()                                   # a skipped slot waits in cash for its DTE
    out['put_reason'] = np.full(n, -1)
    out['called_away'] = np.zeros(n, bool)
    out['liquidated'] = np.zeros(n, bool)
    out['traded'], out['y30'], out['ivr'], out['delta'], out['dte'] = traded, y30, ivr, np.array(DELTAS)[di], dte

    t = np.flatnonzero(traded)
    sh = shocks()
    day, buy, s_exit, assigned, reason = short_option(S0[t], Kp[t], credit[t], np.ones(len(t), bool), iv[t], dte[t],
                                                      regime[t], False, [a[t] for a in sh])
    out['days'][t] = day
    out['premium'][t] = (credit[t] - buy) * 100 - FEE * (1 + (buy > 0))
    out['put_reason'][t] = reason
    out['carry'] = RF * out['days'] / 365                      # put collateral or idle cash in T-bills; none while holding shares

    hold, S, basis = t[assigned], s_exit[assigned], Kp[t][assigned]   # original share cost basis = put strike
    for _ in range(MAX_CC_ROUNDS):
        if not hold.size:
            break
        sh = shocks()
        fix = repair & (S < basis)                             # B2: shares under water may sell a repair call
        floor = np.where(fix, basis - out['premium'][hold] / 100, basis)  # adjusted basis = strike - net premium/share
        Kc = np.maximum(strike_for_delta(S, iv[hold], dte[hold], D1_CALL[di[hold]]), floor)
        mid = bs_price(S, Kc, iv[hold], dte[hold] / 365, True)
        cc = np.maximum(mid - half_spread(mid, sp[hold]), 0)
        y = cc / S * 30 / dte[hold]                            # credit / current value of the 100 shares
        has = np.where(fix, cc > 0, in_band(y) if gate == 'yield' else cc > 0)  # a repair call needs no yield
        day, buy, s_exit, called, _ = short_option(S, np.where(has, Kc, S), np.where(has, cc, 0), has, iv[hold],
                                                   dte[hold], regime[hold], True, [a[hold] for a in sh])
        out['days'][hold] += day
        out['premium'][hold] += np.where(has, (cc - buy) * 100 - FEE * (1 + (buy > 0)), 0)
        out['cc_rounds'][hold] += has
        out['repair_calls'][hold] += has & fix
        out['stock'][hold[called]] += (Kc[called] - basis[called]) * 100
        out['called_away'][hold[called]] = True
        keep = ~called
        hold, S, basis = hold[keep], s_exit[keep], basis[keep]
    out['stock'][hold] += (S - basis) * 100                    # shortcut: sold at the close, no stock spread modeled
    out['liquidated'][hold] = True
    out['ret'] = (out['premium'] + out['stock']) / (Kp * 100) + out['carry']
    return out


def regime_paths(rng, accounts, slots):
    pi = np.linalg.matrix_power(TRANSITION, 512)[0]          # stationary distribution
    cum = TRANSITION.cumsum(axis=1)
    reg = np.empty((accounts, slots), int)
    reg[:, 0] = rng.choice(len(REGIMES), accounts, p=pi)
    for s in range(1, slots):
        reg[:, s] = np.minimum((rng.random(accounts)[:, None] > cum[reg[:, s - 1]]).sum(axis=1), len(REGIMES) - 1)
    return reg


def simulate(cycles, accounts, seed, gate, deltas, dtes, repair=False, chunk=50_000):
    nb = len(deltas) * len(dtes)
    slots = cycles // accounts
    assert slots >= 2 and accounts % nb == 0, 'accounts must split evenly across delta/DTE buckets'
    rng = np.random.default_rng(seed)  # fresh per run: every gate sees the same regimes, IVs and shocks (CRN)
    reg = regime_paths(rng, accounts, slots)
    iv = PARAM['iv'][reg] * np.exp(IV_NOISE * rng.standard_normal(reg.shape) - 0.5 * IV_NOISE ** 2)
    ivr = iv_rank(iv).ravel()
    bucket = np.arange(accounts) % nb                          # each account trades one delta/DTE bucket
    di = np.repeat(np.array([DELTAS.index(d) for d in deltas])[bucket // len(dtes)], slots)
    ti = np.repeat(np.array([DTES.index(t) for t in dtes])[bucket % len(dtes)], slots)
    regime, iv = reg.ravel(), iv.ravel()
    parts = [run_cycles(np.random.default_rng([seed, i // chunk]), regime[i:i + chunk], iv[i:i + chunk],
                        ivr[i:i + chunk], di[i:i + chunk], ti[i:i + chunk], gate, repair)
             for i in range(0, len(regime), chunk)]
    o = {k: np.concatenate([p[k] for p in parts]) for k in parts[0]}
    o['regime'], o['bucket'] = regime, np.repeat(bucket, slots)
    return o, accounts, slots


def rate(a):
    return float(a.mean()) if a.size else 0.0


def cycle_stats(o, mask):
    tr = mask & o['traded']
    n, k = int(mask.sum()), max(int(tr.sum()), 1)
    pnl = o['premium'] + o['stock']
    reason = o['put_reason']
    assigned = tr & (reason == 3)
    mean = lambda a: float(a[tr].mean()) if tr.any() else 0.0
    return dict(
        cycles=n, traded=int(tr.sum()), eligibility=tr.sum() / max(n, 1),
        win_rate=(pnl[tr] > 0).sum() / k,
        assignment_rate=assigned.sum() / k,
        take_profit_rate=(reason[tr] == 1).sum() / k,
        managed_21dte_rate=(reason[tr] == 2).sum() / k,
        expired_rate=(reason[tr] == 0).sum() / k,
        called_away_rate=o['called_away'][tr].sum() / k,
        liquidated_rate=o['liquidated'][tr].sum() / k,
        forced_liquidation_share=o['liquidated'][assigned].sum() / max(int(assigned.sum()), 1),
        repair_calls_per_assignment=o['repair_calls'][assigned].sum() / max(int(assigned.sum()), 1),
        mean_return_traded=mean(o['ret']),
        p05_return_traded=float(np.percentile(o['ret'][tr], 5)) if tr.any() else 0.0,
        mean_days_traded=mean(o['days']),
        roc_annualized=mean(o['ret']) * 365 / max(mean(o['days']), 1),
        premium_pnl_per_traded_usd=mean(o['premium']),
        stock_pnl_per_traded_usd=mean(o['stock']),
    )


def equity_stats(eq, years, period_days):
    """eq: (accounts, periods) equity after each period from a start of 1. Equity <= 0 scores a -100% CAGR, never NaN."""
    full = np.concatenate([np.ones((len(eq), 1)), eq], axis=1)
    final = full[:, -1]
    cagr = np.where(final > 0, np.maximum(final, 1e-300) ** (1 / years) - 1, -1.0)
    mdd = np.clip(1 - full / np.maximum.accumulate(full, axis=1), 0, 1).max(axis=1)
    prev = full[:, :-1]
    r = np.where(prev > 0, full[:, 1:] / np.where(prev > 0, prev, 1) - 1, 0.0)
    sd = r.std(axis=1)
    sharpe = np.where(sd > 0, r.mean(axis=1) / np.where(sd > 0, sd, 1) * np.sqrt(365 / period_days), 0.0)
    usd_day = (final - 1) * START_USD / (years * 365)
    pct = lambda a, q: float(np.percentile(a, q))
    return dict(cagr_median=pct(cagr, 50), cagr_p10=pct(cagr, 10), cagr_p90=pct(cagr, 90),
                sharpe_median=pct(sharpe, 50), max_drawdown_median=pct(mdd, 50), max_drawdown_p90=pct(mdd, 90),
                ruin_rate=rate(full.min(axis=1) <= RUIN_FLOOR), period_win_rate=rate(r > 0),
                usd_per_day_median=pct(usd_day, 50), years_per_account=float(np.median(years)))


def account_stats(ret, days):
    """Each account compounds its cycles at full collateral. Drawdown and Sharpe are cycle-granular."""
    return equity_stats(np.cumprod(1 + ret, axis=1), days.sum(axis=1) / 365, days.mean(axis=1))


def summarize(o, accounts, slots, deltas, dtes):
    ret, days = o['ret'].reshape(accounts, slots), o['days'].reshape(accounts, slots)
    net = net_of_friction(ret, o['carry'].reshape(accounts, slots))
    acct_bucket = o['bucket'].reshape(accounts, slots)[:, 0]

    def stats(rows, accts):
        return {**cycle_stats(o, rows), **account_stats(ret[accts], days[accts]),
                'net': account_stats(net[accts], days[accts])}

    nd = len(dtes)
    return dict(
        overall=stats(np.ones(len(o['ret']), bool), np.ones(accounts, bool)),
        by_regime=[{'regime': r['name'], 'iv': r['iv'], **cycle_stats(o, o['regime'] == i)} for i, r in enumerate(REGIMES)],
        by_bucket=[dict(delta=deltas[b // nd], dte=dtes[b % nd], **stats(o['bucket'] == b, acct_bucket == b))
                   for b in range(len(deltas) * nd)],
    )


def sleeve_period(kind, S, v, sp, ivr):
    """One 30-day sleeve trade per account on index closes S (A, 30) from 100.

    Returns the return on the capital the trade ties up, whether it traded, and whether a stop or margin call hit.
    shortcut: fractional contracts and constant IV within the period; model IV crush if PMCC matters.
    """
    A, T = S.shape
    rows, s0, last = np.arange(A), np.full(A, 100.0), S[:, -1]
    tl = (T - np.arange(1, T + 1))[None, :] / 365
    live, V, sp2 = tl > 0, v[:, None], sp[:, None]
    always, never = np.ones(A, bool), np.zeros(A, bool)
    carry = RF * T / 365                                       # spread collateral and naked margin deposit sit in T-bills
    if kind == 'core':
        return last / 100 - 1, always, never
    K = strike_for_delta(s0, v, T, D1_P25)                     # 0.25 delta short put, 30 DTE
    ask = bid_ask(bs_price(S, K[:, None], V, tl, False), sp2)[1]
    m0 = bs_price(s0, K, v, T / 365, False)
    if kind == 'spread':                                       # long wing at 0.10 delta
        KW = strike_for_delta(s0, v, T, D1_P10)
        credit = bid_ask(m0, sp)[0] - bid_ask(bs_price(s0, KW, v, T / 365, False), sp)[1]
        cost = ask - bid_ask(bs_price(S, KW[:, None], V, tl, False), sp2)[0]
        stop = cost - credit[:, None] >= SPREAD_STOP * credit[:, None]
        hit, k = first_exit(((cost <= TAKE_PROFIT * credit[:, None]) | stop) & live)
        close = np.where(hit, cost[rows, k], np.maximum(K - last, 0) - np.maximum(KW - last, 0))
        ok = (ivr > SPREAD_IVR) & (credit > 0)
        g = (credit - close - FEE / 100 * (2 + 2 * hit)) / np.maximum(K - KW - credit, 1e-9)
        return np.where(ok, g, 0.0) + carry, ok, ok & hit & stop[rows, k]
    credit = bid_ask(m0, sp)[0]                                # naked: Reg-T margin, liquidated at the ask on a call
    req = lambda s, k_, pct: np.maximum(pct * s - np.maximum(s - k_, 0), REG_T[2] * k_)
    deposit = req(s0, K, REG_T[0])
    call = (deposit + credit)[:, None] - ask < req(S, K[:, None], REG_T[1])
    hit, k = first_exit(((ask <= TAKE_PROFIT * credit[:, None]) | call) & live)
    close = np.where(hit, ask[rows, k], np.maximum(K - last, 0))
    return (credit - close - FEE / 100 * (1 + hit)) / deposit + carry, credit > 0, hit & call[rows, k]


def pmcc_period(S, v, sp, st):
    """One 30-day PMCC period: a 0.25 delta 30 DTE short call against a 0.80 delta LEAPS held from 180 to 60 DTE
    (rebuilt early below 0.50 delta).

    st carries the long call between periods (strike and value per 100 of spot, periods held).
    Returns the period return on the long call's value at the period start.
    """
    A, T = S.shape
    rows, s0, last = np.arange(A), np.full(A, 100.0), S[:, -1]
    tl = (T - np.arange(1, T + 1))[None, :] / 365
    new = st['age'] == 0
    K_new = strike_for_delta(s0, v, LEAPS_DTE, D1_C80)
    st['K'] = np.where(new, K_new, st['K'])
    start = np.where(new, bid_ask(bs_price(s0, K_new, v, LEAPS_DTE / 365, True), sp)[1] + FEE / 100, st['value'])
    KS = strike_for_delta(s0, v, T, D1_C25)
    cr = bid_ask(bs_price(s0, KS, v, T / 365, True), sp)[0]
    ask = bid_ask(bs_price(S, KS[:, None], v[:, None], tl, True), sp[:, None])[1]
    hit, k = first_exit((ask <= TAKE_PROFIT * cr[:, None]) & (tl > 0))
    short = np.where(hit, ask[rows, k], np.maximum(last - KS, 0))
    left = LEAPS_DTE - SLEEVE_DAYS * (st['age'] + 1)            # long call DTE at the period end
    mid = bs_price(last, st['K'], v, left / 365, True)
    vt = v * np.sqrt(left / 365)
    roll = (left <= LEAPS_EXIT_DTE) | (norm_cdf((np.log(last / st['K']) + 0.5 * vt * vt) / vt) < LEAPS_MIN_DELTA)
    end = np.where(roll, bid_ask(mid, sp)[0] - FEE / 100, mid)  # spread paid only when the LEAPS is sold
    g = (end - start + cr - short - FEE / 100 * 2) / start
    scale = last / 100                                         # next period's path starts again at 100
    st['K'], st['value'], st['age'] = st['K'] / scale, end / scale, np.where(roll, 0, st['age'] + 1)
    return g, np.ones(A, bool), np.zeros(A, bool)


def sleeve_returns(kind, seed, reg):
    """Per-period sleeve returns (A, P) for index regimes reg (A, P)."""
    A, P = reg.shape
    rng = np.random.default_rng(seed)  # fresh per sleeve: every sleeve trades the same index paths (CRN)
    iv = IDX['iv'][reg] * np.exp(IV_NOISE * rng.standard_normal((A, P)) - 0.5 * IV_NOISE ** 2)
    ivr = iv_rank(iv)
    g, traded, event = np.zeros((A, P)), np.zeros((A, P), bool), np.zeros((A, P), bool)
    st = dict(K=np.zeros(A), value=np.zeros(A), age=np.zeros(A, int))
    for j in range(P):
        r, T = reg[:, j], SLEEVE_DAYS
        sh = rng.standard_normal((A, T)), rng.poisson(IDX['jumps'][r][:, None] / 365, (A, T)), rng.standard_normal((A, T))
        S = price_paths(np.full(A, 100.0), iv[:, j], r, IDX, *sh)
        g[:, j], traded[:, j], event[:, j] = (pmcc_period(S, iv[:, j], IDX['spread'][r], st) if kind == 'pmcc' else
                                              sleeve_period(kind, S, iv[:, j], IDX['spread'][r], ivr[:, j]))
    carry = RF * SLEEVE_DAYS / 365 if kind in ('spread', 'naked') else 0.0
    return g, traded, event, carry


def slots_done(t, days):
    """Per account, how many cycles have ended by each of `days` (t = cumulative cycle end days)."""
    return np.stack([np.searchsorted(row, days, side='right') for row in t])


def overlay(ret, days, k, g, f):
    """Total equity (A, P) on the 30-day grid when f of every winning Wheel cycle's profit moves into a sleeve earning g.

    k = slots_done at each grid day 0..P. Transfers wait in cash until the period ends.
    A sleeve loss beyond its own capital is taken from the Wheel; total equity never goes below 0.
    """
    A, P = g.shape
    w = np.cumprod(1 + ret - f * np.maximum(ret, 0), axis=1)
    w_full = np.concatenate([np.ones((A, 1)), w], axis=1)
    contrib = f * w_full[:, :-1] * np.maximum(ret, 0)
    period = np.minimum(np.ceil(np.cumsum(days, axis=1) / SLEEVE_DAYS).astype(int), P + 1)
    cin = np.zeros((A, P + 2))
    np.add.at(cin, (np.repeat(np.arange(A)[:, None], ret.shape[1], axis=1), period), contrib)
    w_at = np.take_along_axis(w_full, k[:, 1:], axis=1)
    s, V, total = np.ones(A), np.zeros(A), np.empty((A, P))
    for j in range(P):
        V = V * (1 + g[:, j]) + s * cin[:, j + 1]
        s = np.where(V < 0, s * np.clip(1 + V / np.maximum(s * w_at[:, j], 1e-300), 0, None), s)
        V = np.maximum(V, 0)
        total[:, j] = s * w_at[:, j] + V
    return total, V / np.maximum(total[:, -1], 1e-300)


def run_sleeves(o, accounts, slots, seed):
    ret, days = o['ret'].reshape(accounts, slots), o['days'].reshape(accounts, slots)
    t = np.cumsum(days, axis=1)
    P = int(t[:, -1].min() // SLEEVE_DAYS)
    k = slots_done(t, SLEEVE_DAYS * np.arange(P + 1))
    reg = np.take_along_axis(o['regime'].reshape(accounts, slots), np.minimum(k[:, :-1], slots - 1), axis=1)
    years = P * SLEEVE_DAYS / 365
    net_ret = net_of_friction(ret, o['carry'].reshape(accounts, slots))
    rows = []

    def row(name, f, g, g_net, traded=None, event=None):
        raw, share = overlay(ret, days, k, g, f)
        net, _ = overlay(net_ret, days, k, g_net, f)
        r = dict(sleeve=name, allocation=f, **equity_stats(raw, years, SLEEVE_DAYS),
                 net=equity_stats(net, years, SLEEVE_DAYS), sleeve_share_of_final_equity_median=float(np.median(share)))
        if traded is not None:
            r.update(sleeve_trade_rate=rate(traded), sleeve_win_rate=rate(g[traded] > 0),
                     sleeve_stop_or_margin_call_rate=rate(event[traded]),
                     sleeve_mean_period_return=rate(g[traded]))
        rows.append(r)

    zero = np.zeros((accounts, P))
    row('1 Pure Wheel compounding', 0.0, zero, zero)
    for name, kind in SLEEVES:
        g, traded, event, carry = sleeve_returns(kind, seed, reg)
        for f in SLEEVE_ALLOC:
            row(name, f, g, g if kind == 'core' else net_of_friction(g, carry), traded, event)  # no option slippage on the ETF
    return dict(horizon_years=years, periods=P, rows=rows)


def rounded(x):
    if isinstance(x, (float, np.floating)):
        return round(float(x), 6)
    if isinstance(x, (bool, np.bool_)):
        return bool(x)
    if isinstance(x, (int, np.integer)):
        return int(x)
    if isinstance(x, dict):
        return {k: rounded(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [rounded(v) for v in x]
    return x


def check_wheel(o, spec):
    tr = o['traded']
    assert tr.any(), spec['label']
    assert np.isin(o['delta'], spec['deltas']).all() and np.isin(o['dte'], spec['dtes']).all()
    assert (o['delta'] <= MAX_ABS_DELTA).all() and (o['dte'] > 0).all() and (o['dte'] <= MAX_DTE).all()
    if spec['gate'] == 'yield':
        assert ((o['y30'][tr] >= YIELD_30D[0]) & (o['y30'][tr] <= YIELD_30D[1])).all(), '30-day yield gate'
    if spec['gate'] in ('ivr', 'ivr_band'):
        assert (o['ivr'][tr] >= IVR_MIN).all(), 'IVR gate'
    if spec['gate'] == 'ivr_band':
        assert (o['ivr'][tr] <= IVR_MAX).all(), 'IVR band gate'
    assert np.isfinite(o['ret']).all() and (o['ret'] > -1).all()
    assert np.allclose(o['ret'][~tr], o['carry'][~tr]) and (o['put_reason'][~tr] == -1).all(), 'idle cash earns T-bills only'
    if min(spec['dtes']) > MANAGE_DTE:
        assert (o['put_reason'][tr] == 3).any(), 'B4: 30-45 DTE puts can be assigned'
    assert not (o['called_away'] & o['liquidated']).any()
    assert ((o['put_reason'] == 3) == (o['called_away'] | o['liquidated'])).all(), 'every assignment ends called away or sold'


def self_test():
    S, K, iv, t = np.array([100.0, 80.0]), np.array([95.0, 90.0]), np.array([0.5, 1.0]), np.array([30 / 365, 7 / 365])
    c, p = bs_price(S, K, iv, t, True), bs_price(S, K, iv, t, False)
    assert np.allclose(c - p, S - K, atol=1e-6), 'put-call parity'
    assert abs(norm_cdf(np.array([1.96]))[0] - 0.9750021) < 1e-6
    for i, d in enumerate(DELTAS):
        k = strike_for_delta(np.array([100.0]), np.array([0.6]), np.array([30.0]), D1_PUT[i])
        v = 0.6 * math.sqrt(30 / 365)
        assert abs(norm_cdf((np.log(100 / k) + v * v / 2) / v)[0] - 1 + d) < 1e-6, 'put strike hits target delta'
    assert (iv_rank(np.array([[1.0, 2.0, 3.0, 2.0]]), 3) == [[0, 100, 100, 0]]).all(), 'IV rank'

    regimes = []
    for spec in GATES.values():
        for repair in (False, True):
            o, A, K = simulate(3000, 100, 1, spec['gate'], spec['deltas'], spec['dtes'], repair, 1000)
            check_wheel(o, spec)
            assert repair or not o['repair_calls'].any()
            summarize(o, A, K, spec['deltas'], spec['dtes'])
            regimes.append(o['regime'])
    assert all((r == regimes[0]).all() for r in regimes), 'CRN: identical regimes in every run'

    s = equity_stats(np.array([[0.5, 0.0, 0.0], [1.1, 1.2, 1.3]]), np.array([1.0, 1.0]), 30)
    assert all(np.isfinite(v) for v in s.values()) and s['ruin_rate'] == 0.5 and s['cagr_p10'] < -0.8, 'ruin clamps to -100%'

    ret, days = np.array([[0.1, -0.05, 0.02], [0.0, 0.03, 0.01]]), np.full((2, 3), 30.0)
    k = slots_done(np.cumsum(days, axis=1), 30 * np.arange(4))
    total, _ = overlay(ret, days, k, np.zeros((2, 3)), 0.0)
    assert np.allclose(total, np.cumprod(1 + ret, axis=1)), 'no transfer = pure Wheel'
    total, _ = overlay(ret, days, k, np.full((2, 3), -3.0), 0.5)
    assert np.isfinite(total).all() and (total >= 0).all() and total[0, -1] < np.prod(1 + ret[0]), 'sleeve loss hits Wheel'

    reg = np.random.default_rng(2).integers(0, 4, (50, 14))
    for _, kind in SLEEVES:
        g, traded, _, carry = sleeve_returns(kind, 3, reg)
        assert np.isfinite(g).all() and np.allclose(g[~traded], carry), kind
        assert (sleeve_returns(kind, 3, reg)[0] == g).all(), 'fresh rng per sleeve is reproducible'
        assert g.min() > -3 and g.max() < 10, f'{kind}: sleeve period return out of a sane range'
    print('self-test ok')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--cycles', type=int, default=1_000_000, help='cycles per gate run')
    ap.add_argument('--accounts', type=int, default=4000, help='must divide by 25, 4 and 2')
    ap.add_argument('--seed', type=int, default=20261212)
    ap.add_argument('--chunk', type=int, default=50_000)
    ap.add_argument('--out', type=Path, default=ROOT / 'data' / 'backtest-summary.json')
    ap.add_argument('--self-test', action='store_true')
    a = ap.parse_args()
    if a.self_test:
        return self_test()
    start = time.perf_counter()
    gates, sleeves = [], {}
    for key, spec in GATES.items():
        for repair in (False, True):
            o, A, K = simulate(a.cycles, a.accounts, a.seed, spec['gate'], spec['deltas'], spec['dtes'], repair, a.chunk)
            s = summarize(o, A, K, spec['deltas'], spec['dtes'])
            gates.append(dict(key=key, label=spec['label'], repair=repair, **s))
            ov = s['overall']
            print(f"{key:14} repair={repair!s:5} CAGR {ov['cagr_median']:+.2%} net {ov['net']['cagr_median']:+.2%} "
                  f"Sharpe {ov['sharpe_median']:+.2f} liq/assigned {ov['forced_liquidation_share']:.1%} "
                  f"[{time.perf_counter() - start:.0f}s]", flush=True)
            if repair:
                sleeves[key] = run_sleeves(o, A, K, a.seed)
            del o
    ranked = sorted(((k, r) for k, v in sleeves.items() for r in v['rows'] if r['net']['cagr_median'] > 0),
                    key=lambda kr: kr[1]['net']['cagr_median'], reverse=True)
    ranking = [dict(gate=k, sleeve=r['sleeve'], allocation=r['allocation'], net_cagr_median=r['net']['cagr_median'],
                    cagr_median=r['cagr_median'], ruin_rate=r['ruin_rate']) for k, r in ranked]
    by = {(g['key'], g['repair']): g['overall'] for g in gates}
    b2 = [dict(gate=k, forced_liquidation_share=by[k, False]['forced_liquidation_share'],
               forced_liquidation_share_repair=by[k, True]['forced_liquidation_share'],
               reduction_pts=by[k, False]['forced_liquidation_share'] - by[k, True]['forced_liquidation_share'],
               called_away_share=by[k, False]['called_away_rate'] / max(by[k, False]['assignment_rate'], 1e-9),
               called_away_share_repair=by[k, True]['called_away_rate'] / max(by[k, True]['assignment_rate'], 1e-9),
               cagr_median=by[k, False]['cagr_median'], cagr_median_repair=by[k, True]['cagr_median'])
          for k in GATES]
    summary = dict(
        model='Monte Carlo Wheel, regime-switching jump diffusion; assumptions, not historical data',
        cycles_per_run=A * K, gate_runs=len(gates), accounts=A, cycles_per_account=K, seed=a.seed,
        runtime_seconds=round(time.perf_counter() - start, 1),
        invariants=dict(max_abs_delta=MAX_ABS_DELTA, dte_window=[1, MAX_DTE], yield_30d_target=list(YIELD_30D),
                        take_profit=TAKE_PROFIT, manage_dte=MANAGE_DTE,
                        call_strike_floor='original share cost basis (put strike); repair runs use strike minus net premium'),
        assumptions=dict(regimes=list(REGIMES), index_regimes=list(INDEX_REGIMES), transition_per_cycle=TRANSITION.tolist(),
                         iv_noise=IV_NOISE, ivr_min=IVR_MIN, ivr_max_band=IVR_MAX, risk_free=RF,
                         manage_21dte='close only out-of-the-money options; in-the-money ones run to expiry', ivr_window=IVR_WINDOW, fee_per_contract_leg=FEE,
                         min_spread=MIN_SPREAD, max_covered_call_rounds=MAX_CC_ROUNDS,
                         friction='net = 20% off every winning cycle or period trading return (option P&L only for sleeves; T-bill interest untouched), losses whole',
                         ruin=f'total equity at or below {RUIN_FLOOR:.0%} of start at any point; equity <= 0 scores CAGR -100%',
                         crn='np.random.default_rng(seed) per gate run and per sleeve; shocks drawn for every row on every leg',
                         sleeves=dict(allocation_of_winning_cycle_profit=list(SLEEVE_ALLOC), period_days=SLEEVE_DAYS,
                                      spread='25/10 delta bull put, 30 DTE, IVR > 40, 50% TP, stop at 200% loss of credit',
                                      pmcc='0.80 delta 180 DTE long call held to 60 DTE (rebuilt early below 0.50 delta) + monthly 0.25 delta 30 DTE short call',
                                      wheel_base='repair=true run of each gate',
                                      naked='25 delta 30 DTE short put on Reg-T margin (20% / 15% maint / 10% floor), liquidated at the ask',
                                      sizing='fractional contracts, full sleeve capital each period'),
                         sharpe='period returns, rf = 0, annualized by mean period length',
                         drawdown='period-granular (between cycles or 30-day periods, not intraday)',
                         not_modeled=['early assignment', 'IV change within a cycle', 'dividends',
                                      'strike grid rounding', 'stock spread on liquidation', 'taxes', 'rolling ITM puts',
                                      'interest on sleeve transfers waiting for the next period',
                                      'index vs Wheel stock correlation beyond the shared regime']),
        gate_comparison=gates, b2_repair=b2, sleeves=sleeves, sleeve_ranking_net_profitable=ranking,
    )
    a.out.parent.mkdir(parents=True, exist_ok=True)
    a.out.write_text(json.dumps(rounded(summary), indent=2) + '\n')
    print(f"{len(gates)} gate runs x {A * K:,} cycles + sleeves in {summary['runtime_seconds']}s -> {a.out}")


if __name__ == '__main__':
    main()
