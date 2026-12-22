# Intraday Preview QA and browser audit
14 December 2026 · America/New_York · feat/astra-6-3-revamp

**Production gate on hold.** The public tape worked for six of seven requested symbols. Neither health probe produced a usable INTC chain. Option-quote polling on the deployment was returning 503s. A fresh underlying alone cannot establish option eligibility.

## Evidence boundary

Read-only requests to [Preview](https://options-lab-phase2-kevinmontoya459-5762.vercel.app) via the authenticated Vercel fetch tool. Deployment seen in logs `dpl_BCPe8F9QmvrXt8ZojiVbaX2mHXke`. Vercel access did not confer an application identity. Remote source reviewed at 603cdd1 via Git objects. Local checkout f9c5ab2 was two commits behind. Radar and IV test modules were unchanged between them. Do not infer the Preview build SHA from the branch. No broker actions, persistent test fixtures, direct Redis writes or deployment.

### Live checks

| ET start | GET /api/ | HTTP | Elapsed incl. tool | Observation |
|---|---|---:|---:|---|
|13:59:28.631|health?probe=market|200|4,588 ms|3,541 symbols, public_fallback, database/RLS/encryption/SnapTrade checks OK|
|13:59:28.631|market/tape, seven symbols|200|2,018 ms|Yahoo Finance, explicitly delayed|
|13:59:59.984|market/tape, ten symbols|200|3,770 ms|9/10 returned, adding AAPL MSFT AMD|
|around 14:00|market/overview, ten symbols, includeClosed=true|401|2,177 ms|Application authentication required|
|around 14:00|market/chain?symbol=SPY&marketOnly=true|401|4,793 ms|Same boundary|
|14:01:46.882|health?probe=market|200|1,440 ms|Same universe and unavailable option source|

Both probes tested INTC expiring 18 Dec. **0 puts, 0 calls** quoted with reported delta, 0 verified standard contracts with timestamps. Provider null. No option age could be established. Health checks server availability, not authenticated broker readiness.

First tape receipt at 18:59:30.649 UTC. Age includes transit. All prices below are delayed equity observations.

|Symbol|Price USD|asOf UTC|Age s|
|---|---:|---|---:|
|SPY|703.09|18:59:29|1.649|
|QQQ|638.59|18:59:29|1.649|
|NVDA|125.955|18:59:29|1.649|
|OSCR|23.59|18:58:40|50.649|
|GEMI|1.145|18:59:26|4.649|
|BULL|3.705|18:59:21|9.649|
|BRK.B|—|missing|—|

At 14:01:11.141 a two-worker, ten-symbol single-name tape pass took **12.627 s**. SPY 1238, NVDA 1341, QQQ 2756, OSCR 1166, GEMI 2452, BULL 3120, BRK.B 4408, MSFT 1428, AAPL 4617, AMD 1582 ms. Ten HTTP 200s, nine prices, zero HTTP throttles. A paired BRK-B,BRK.B control took 2,544 ms and returned only BRK-B at $562.57 as of 19:01:45 UTC. These are tape timings, not chain timings.

**Deployment logs.** In the 18:59–19:01 UTC window, parsed request events showed 24 tape 200s, one health 200 (798.45 ms server time), the two app 401s and **20 option-quotes 503s plus two 429s**. These include concurrent traffic. The 503s took 15.51–21.02 ms. Do not diagnose vendor timeouts from them. Seven SSL-mode warnings appeared in the wider warning/error sample spanning 18:50:35–19:00:44 UTC. None in the two-minute slice. Review pg connection-string mode before upgrading and preserve certificate verification. Cboe, Nasdaq and Tradier per-provider attempt/timeout denominators were absent. Their timeout rates and authenticated live Radar latency remain **unmeasured**. Log anonymized provider, elapsed, deadline, outcome, retry and scan ID per attempt, separating cache hits.

## Controlled concurrency and freshness

20 symbols, two workers, one fresh chain each, 3 ms artificial delay, retryAfter 50 ms. In-memory scanRadar measured during market hours.

|Case|ms|Requests|Observed retry delay ms|Picks / limited|
|---|---:|---:|---|---|
|Clean|145.71|20|—|20 / 0|
|A once|238.16|21|62.90|20 / 0|
|J twice|279.21|21|62.66|19 / 1|
|Both|361.80|22|63.15 and 63.37|19 / 1|

All four returned 20 outcomes. Repeated **chain** throttling isolated J. Overview has a separate failure mode below.

**Daily IV.** The real market engine with a mocked Cboe feed and intercepted REST transport issued one EVAL per 10 quotes for 20261214, including `iv30:{daily}:SPY`. Same-day inputs 20 then 25 produced 0.20 then 0.25. A Dec 11 stamp generated ten empty write arguments. All three returned ten quotes, rank null without history. The targeted cold-engine history test passed including overwrite, pruning and fallback. See `src/services/ivHistory.ts:11–16`. This verifies command construction and fixture behavior, not actual hosted key contents or Lua execution. A direct write would violate the read-only guard.

**Robinhood.** Localhost 49176 responded to OPTIONS /chain with 204 for the exact Preview origin, Allow-Private-Network true, Allow-Methods POST, Allow-Headers Content-Type and X-Options-Session. The browser-bound session was unavailable to this runner. No attempt to obtain a user's binding. No live option timestamp sample. A successful preflight does not establish OAuth or browser permission.

**ETF edge.** Clock replay for Dec 14 returned open at 15:59, after at 16:00, 16:10 and 16:15 with last close 16:00. `src/services/robinhoodChain.ts:23–32,60` accepts ages 0–120,000 ms relative to that close in review mode. A 16:05 update has negative age and is rejected, even if a class still trades. `public/components/optionMath.js:27–32` also assumes the equity close. Use a class/expiry calendar and independent underlying and option session checks. Fail closed on uncertain pairings. [Cboe session reference](https://www.cboe.com/document/tech-spec/document/technical-specifications/equity-options-extended-trading-hours-faq). This was clock replay, not a post-close live observation.

## Prioritized code findings

|Priority and location|Reproduction and consequence|Smallest corrective change|
|---|---|---|
|High · paper only · public/paperDesk.js:27–37, public/contractReview.js:116–119|checkPaper accepted a reported lastClose row with January 2025 stamps and freshUntil 0 at Dec 14 2026 10:00 ET. The review timer skips it. A staged close can survive reopening.|At confirm require a closed session, the latest valid close and timestamps within its allowed window. Expire the drawer at reopen.|
|High · public/components/optionStrategyLab.js:433–442,466–471,516–520, wheelRadar.js:72–83, wheelSearch.js:98–102|Code path under two overview 429s swallows the retry failure, passes an empty map and starts a new cooldown context. A qualifying live chain can rank as IV unknown. Genuine missing history should remain eligible with a warning.|Carry per-symbol limited status into ranking, skip those requests and share the server deadline across phases.|
|Medium · src/services/equityTape.ts:7–11,27–28, src/services/symbolSearch.ts:43, public/symbols.json|Directory uses BRK.B. Raw Yahoo query and strict symbol equality lose that row, reproduced above.|Translate supported share classes at the Yahoo boundary, validate the translated response, return the canonical ticker and disclose missing quotes.|
|Medium · public/portfolioImpact.js:24,38, public/paperLedger.js:18,26,122–126, public/paperManagement.js:12–16|Assign 100 at 100, sell a 125 call at 2, review 100 put at 2 with spot 120. At 108 the UI gives −800 relative to spot, but +1,200 relative to ledger equity still marked at 100. The denominator and shock use different marks.|Revalue shares and equity together or compute owned × (shocked price − ledger mark) and name the baseline.|
|Medium · public/portfolioImpact.js:45, public/paperDesk.js:36–37|100 shares already locked still yield no shares warning for another call, which the ledger rejects. In a separate test two unlocked lots at 94/134 with spot 100 block a 110 call in the desk while the ledger accepts one eligible lot.|Use the ledger’s eligible FIFO allocation for preview, warnings and submission. Check quantity throughout. Two 100 puts on $11k also pass the single-contract helper but fail recording, currently latent behind one-lot staging.|
|Low · public/tickerSuggest.js:13–19,199–213,226–229|A first directory 503 caches an empty array for the session, reproduced in memory. Inspection also shows late results can reopen a focused list after Escape.|Reject non-OK fetches to reset the cache. Invalidate both lookup callbacks on dismissal.|
|Low · public/components/optionStrategyLab.js:469, wheelRadar.js:31–34|Delay A behind B. Two no-picks display B,A because completion order becomes watchlist order. Reproduced in memory.|Carry the input ordinal into ranking.|

The review included the server score in `src/services/wheelScore.ts` and browser math and selection modules. No separate scoring arithmetic defect was confirmed. These probes do not certify full score parity. Release evidence still needs a signed-in provider run with timestamped option rows, per-provider telemetry and read-only confirmation of actual IV storage.
