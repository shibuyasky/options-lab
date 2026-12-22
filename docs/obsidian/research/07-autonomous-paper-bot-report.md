# Autonomous paper trader · execution and UX report

14 December 2026 · feat/astra-6-3-revamp at 603cdd1 · Playwright · 1440×900 and 390×844

**Ledger reconciliation passed. Quote consistency failed.** Both widths ended with $101,302 cash, $0 reserved, no shares or open positions and $1,302 realized. The same bot saw an immediate $66 discrepancy between a profit alert and a close ticket. Treat the alert as unreliable until both surfaces use the same quote basis.

## Scope and decision rule

The bot used in-memory assets from Git, the committed company directory, isolated local browser contexts and intercepted market fixtures. It ran the same checks on both viewports. No live broker session, real order, deployment or shared paper balance was used. Prices, option fills, company spots and clock changes are controlled scenarios. These outcomes test accounting and decisions. They do not measure strategy returns or execution quality.

Discovery and execution used separate resets. Discovery tested the highest-ranked candidate. Execution deliberately selected two different names to exercise assignment, concentration, roll and release. A two-name technology portfolio still has common market risk.

### Discovery results

|Check|Both widths|What the bot learned|
|---|---|---|
|Company search|PASS|Oscar selected OSCR at $23.56. Apple selected AAPL at $200. The directory was real and the spots were fixtures.|
|Wheel evaluation|PASS|OSCR had 3 Good contracts out of 294 across 6 expirations. AAPL had no qualifying put. The bot did not force a trade.|
|Paper Radar|PASS|OSCR, AAPL, NVDA, AMD, F and TSLA produced 4 setups. OSCR led.|
|Scan market|PASS with navigation issue|Most active, $100k buying power, price cap $1,000, 12 fixture names. Six setups in the first ten. The final two produced zero, replaced the first batch and hid Next.|
|Layout|PASS|0 px page and review-drawer horizontal overflow at both widths. No runtime or unexpected external request errors reported.|

**Why OSCR led.** The Dec 18 $23 put had four days remaining, a $0.19/$0.21 market and $19 credit. Return for the actual term was **0.83%**, compared with **6.20% normalized to 30 days**. The latter was useful for comparing maturities, not the cash earned here. Modeled delta −0.288, score 98, 10% spread relative to midpoint, volume 1,019 and open interest 6,414 supported the comparison. The High liquidity label describes model output. A $0.02 spread is still material on a $0.20 midpoint.

IV **43.3%** was implied volatility. The IV Rank badge required sign-in. The practice path used the yield gate and did not establish an IVR 30–70 pass. The bot could compare the simulated setup but would defer a decision requiring verified rank or reported Greeks.

A single lot reserved $2,300 (2.30% of starting capital), implied $22.81 net basis and left $97,719 free including the credit. The drawer showed 2.36% assigned concentration. The −10% and −20% scenarios showed −$160.60 and −$396.20, respectively. This was a preview, with no OSCR fill carried into the next run.

## Trading session

### Ticket evidence before confirmation

|Contract|Term / 30-day return|Spread / midpoint|Modeled volume / OI|Assigned concentration|−10% / −20% stress|
|---|---|---|---|---:|---|
|NVDA Dec 18 $153 put|0.68% / 5.10%|$0.04 / 3.77%|1,682 / 2,173|15.88%|−$908.50 / −$2,496|
|AMD Dec 18 $142 put|0.73% / 5.49%|$0.04 / 3.77%|1,105 / 1,953|14.66%|−$906.50 / −$2,372|
|NVDA $164 covered call|0.73% / 5.48%|$0.05 / 4.22%|1,461 / 1,674|0% if delivered|−$1,471.50 / −$3,059|

Both puts were four days from expiry and each paid $104. The bot used available collateral and separate issuer exposure before the normalized yield comparison. All three liquidity labels were High. Stress figures are UI outputs, not independent market valuations. [[05-live-market-qa-and-browser-audit]] explains a valuation baseline risk when stock marks diverge.

### Cash and journal reconciliation

All amounts in USD. Available equals cash less reserved puts. A covered call encumbers shares instead of extra cash. Balances agreed at both widths.

|Step and journal effect|Cash flow|Cash|Reserved|Available|Realized|Owned / locked|
|---|---:|---:|---:|---:|---:|---:|
|Reset|—|100,000|0|100,000|0|0 / 0|
|P-1 sell NVDA 153p|+104|100,104|15,300|84,804|0|0 / 0|
|P-2 sell AMD 142p|+104|100,208|29,500|70,708|0|0 / 0|
|Review alerts and cancel close|0|100,208|29,500|70,708|0|0 / 0|
|Roll P-2 → P-3 AMD Jan 15 $136 put|−108 + 371|100,471|28,900|71,571|−4|0 / 0|
|Assign P-1 at $153|−15,300|85,171|13,600|71,571|−4|100 / 0|
|Decline additional NVDA put|0|85,171|13,600|71,571|−4|100 / 0|
|P-4 sell NVDA $164 call|+116|85,287|13,600|71,687|−4|100 / 100|
|Close P-3|−385|84,902|0|84,902|−18|100 / 100|
|P-4 called away at $164|+16,400|101,302|0|101,302|1,302|0 / 0|

**Independent cross-check.** AMD realized (104 − 108) + (371 − 385) = −$18. NVDA realized (164 − 153) × 100 + 104 + 116 = $1,320. Final gain $1,302 equals the cash change. Assignment basis was $151.96 after the initial premium. Counting that premium again against the adjusted basis would overstate returns. The four journal entries ended Released. P-2 linked forward to P-3 and P-3 back to P-2. The roll released $600 of collateral and added $263 of cash, explaining the $863 rise in available funds.

### Alert, roll and allocation assertions

|Assertion|Result at both widths|Evidence|
|---|---|---|
|Hold cannot conceal a new profit signal|PASS|Hold AMD under the 21-day review rule with 4 DTE. Move spot $146.55 → $150.55, advance past the 61-second cache interval and scan. Ask $0.42 crossed the $0.52 half-credit target and surfaced.|
|Stale outranks profit|PASS|Advance three minutes. Both positions became stale and the previous profit recommendation disappeared.|
|Alert and immediate Close agree|**FAIL**|Separate unchanged-input branch described below. Cancel left balances unchanged.|
|Compare rolls and two-leg posting|PASS|Ten of 91 candidates initially. Show all revealed 91 and collapse restored ten. Restore original fixture spot before the lifecycle roll. One confirmation posted the buyback and replacement with reciprocal links. This successful exchange does not by itself prove rollback under every injected fault.|
|Concentration warning|PASS|After assignment another NVDA put indicated 31.54% concentration and −$2,497 / −$5,672 stress. The bot cancelled it. Impact included 200 prospective shares while the ticket showed the 100 incremental shares.|
|Covered call and dividend risk|PASS|At spot $158.75 the $164 call was out of the money and showed no R5 trigger. The main run locked all 100 shares once.|
|Positive R5 escalation|PASS, isolated module fixture|After holding the review alert, spot $168 and $4.10/$4.30 call quotes left $0.20 midpoint extrinsic value. A $1 dividend with Dec 16 ex-date raised R5 priority 1.|
|FIFO and release|PASS, isolated module fixture|Two NVDA lots assigned at $153 then $151. Cover used the first, leaving one available. Delivery credited $16,400 and realized $1,320. The remaining 100 shares had $149.96 basis. No second lot entered the main ledger.|

### Defect with the largest decision impact

**High · simulated pricing · public/paperManagement.js:139–148.** With AMD still at the raised fixture spot, the $142 put alert showed a $0.42 ask. Open Close immediately, without a clock jump or a changed market response. The ticket showed a $108 buyback instead of $42. The expected $62 gain became a $4 loss. This reproduced independently on desktop and mobile. No inconsistent fill was accepted.

The management loader supplies the original trade spot as referenceSpot. The alert had just been evaluated on a newer spot. Use the same timestamped reference for both, refresh when necessary and disclose any changed mark or lost target before allowing confirmation. A regression should assert that an unchanged quote produces the same debit in both surfaces and that a genuine change requires a new review.

## Ranked UX findings

|Rank|Most useful feature|Why it mattered|
|---:|---|---|
|1|Portfolio Impact|The 31.54% concentration and two stress levels stopped a redundant NVDA trade.|
|2|Linked two-leg roll|The ledger separated a positive cash flow from a realized loss and preserved its audit trail.|
|3|Needs Attention escalation|Holding the review reminder still allowed new profit, stale and dividend warnings to surface.|
|4|Term return beside 30-day yield|The bot could distinguish a $19 four-day premium from a 6.20% comparison rate.|
|5|Company search and capped roll comparison|Search resolved company names directly. Ten initial candidates kept 91 choices manageable on mobile.|

|Rank|Friction|Recommended change|
|---:|---|---|
|1|The management ticket changed a gain to a loss with unchanged inputs.|Share the mark and show the old and new spot, ask, timestamp and resulting P&L.|
|2|High liquidity looks authoritative while the modeling caveat sits in a collapsed section.|Put “Modeled” beside liquidity and show “IV Rank unknown · practice yield gate” beside the score.|
|3|A zero-result second market batch erased six earlier setups.|Retain prior results by batch, allow Back and revalidate age before reranking.|
|4|“21 DTE · Review now” appeared with four actual days remaining.|Show “4 DTE · inside 21-day review window” and the reason a held alert resurfaced.|
|5|The ticket described incremental shares while Impact aggregated them. Freed cash also lacked a realized-profit bucket.|Label added and total shares side by side. Separate collateral released, pending obligations and sweep-eligible net gains.|

**Would a reinvestment tracker change the next action?** Yes. The $863 buying-power increase on the roll was not a profit distribution. The bot would allocate $0 at that point, then classify $1,302 after settlement. Under [[06-profit-reinvestment-blueprint]] the default parks it in cash. The hybrid would earmark $260.40 for spreads but buy none when a single contract risks more. No allocation was executed.
