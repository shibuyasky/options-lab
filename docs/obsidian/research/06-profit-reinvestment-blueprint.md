# Wheel profit reinvestment and allocation blueprint
14 December 2026 · Paper research · [[02-wheel-backtest-results]] · [[04-strategy-expansion-memo]]

**Default to A, the cash sweep, for Paper.** Across 2,000 matched ten-year paths its median whole-account CAGR was 4.138%, 0.222 percentage points below an all-bills account. Median ending equity was $150,001 versus $153,229. No Wheel allocation beat the benchmark on median CAGR. A led B20 by only 1.2 basis points. That margin is too small to establish superiority beyond this model. Keep the alternatives available as experiments.

## What was measured

[The Federal Reserve’s three-month constant maturity series](https://fred.stlouisfed.org/graph/?graph_id=577974) reported 4.36% for Dec 10. This experiment fixes it as an effective annual cash return for ten years. It is a scenario, not a Dec 14 auction print or a guaranteed reinvestment rate. Cash earns monthly carry even when pledged. A real broker may pay less.

The original expansion memo flags a 5–10% yield trap. The newer calibrated backtest changed the entry rule to IV Rank 30–70 and measured 2.19% median net CAGR on a different exposure and horizon. This experiment uses the latter gate for all core trades and only transfers **new net closed-cycle gains**. It does not multiply account equity by an arbitrary sleeve weight.

### Whole-account results

All returns and drawdowns are percentages. P5 is the 100th lowest ten-year CAGR. MDD is peak-to-trough drawdown at monthly marks, shown as median / 95th percentile / worst observed. Ruin means ever reaching ≤10% of starting equity. Efficiency is the median annualized ratio of monthly excess return over carry to monthly volatility, with no adjustment for autocorrelation.

|Plan|Median CAGR|P5 CAGR|MDD med / p95 / worst|Ruin|Efficiency|Median end USD|Beat A on matched paths|
|---|---:|---:|---|---:|---:|---:|---:|
|Bills only|4.360|4.360|0 / 0 / 0|0|undefined|153,229|—|
|A · cash sweep|4.138|−0.693|14.13 / 35.63 / 85.96|0|0.001|150,001|—|
|B · ETF 20%|4.126|−0.814|14.92 / 36.44 / 86.71|0|0.003|149,828|45.55%|
|B · ETF 30%|4.096|−0.847|15.33 / 37.53 / 87.08|0|0.006|149,395|45.55%|
|B · ETF 50%|4.072|−0.921|16.07 / 38.55 / 87.82|0|0.002|149,047|45.55%|
|C · always available, 10% cap|3.017|−1.655|25.56 / 47.18 / 90.32|0.05%|−0.081|134,615|24.50%|
|C · always available, 2% control|4.025|−1.081|16.78 / 40.36 / 90.30|0.05%|0.000|148,385|46.25%|
|C · guarded, 2% cap|3.942|−0.983|15.42 / 38.10 / 87.53|0|−0.017|147,196|34.40%|
|D · 50/30/20 guarded|3.966|−0.983|16.02 / 38.13 / 87.72|0|−0.011|147,537|36.45%|

Zero ruin means no observed breach in 2,000 paths. One breach is 0.05%. Intramonth losses and liquidity calls are invisible at these marks. B30 has the highest measured efficiency but the magnitude is near zero. Do not optimize sliders on that distinction.

## B1 under the microscope

Of 309,002 unassigned slot opportunities, the diagnostic 30-day 0.25-delta bid/strike yield band admitted 0/106,169 calm, 4/122,948 normal, 6,173/63,585 elevated and **13,996/16,300 crisis** slots. That makes 69.38% of the yield hits crisis observations. This is a diagnostic screen on the same available slots, not a separately traded yield portfolio. Actual IVR-band entries after affordability were 15,901, 47,626, 25,787 and 3,041 respectively. Only 3.29% of entries were in crisis.

Across 13,471 crisis account-months out of 240,000, the additional credit spread sells correlated downside. Each entry below counts one funded month regardless of contract count. The last column counts whole-account months losing at least 5%.

|Plan|Spread months|In crisis|Overlap with assigned shares|Overlap above 20% utilization|Mean account return in crisis|Loss ≥5% in crisis|
|---|---:|---:|---:|---:|---:|---:|
|A|0|0|0|0|−0.155%|1,405|
|B20|0|0|0|0|−0.207%|1,530|
|B30|0|0|0|0|−0.233%|1,591|
|B50|0|0|0|0|−0.285%|1,740|
|C naive 10%|133,448|6,342|68,695|18,436|−0.603%|2,392|
|C control 2%|192,309|10,386|104,885|32,424|−0.337%|1,673|
|C guarded|60,404|9,338|26,712|0|−0.323%|1,672|
|D|43,695|5,492|18,866|0|−0.312%|1,760|

The guard requires known index IVR ≥50, aggregate max loss ≤2% of starting-month net liquidity and assigned market value ≤20% of that liquidity. **IVR ≥50 alone is not crisis protection.** Crisis comprised 15.46% of guarded spread months against 5.40% in the 2% ungated control. Smaller sizing preserved funding for more months than the naive 10% version. Aggregate crisis spread losses across all paths were $9.17m naive, $3.10m capped only, $2.79m guarded and $1.43m hybrid. The guard reduced extreme drawdown relative to sizing alone but also reduced median CAGR by 8.3 bp. Its IV and assignment conditions were tested together. No independent causal effect can be assigned to either one.

## Model and limits

- Python 3.11 standard library, seed 20261214. The installed interpreter lacked NumPy. The replay below parses the regime tables in `scripts/backtest/wheel_sim.py` without executing its CLI. It adapts the jump compensator, delta strikes, zero-rate Black–Scholes premiums, spread friction, $0.65 per opening leg, 20% haircut on profitable outcomes, and 12-round repair ceiling. No writes.
- $100,000, two independent Wheel slots sharing an index shock with loading 0.65 and common regime. Each flat slot resets to $250 spot, one 100-share contract. A one-year warmup supplies monthly IV ranks. One month approximates 30 DTE. The IVR here uses 12 prior monthly observations and differs from app daily IV30. Both slots require available cash across every matched plan. This conservative coupling keeps trades comparable but can sideline a better-funded plan. Adding the 2% control left the original seven outcomes unchanged at displayed precision.
- Puts are funded at strike. Assignment converts cash into marked shares. Calls use at least assignment strike. After 12 rounds remaining shares are liquidated. Premium enters cash immediately but is ineligible for transfer until the complete cycle closes. The running realized high-water mark forces loss recovery. No fresh sweep from principal, stock marks or unclosed rolls.
- ETF buys are fractional, subject to a $50k core cushion. Spreads use whole synthetic contracts on an index reset to 100 each period, short 0.25 and long 0.10 delta, bid less ask. A profit-funded risk bucket retains spread P&L. Fund only from free cash after core collateral. The same dollars can earn assumed carry while reserved but cannot fund ETF purchases simultaneously. The 10% naive ceiling follows the memo. Guarded versions use 2%. Unfunded amounts stay liquid.
- Deliberate departures from the daily simulator include monthly settlement, no intramonth 50% exits, no spread stops or 21-DTE rolls, no dividends, taxes, early exercise, pin risk or explicit ETF trading costs. Index, strikes and paths are synthetic. A normalized $100 spread permits smaller lots than many real ETFs. This is a policy stress test, not an estimate of future SPY returns. Recheck with recorded chains, actual widths and daily marks before considering any larger scope.

## Build specification for Paper and Wheel Ledger

### Interaction

1. Add **Profit allocation** below buying power in Paper and a linked per-cycle drawer in Wheel Ledger. Default A. Show gross premiums, closing debits, fees, realized share gains/losses, prior losses to recover, eligible profit, previously allocated, pending and free cash. Show collateral released separately.
2. Three keyboard-operable percentage inputs plus linked sliders for bills, index and spreads. Presets A, B20/30/50, C guarded and D. Require integer values totaling 100. Show preview dollar amounts and policy version. Residual cents go to bills. Disable saving on invalid totals, unknown equity or stale marks. Never rebalance historical lots by changing a target.
3. A status badge reads **Crisis Magnet · overlapping downside** whenever a core short put or assigned stock coexists with open or proposed put spreads. Show both exposures, same-name overlap, aggregate max loss, net liquidity, utilization and combined −10/−20% scenarios. Amber on overlap, red and blocked on a failed guard. No color-only signal. Display observed IVR, history days, source and as-of. Unknown IVR parks the spread amount in cash.
4. Preview → confirm paper allocation → immutable receipt. No live routes. On mobile use a single column and expandable breakdown. Explain that an ETF target is a purchase and a spread target is a maximum-loss budget. Show carry as an assumption with date. Never credit hypothetical interest twice.

### Event and accounting contract

|Entity|Required fields and invariants|
|---|---|
|Policy|paperAccountId, version, effectiveAt, billsBps, indexBps, spreadBps, indexSymbol, minIvr 50, maxLossBps 200, assignmentStopBps 2000, carryBps 436, carryAsOf. Sum 10,000.|
|Cycle|cycleId, openingTradeId, linked roll ids, FIFO lot ids, settledAt, premiumCents, debitCents, feesCents, realizedStockCents, state. A rolled replacement shares the cycle.|
|Allocation event|eventId, accountId, sourceSettlementId, cycleId, policyVersion, occurredAt, type, signedCents, bucket, reversalOf. Unique account + settlement + bucket + event type. Use integer cents.|
|Risk snapshot|quoteTime, source, netLiqCents, assignedValueCents, openMaxLossCents, freeCashCents, ivRank, ivHistoryDays, gateCodes, candidateLegIds, expiresAt. Reject stale snapshots on confirm.|

Compute cumulative net realized cycle P&L from immutable settlements. New eligible amount = max(0, cumulative − prior realized high-water). If the ledger already reports net P&L, never add its premium components again. Hold a pending entitlement when free cash is insufficient. Record the watermark and entitlement together once. On correction append compensating events and rebuild in event order. Cash bucket tags are earmarks, not additional assets. Reconcile cash + marked holdings + marked derivatives to net liquidity before and after every transfer.

**Example from [[07-autonomous-paper-bot-report]].** A $263 net roll credit includes a new open obligation. It creates no immediate allocation. After −$18 of closed put losses and +$1,320 from the completed NVDA cycle, the eligible increase from a zero watermark is $1,302. D assigns $651 cash, $390.60 index and $260.40 spread budget. If a spread risks $300, zero contracts fit. Leave $260.40 parked and show $39.60 shortfall.

### Integration and release tests

- Consume successful `public/paperLedger.js` close and assignment events only after atomic validation. Reconcile replacement links and covered lots. Read `public/portfolioImpact.js` on one consistent mark set. No mutation in a preview or failed confirmation.
- In `src/services/autopilot.ts:212–228` reuse the bull-put-spread proposal shape, standard-leg checks, credit, buying power and IV gate. Current chooser uses the nearest lower strike, whereas this simulation uses a 0.10-delta wing. Surface that choice and replay both in `wheel_sim.py` before comparing outcomes. The existing single-trade capital check needs aggregate open risk, pending reservations and fees. Compute remaining risk = max(0, floor(0.02 × netLiq) − committed max loss). Size = floor(min(bucket, remaining risk, available cash) / positive fee-inclusive loss per contract). Never borrow from Wheel collateral.
- Halt new risk above 20% assigned value, or when IVR, price, equity or coverage is missing. Recheck simultaneously staged trades atomically. Existing risk remains visible with a review action. No automatic liquidation. Store specific rejection codes and next eligible evaluation time.
- Test replay idempotency, duplicate settlement, two concurrent proposals, fractional cents, loss carryforward, roll debit, assignment without sale, partial FIFO release, a zero-equity freeze, IVR 49.99/50, utilization 20%/20.01%, exact 2% headroom and one cent over. Verify both widths, screen-reader labels, cash conservation and exportable journal links.

<details>
<summary>Reproducible Python experiment, including the matched sizing control</summary>

Run from the repository root with Python 3.11 and the audited simulator constants. Printed rows contain plan tuple, median/P5 CAGR, median/P95/worst drawdown, ruin, efficiency, median ending value, probability of beating A, then spread months, crisis months traded, assigned overlap, total and crisis P&L, crisis risk, above-threshold overlap, total risk, crisis months, summed crisis returns, losing months and losses of at least 5% in crisis.

```python
import math as m, random as r, statistics as st, ast
from pathlib import Path
r.seed(20261214)
code=Path("scripts/backtest/wheel_sim.py").read_text(encoding="utf8")
env={"np":type("Array",(),{"array":staticmethod(list)})}
for node in ast.parse(code).body:
 if isinstance(node,ast.Assign) and getattr(node.targets[0],"id","") in ("REGIMES","INDEX_REGIMES","TRANSITION"):
  exec(compile(ast.Module([node],type_ignores=[]),"params","exec"),env)
W,I,T=[env[k] for k in ("REGIMES","INDEX_REGIMES","TRANSITION")]
N=2000; years=10; b=1.0436**(1/12)-1
def shock(p,v,z):
 l=p['jumps']; j=p['jump_mu']; h=p['jump_sd']; u=v*p['rv_ratio']
 x=(p['mu']-.5*u*u-l*m.expm1(j+h*h/2))/12+u*z/m.sqrt(12)
 a=r.random()
 while a>m.exp(-l/12):
  x+=r.gauss(j,h); a*=r.random()
 return m.exp(x)
def rank(v,h):
 q=100*(v-min(h))/(max(h)-min(h)) if len(h)==12 else -1
 h[:]=h[-11:]+[v]
 return min(q,100)
def option(s,v,d,sp,call=False,basis=0,buy=False):
 t=v/m.sqrt(12); k=max(basis,s*m.exp((-d if not call else d)*t+t*t/2))
 a=m.log(s/k)/t+t/2
 n=st.NormalDist().cdf
 mid=s*n(a)-k*n(a-t)
 if not call:mid+=k-s
 return k,max(0,mid+(1 if buy else -1)*max(.025,sp*mid/2))
plans=[(0,0,0),(.2,0,0),(.3,0,0),(.5,0,0),(0,1,0),(0,1,1),(.3,.2,1),(0,1,2)]
results=[[] for p in plans]; stats=[[0]*12 for p in plans]; yg=[0]*4;regimes=[0]*4;opened=[0]*4
for path in range(N):
 g=1; idx=[];hist=[[],[]]; lots=[None,None]; income=high=0
 # cash, index, spread budget, peak, drawdown, ruin, last equity, returns
 books=[[100000,0,0,100000,0,False,100000,[]] for p in plans]
 for t in range(-12,12*years):
  g=r.choices(range(4),T[g])[0]; w=W[g];i=I[g]; z=r.gauss(0,1)
  v=i['iv']*m.exp(.15*r.gauss(0,1)); ir=rank(v,idx)
  etf=shock(i,v,z)
  k,p=option(100,v,.67449,i['spread']);l,q=option(100,v,1.28155,i['spread'],buy=True)
  credit=(p-q)*100-1.30; risk=(k-l)*100-credit
  pnl=credit-100*min(k-l,max(0,k-100*etf))
  if pnl>0:pnl*=.8
  flows=real=stock=assigned=reserve=0
  for j in range(2):
   vol=w['iv']*m.exp(.15*r.gauss(0,1));wr=rank(vol,hist[j])
   move=shock(w,vol,.65*z+m.sqrt(1-.65**2)*r.gauss(0,1))
   if t<0:continue
   lot=lots[j];s,basis,prem,age=lot or (250,0,0,0)
   if lot:assigned+=100*s
   else:
    regimes[g]+=1
    ky,py=option(250,vol,.67449,w['spread']);yg[g]+=.05<=py/ky<=.1
    if not 30<=wr<=70 or min(book[0] for book in books)<reserve+25000:continue
    opened[g]+=1
   strike,pr=option(s,vol,.67449,w['spread'],bool(lot),basis)
   net=max(0,pr*100-.65);flows+=net;prem+=net;end=s*move
   if not lot:
    reserve+=strike*100
    if end<strike:
     flows-=strike*100;lots[j]=(end,strike,prem,0);stock+=100*end;continue
    profit=prem
   elif (end>=strike and net>0) or age==11:
    sale=strike if end>=strike and net>0 else end
    flows+=100*sale;profit=prem+100*(sale-basis);lots[j]=None
   else:
    lots[j]=(end,basis,prem,age+1);stock+=100*end;continue
   fee=max(0,profit)*.20; flows-=fee;real+=profit-fee
  if t<0:continue
  income+=real;sweep=max(0,income-high);high=max(income,high)
  for j,(a,c,guard) in enumerate(plans):
   cash,fund,budget,peak,dd,ruin,last,rets=books[j];count=stats[j]
   avail=min(budget,max(0,cash-reserve),last*(.02 if guard else .10))
   ok=guard!=1 or (ir>=50 and assigned<=.20*last)
   size=int(avail/risk) if ok and credit>0 and risk>0 else 0
   gain=size*pnl
   if size:
    count[0]+=1; count[1]+=g==3;count[2]+=assigned>0
    count[3]+=gain;count[4]+=gain*(g==3);count[5]+=risk*size*(g==3)
    count[6]+=assigned>.2*last;count[7]+=risk*size
   cash+=max(0,cash)*b+flows+gain;fund*=etf
   budget=max(0,budget+gain+c*sweep)
   transfer=min(a*sweep,max(0,cash-budget-50000))
   cash-=transfer;fund+=transfer
   equity=cash+fund+stock
   assert (reserve+size*risk<=books[j][0]+.01) and cash>=0 and equity>0
   if g==3:
    count[8]+=1;count[9]+=equity/last-1;count[10]+=equity<last;count[11]+=equity/last-1<=-.05
   rets.append(equity/last-1);peak=max(peak,equity)
   books[j]=[cash,fund,budget,peak,max(dd,1-equity/peak),ruin or equity<=10000,equity,rets]
 for j,(_,fund,_,_,dd,ruin,last,rets) in enumerate(books):
  results[j].append(((last/100000)**.1-1,dd,ruin,(st.mean(rets)-b)*m.sqrt(12)/st.pstdev(rets) if st.pstdev(rets)>1e-9 else 0,last))
print(regimes,opened,yg)
for j,x in enumerate(results):
 cg,dd,ru,sh,end=zip(*x);base=results[0]
 print(plans[j],*[round(v,5) for v in [st.median(cg),sorted(cg)[99],st.median(dd),sorted(dd)[1899],max(dd),st.mean(ru),st.median(sh),st.median(end),st.mean(u[4]>v[4] for u,v in zip(x,base))]],*[round(v,2) for v in stats[j]])

```
</details>
