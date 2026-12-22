# QA coverage blueprint

- HEAD: `4966f685a0cf76ffc178b60e430aafa8c943f7b1` (2026-12-17 17:00:25 -0500), branch `feat/astra-6-3-revamp`.
- Read: 2026-12-19, from 11:32 EST. Astra was editing the same tree, so this describes HEAD plus uncommitted work, and some lines moved during the reading. Find a place by its quoted code, not its line number.
- Method: reading, plus small Node scripts in a scratch folder that imported pure functions from `public/`. No test, build, audit or browser was run. **The test blocks below have not been run.**
- Counts: **P0 3 · P1 9 · P2 6**. Two suspected product bugs are listed separately.

Short names: `audit` = `scripts/audit-site.mjs`, `agent` = `scripts/agents/paper-trader-agent.mjs`, `workspace` = `scripts/agents/workspace-check.mjs`.

"Fixture" means the real UI with synthetic API data. "Mock" means the UI state itself is injected. None of the checks in the matrix uses a live broker or live quotes.

## Coverage matrix

| Open check | What is asserted today | Kind | Gap | Can be automated? |
|---|---|---|---|---|
| Vault: USD net and cash | `audit:334-344` header net, collateral and free cash before and after a manual sync; `audit:508` account list | Fixture | The fixture totals disagree with each other (QA-03) | Fixture. Matching the broker's own screen needs a sign-in |
| Vault: failed sync | `audit:345-358`, `workspace` "Authorization disabled" | Fixture | None found | Done |
| Vault: live refresh and times | `audit:341-343`: `syncCount===1`, `dataset.stale==='true'`, `Broker 1d ago` | Fixture | Automatic refresh and the fresh state are never reached (QA-04) | Fixture |
| Review QA: Radar to Full Chain to ticket | Agent `batch()` goes Radar to drawer to confirm, with simulated quotes. `audit:1054-1130` fills a reported-quote covered call without Full chain | Fixture | No script or test clicks `Full chain` (QA-02) | Fixture for identity. Real quotes need an open market |
| Cockpit: alert priority | Unit `tests/paper-management.test.ts:13,65,130`. Agent `manageQueue` checks two stale alerts and Hold | Unit + fixture | Rendered order is untested (QA-05) | Fixture |
| Cockpit: exposure bar | None | None | QA-01 | Fixture |
| Cockpit: atomic roll and journal links | Agent `manageQueue`, put and call: cash, reserve, realized P&L, share lock, `Rolled · ... → P-n`. Unit `paper-management.test.ts:27,47,76,109`. Agent `faultChecks` adds quote drift and rollback on an injected ledger | Fixture + mock, `--local` only | Skipped in a hosted run (QA-09) | Done locally |
| Impact: term and 30-day return, concentration, put cash, stress | Nine tests in `tests/portfolio-impact.test.ts`. In the browser only "opens without overflow" (`audit:1024-1025`) and the 30-day half of one cell at 1440 (agent:202). In flight, the agent also checks for the text `Position −20%` | Unit real, UI none | Rendered numbers (QA-06) | Fixture |
| R-qa: roll drawer opens on a held call | Unit `tests/tableSort.test.ts` ~99-113 for the default. `audit:668` clicks the drawer open with no held call | Unit | Auto-open and the default are untested in the UI, and the default looks wrong (QA-07) | Fixture. Then one real synced call |
| Mobile 390 | `audit:196` overflow (allows 1 px), `audit:197-204` badge, agent real clicks at 390 | Fixture | Sheet position, covered buttons and badge text (QA-08) | Emulation. Touch needs a phone |
| M-qa: Market Snapshot dismiss | `audit:437-446` (synthetic events), `workspace` (real x, double-click and Esc) at both widths | Fixture | The "must not close" half is untested (QA-10) | Fixture |
| P-qa: open, roll, close, attention | Agent lifecycle and `manageQueue` | Fixture, simulated quotes | Findings do not fail the run (QA-09) | Done locally |
| T-qa: three tabs | `audit:949-952` direct `#paper`; `audit:983-986` and `workspace` hash changes; agent Option Chain to `#chain` | Fixture | Reload, arrow keys, two links (QA-11) | Fixture, then Preview sign-in |
| C-live: last-close fill | Unit `tests/paper-desk.test.ts:36,164`, `tests/wheel-search.test.ts:187` | Unit | No browser check (QA-12) | Fixture with a fixed clock. Real feed after hours |
| TV-qa | `audit:385-433` covers 1m, 5m, 15m, 1D, 1W | Fixture | QA-17 | Mostly fixture. Pinch needs a phone |
| Trade-live, Builder-live, FIGR-live, Scan-live, CC-live | Fixture versions at `audit:906-948`, `audit:795-905`, `audit:1054-1130`. Live cannot confirm: `audit:1093` | Fixture | Comparison with the real account | Needs sign-in, some an open market |
| J-qa | `tests/journal-auto.test.ts:96,164` cover the provisional row and its replacement. I read the test names, not the bodies | Unit | Real sync across two days | Needs sign-in |
| CC-setup, partial accounts and OPRA | Unit tests for cron auth and partial totals | Unit | Deployed configuration | Needs the owner |

Fill-quote, TV-live and IV-feed are not built yet. CC-hold, Scan-feed and B-decide are user decisions. B3 is research. None can be tested now.

## Ranked gaps

### P0

**QA-01 · The exposure bar has no assertion.** `public/paperManagement.js:289-293`
`const risk = account.net > 0 ? (account.value+account.reserved)/account.net : null;`
No script or test contains `Portfolio risk`. A wrong ratio, or a bar that disagrees with its label, ships unnoticed.
Fix: Block 1. Confidence: high.

**QA-02 · Radar to Full chain to ticket is never exercised.** `public/contractReview.js:236-241`, `public/components/optionStrategyLab.js:583`
`full.onclick = () => { if (selection.selectedContract !== r) return; dismiss(); inspect(r,basis); };`
Nothing proves that the chain leg and the reopened ticket are still the contract chosen in Radar. The fixture put also has no `deltaSource`, so Paper would refuse it (`checkPaper` needs `'reported'`).
Fix: Block 2. Confidence: high.

**QA-03 · The vault reconciliation cannot fail.** `scripts/audit-site.mjs:42,51,55,508`
The fixture accounts hold `netValue:6641.68` and `netValue:2820`, which add to $9,461.68. The fixture then reports `pulled?7315.50:6082` as the total, and line 508 expects all three numbers side by side. An app that shows a total unrelated to its accounts passes. The `· partial` label is also untested in the browser.
Fix: make the fixture total the sum of its accounts, and compare the header with the account table (Block 3). Confidence: high.

### P1

**QA-04 · Automatic refresh is untested.** `public/app.js:612` `scheduleLiveSyncLoop`, `public/app.js:626` `visibilitychange`
Only a manual click syncs. The fixture fixes positions at one day old (`audit:44-46`), so `data-stale="false"` never appears.
Fix: Block 3. Confidence: high.

**QA-05 · The order of Needs Attention cards is untested in the UI.** agent:390
`for (const text of await cards.allInnerTexts()) assert.match(text,/Stale quote/);`
Both alerts have equal priority. The sort itself has unit tests.
Fix: Block 4. Confidence: high.

**QA-06 · Portfolio Impact numbers are never read from the screen.** `public/contractReview.js:53-64`, agent:202
Swapped labels, or a swapped term and 30-day return, would pass. This panel is being rewritten in the working tree.
Fix: Block 5. Confidence: high.

**QA-07 · Roll drawer auto-open is untested, and one test would hide a failure.** `public/components/wheelTerminal.js:336`, agent:697
`if(!await drawer.evaluate(d=>d.open))await drawer.locator(':scope > summary').click();` opens the drawer itself when it did not open.
Fix: Block 6. I expect it to fail on current code because of BUG-1. Confidence: high.

**QA-08 · Mobile sheet and account badge checks are weak.** `scripts/audit-site.mjs:197-204`, `:1032-1033`
The badge check returns "fine" when `.account-summary` is hidden and never reads the text. The audit confirms through a DOM `.click()`, which works even on a covered button. Nothing checks that the sheet sits at the bottom. The agent does use real clicks at 390.
Fix: Block 7. Confidence: high.

**QA-09 · The paper agent can report a bug and still exit 0.** agent:555-556, 651, 680, 778
Page overflow, `NaN` text, a yield that does not reconcile and an unpinned tab bar are recorded with `bug(...)` at level 1 or 2. The exit test only looks for `f.level===0`. Rolls are required only with `local&&`, so a hosted run passes without them. After `setSystemTime(new Date())` (agent:619), results also depend on the real weekday.
Fix: Block 8, and use a fixed weekday at line 619. Confidence: high.

**QA-10 · Nothing checks that Esc leaves the chart open while the palette is open.** `public/app.js:1378`
The queue lists this as acceptance for M-qa, which is ticked. `audit:971-977` presses Esc in the palette without the chart open.
Fix: Block 9. Confidence: high.

**QA-11 · T-qa is partly covered.** `public/app.js` `showStack`, `routeHash`
Missing: reload on `#finder` and `#chain`, arrow keys on `#stack-tabs`, Inspect payoff to `#chain`, Review paper trade to `#paper`. The arrow test at `audit:742-748` is for the sidebar tabs.
Fix: Block 10 covers reload and arrows. Block 2 covers a Radar contract to `#chain`. The other links still need a check. Confidence: high.

**QA-12 · The last-close Paper fill has no browser check.** `public/paperDesk.js:64`, `public/components/wheelSearch.js` `closingComparison`
Unit tests cover the rule. No fixture returns a closed chain, so the label and the enabled button are unproven together.
Fix: in a local check, fix the clock to a weekday evening, return `marketState:'closed'` with quote times at that day's close, then assert `Market Closed · Last Close` and an enabled confirm button. No block is drafted, because the fixture times need a run to settle. Confidence: medium.

### P2

- **QA-13 · Timing races.** `audit:260` `optionAge=118000` and `audit:787` `quoteAge=118000` leave about two seconds to see a pick before it expires, so a slow machine can fail. Use a controlled clock. `audit:739` also has a fixed `wait(150)`.
- **QA-14 · Assertions that can pass on failure.** `audit:667` accepts `/Copied|Copy failed/`. `audit:622` uses `.every` on rows that may not exist. Require `Copied`, with clipboard permission granted, and at least one row.
- **QA-15 · Browser checks do not run in CI, and one failure hides the rest.** `.github/workflows/phase2.yml` is manual and has no browser step. `audit:1143` is one `catch` around every step. Add `audit:site` to CI first.
- **QA-16 · `audit:site` and `audit:mobile` skip the Paper panels and command palette.** `audit:955` `if (width) {`. Only `qa:full` runs them.
- **QA-17 · TV-qa remainder.** 30m, 1h, 4h and 1mo, BRK.B, Shift+click measure, and the fill marker's time (`audit:1028-1039` checks only the count).
- **QA-18 · New uncommitted code has no test that I found.** `public/accountAttention.js` (`attentionReasons` is pure and easy to unit test), `public/eventGuard.js`, and the new `Within 2% of strike` and `days <= 3` rules in `attention`, `public/paperManagement.js`. Astra may still be writing these tests.

## Suspected product bugs

**BUG-1 · The roll drawer can show a call you do not hold under "Short call you hold".** `public/components/wheelTerminal.js:326-344`
The list contains only calls up to 3% above spot. Held calls further out are added only when `h.reviewRoll` exists:
`const row = rows.find(r => h.reviewRoll && h.strike === r.strike && ...`
Broker positions never have it (`public/app.js:1227-1229` returns only strike and expiration). I ran `rollSources` and `defaultRollSource` with spot 27.19 and a held $29 call: the $29 call was missing and the default was $27. The UI itself was not run. For a broker position the drawer only compares and cannot place an order, but its roll cost would be for the wrong call.
Fix: add any held call that matches strike and expiration and has an ask, with or without `reviewRoll`. Keep `reviewRoll` for the action button.

**BUG-2 · A selector matches nothing.** `public/app.js:1373`
The outside-click handler exempts `.ticker-suggestions`, but the list's class is `ticker-suggest` (`public/tickerSuggest.js:142`). Clicking a suggestion outside the chart card probably closes the chart. Found by reading, not run.

## Proposed data-testid contract

The repo has no `data-testid` today. Every block below uses selectors that already exist, so **no block depends on this table**. Add these only where wording or markup is expected to change.

| Name | Place | Meaning |
|---|---|---|
| `contract-review` | `public/contractReview.js:158` | The ticket dialog. The class `.contract-review` is shared with the roll dialog in `public/paperManagement.js` |
| `review-full-chain`, `review-confirm` | `public/contractReview.js:236` | The two footer actions |
| `portfolio-risk` | `public/paperManagement.js:293` | Text of the exposure bar |
| `attention-item` with `data-priority` | `public/paperManagement.js`, `node('article',undefined,'paper-alert')` | One alert and its numeric priority |
| `impact-concentration`, `impact-assignment`, `impact-down10`, `impact-down20` | `public/contractReview.js:62-63` | The four impact values |
| `account-net-row` | `public/portfolioOverview.js:330` | One account balance row |

Already stable: `#account-mode`, `#account-net`, `#account-age`, `#selected-contract`, `#wheel-roll-source`, `#paper-attention`, `#stack-tab-*`.

## Test blocks (not run)

`@playwright/test` is not installed. The repo uses the `playwright` package with `node:assert/strict`, and the blocks do the same. All use fixtures or Paper. None submits to a broker.

I checked the stress, concentration and assignment formulas in Block 5 and the ordering in Block 4 against the real modules in Node. The browser steps are unproven.

### Block 1 · Exposure bar (QA-01)

File: agent. Place: the end of `reconcile()` inside `batch()`, after `account.holdings=await holdings(page);`. It then runs with a put open, shares held, a call open and nothing open.

```js
    const risk=(await metric('Equity holdings')+await metric('Reserved cash'))/await metric('Net liquidity');
    const bar=page.locator('#paper-attention');
    assert.ok((await bar.textContent()).includes('Portfolio risk '+(risk*100).toFixed(1)+'%'),'Exposure text reconciles');
    const shown=await bar.locator('meter[aria-label="Portfolio risk"]').evaluate(m=>m.value);
    assert.ok(Math.abs(shown-Math.min(1,risk))<1e-6,'Exposure bar matches its text');
```

### Block 2 · Radar to Full chain to the same ticket (QA-02)

File: audit. Place: just before `step='Research Autopilot';`.
Fixture change first: in `case 'market/chain'`, add `deltaSource:'reported'` to the put that starts `symbol:'fixture'+expiration,kind:'PUT',delta:-0.25`. Other steps use that put, so run the whole audit afterwards.

```js
  step='Radar contract keeps its identity through Full chain and fills in Paper';
  {
    const ui=context.pages()[0], review=ui.locator('dialog.contract-review[open]');
    await evaluate("document.querySelector('#mode-paper').click();document.querySelector('#paper-source').value='reported';document.querySelector('#paper-source').dispatchEvent(new Event('change'));location.hash='#finder'");
    await until("document.querySelector('#stack-tab-finder').getAttribute('aria-selected')==='true'");
    await evaluate("{document.querySelector('#wheel-radar').open=true;const f=document.querySelector('#wheel-radar-form');f.elements.tickers.value='NVDA';f.requestSubmit()}");
    const pick=ui.locator('#wheel-radar-results button[data-ticket]').first();
    await pick.waitFor({timeout:6000});
    const chosen=JSON.parse(await pick.getAttribute('data-ticket'));
    assert.deepEqual([chosen.ticker,chosen.kind,chosen.source],['NVDA','PUT','live'],'reported quote, not the model');
    await pick.click({timeout:3000});
    await review.getByRole('button',{name:'Full chain',exact:true}).click({timeout:3000});
    await until("document.querySelector('#stack-tab-chain').getAttribute('aria-selected')==='true' && document.querySelectorAll('#lab-legs .lab-leg').length===1");
    const leg=await evaluate("Object.fromEntries([...document.querySelectorAll('#lab-legs [data-field]')].map(i=>[i.dataset.field,i.value]))");
    assert.deepEqual([await evaluate("document.querySelector('#lab-symbol-label').textContent"),leg.side,leg.kind,leg.expiration,Number(leg.strike),Number(leg.limit)],
      [chosen.ticker,'sell',chosen.kind,chosen.expiration,chosen.strike,chosen.bid],'the chain shows the Radar contract');
    await ui.locator('#selected-contract').click({timeout:3000});
    const ticketText=await review.innerText();
    for(const part of [chosen.ticker,chosen.expiration,'$'+chosen.strike.toFixed(2),chosen.provider])assert.ok(ticketText.includes(part),'ticket keeps '+part);
    await review.getByRole('button',{name:'Confirm paper trade'}).click({timeout:3000});
    const saved=[chosen.ticker,chosen.kind,chosen.expiration,'$'+chosen.strike.toFixed(2)].join(' · ');
    await until("[...document.querySelectorAll('#paper-management [data-trade] > summary')].some(s=>s.textContent.includes("+JSON.stringify(saved)+"))");
  }
  report.checks.push(step);
```

### Block 3 · Reconciliation, automatic refresh and fresh times (QA-03, QA-04)

File: workspace. Place: a new export at the end of the file. Call it in the agent right after `await checkWorkspace(ctx);` and add it to that import.
In the audit fixture, also replace the two fixed totals with the sum of the account `netValue` fields, and update the expectations at lines 335, 339, 350 and 508.

```js
// Local only. Every request is fulfilled in memory.
export async function checkAutoSync(ctx) {
  const page=await ctx.newPage();
  page.setDefaultTimeout(6000);
  let now=Date.now(), pulls=0, values=[4000,3000];
  const snapshot=at=>{
    const time=new Date(at).toISOString(), total=values.reduce((a,b)=>a+b,0);
    return {connected:true,usd:{netLiquidity:total,syncedAt:time,balancesAsOf:time,positionsAsOf:time,buyingPower:total,putCollateral:0,unreservedCash:total},
      accounts:values.map((value,i)=>({account_id:'a'+i,synced_at:time,account:{id:'a'+i,name:'Account '+i,dataFreshness:{balancesAsOf:time,positionsAsOf:time}},
        positions:[],balances:[{currency:'USD',netValue:value,cash:value,buyingPower:value}]}))};
  };
  await page.clock.install({time:new Date(now)});
  await page.route(preview+'/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/brokers/sync'){pulls++;values=[4000+100*pulls,3000];return route.fulfill({json:snapshot(now)});}
    const json=path==='/api/auth/session'?{authenticated:true,user:{id:'fixture',role:'member'},mode:'live',
      workspace:{state:'ready'},capabilities:{paper:true,signIn:false,snaptrade:true}}:
      path==='/api/portfolio'?snapshot(now-12*60000):path==='/api/portfolio/telemetry'?{data:{currencies:[],missingBetaTickers:[]}}:{data:[],quotes:[]};
    return route.fulfill({json});
  });
  const dollars=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2});
  const reconciled=async total=>{
    await page.waitForFunction(text=>document.querySelector('#account-net').textContent===text,dollars(total));
    const rows=await page.locator('.overview-accounts tbody tr').evaluateAll(list=>list.map(r=>Number(r.cells[2].textContent.replace(/[$,]/g,''))));
    assert.equal(rows.length,2);
    assert.equal(rows.reduce((a,b)=>a+b,0),total,'header net equals the account rows');
  };
  const advance=async ms=>{now+=ms;await page.clock.fastForward(ms);};
  const pulled=async n=>{for(let i=0;i<60&&pulls<n;i++)await new Promise(r=>setTimeout(r,50));assert.equal(pulls,n);};
  try {
    await page.goto(preview+'/?fixture=autosync');
    await reconciled(7000);
    const age=page.locator('#account-age');
    assert.equal(await age.getAttribute('data-stale'),'true','a 12-minute-old snapshot is stale');
    assert.equal(pulls,0);
    await advance(601000);
    await pulled(1);
    await reconciled(7100);
    await page.locator('#account-age[data-stale=false]').waitFor({state:'attached'});
    assert.match(await age.textContent(),/Synced (just now|\d+s ago)/);
    await page.locator('#toggle-live-stream').evaluate(b=>b.click());
    await advance(1300000);
    await page.waitForTimeout(300); // Give a wrongly scheduled sync time to arrive.
    assert.equal(pulls,1,'paused means no sync');
    await page.locator('#toggle-live-stream').evaluate(b=>b.click());
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await pulled(2);
    await reconciled(7200);
  } finally {await page.close();}
}
```

### Block 4 · Needs Attention order (QA-05)

File: agent. Place: a new function beside `faultChecks`. Call it as `if(local)await step('Needs Attention order',()=>attentionOrder(page));` after the `faultChecks` step. The ledger is injected, but the sort and the rendering are the app's own code.

```js
async function attentionOrder(page) {
  await tab(page,'paper');
  await page.evaluate(async()=>{
    const {createPaperLedger} = await import('/paperLedger.js');
    const {setupManagement,markTrade} = await import('/paperManagement.js');
    const {previewChain} = await import('/components/chainData.js');
    const chain = previewChain('ORDER',null,100,Date.now());
    const rows = chain.puts.filter(r=>r.strike<96 && r.bid>0).slice(-3);
    const paper = createPaperLedger(100000);
    for (const [i,row] of rows.entries())
      if (!paper.record({...row,id:'order'+i,ticker:'ORDER',source:'simulated',provider:chain.provider,spot:100,asOf:chain.asOf,retrievedAt:chain.retrievedAt})) throw Error('Seed rejected');
    paper.snapshot().markMarket(chain);
    const {trades} = paper.snapshot();
    for (const t of trades) markTrade(t,rows.find(r=>r.strike===t.strike),chain);
    const [profit,stale,expired] = trades;
    profit.profit = true;
    profit.bid = profit.mark*3;
    stale.markUntil = 0;
    expired.expiration = '2020-01-03';
    paper.render = ()=>{};
    setupManagement(paper,async()=>({quotes:[]}),()=>true,()=>{},()=>{}).refresh();
  });
  const texts=await page.locator('#paper-attention article').allTextContents();
  assert.equal(texts.length,3);
  for(const [i,reason] of [/Expired/,/Stale quote/,/50% profit target/].entries())assert.match(texts[i],reason,'alert '+(i+1));
}
```

### Block 5 · Portfolio Impact numbers (QA-06)

File: agent. Place: in `batch()`, just before `await drawer.getByRole('button',{name:'Confirm paper trade'}).click();`. It computes the expected values itself and covers one put and one call.
The formulas are correct only because `batch()` has no other open option at that point. `Holding-period return` and `30-day pace` are uncommitted labels.

```js
    const shownRows=Object.fromEntries(await drawer.locator('.impact-stress .review-metrics > div').evaluateAll(list=>
      list.map(d=>[d.querySelector('dt').textContent,d.querySelector('dd').textContent])));
    const value=label=>{assert.ok(shownRows[label],'missing '+label);return amount(shownRows[label].split(' (')[0].replace('%','').replace('−','-'));};
    const near=(label,expected)=>assert.ok(Math.abs(value(label)-expected)<.0051,label+' shows '+shownRows[label]+', expected '+expected);
    const stress=drop=>{const price=r.spot*(1-drop);
      return 100*(r.bid-(call?Math.max(0,price-r.strike)+r.spot*drop:Math.max(0,r.strike-price)));};
    const term=100*r.bid/(call?r.spot:r.strike);
    near('Holding-period return',term);
    near('30-day pace',term*30/days);
    near(r.ticker+' after assignment',call?0:100*100*r.spot/net);
    near('All put assignments',call?0:100*r.strike);
    near('−10% '+r.ticker,stress(.1));
    near('−20% '+r.ticker,stress(.2));
```

### Block 6 · Roll drawer opens on the held call (QA-07)

File: audit. Place: in the step `Live trade stats: ...`, right after the `for(const [tab,selector] of ...)` loop and before the next `Page.navigate`. The fixture already holds a $29 FIGR call with spot at 27.19. **Expected to fail at the last line until BUG-1 is fixed.**

```js
  await evaluate("document.querySelector('#tab-strategy').click();document.querySelector('#lab-symbol').value='FIGR';document.querySelector('#lab-symbol-form').requestSubmit()");
  await until("document.querySelector('#lab-symbol-label').textContent==='FIGR'");
  await evaluate("document.querySelector('#wheel-cat-cc').click();document.querySelector('#wheel-tab-payoff').click()");
  const heldDrawer="document.querySelector('#wheel-compare .wheel-roll-compare')";
  await until(heldDrawer+"?.querySelector('#wheel-roll-source')");
  assert.equal(await evaluate(heldDrawer+".open"),true,'roll drawer opens without a click for a held call');
  assert.ok((await evaluate(heldDrawer+".querySelector('#wheel-roll-source').selectedOptions[0].textContent")).startsWith('$29.00 call · '+dates[0]),'defaults to the held call');
```

Leave agent:697 as it is unless that step holds a call. Without one, a closed drawer is correct.

### Block 7 · Sheet position and account badge (QA-08)

File: audit. Part A replaces the line that confirms with a DOM `.click()` in the step `A confirmed Paper fill appears...`.

```js
  await until("(()=>{const r=document.querySelector('dialog.contract-review[open]').getBoundingClientRect();return innerWidth>=1100 ? Math.abs(r.right-innerWidth)<=1 : Math.abs(r.bottom-innerHeight)<=1 && Math.abs(r.left)<=1 && Math.abs(r.width-innerWidth)<=1})()");
  assert.equal(await evaluate("Math.max(0,document.documentElement.scrollWidth-document.documentElement.clientWidth)"),0,'no sideways scroll with the sheet open');
  // Playwright refuses to click a covered button.
  await context.pages()[0].getByRole('button',{name:'Confirm paper trade'}).click({timeout:3000});
```

Part B goes at the end of the step `Synced USD equity, ...`, before its `report.checks.push(step)`.

```js
  const modeBadge=await evaluate("(()=>{scrollTo(0,0);const e=document.querySelector('#account-mode'),r=e.getBoundingClientRect();return [e.textContent,r.width>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight]})()");
  assert.deepEqual(modeBadge,['Broker account · USD',true],'Live badge is readable without scrolling');
```

On phones the header is not sticky, so the badge scrolls away. If it must stay visible, that is a product decision first.

### Block 8 · Make the agent fail on its own findings (QA-09)

File: agent. Place: beside the last `if` in the file. Level 3 stays a warning because it is only timing.

```js
  if([...findings.values()].some(f=>f.section===0 && f.level<=2))process.exitCode=1;
```

This may turn runs red that pass today. Read those findings before relaxing it.

### Block 9 · Esc closes the palette, not the chart (QA-10)

File: workspace. Place: after the `for(const dismiss of [...])` loop.

```js
    await page.locator('.brand').evaluate(b=>b.click());
    await card.waitFor();
    await page.keyboard.press('Control+k');
    await page.locator('#command-palette[open]').waitFor();
    await page.keyboard.press('Escape');
    await page.locator('#command-palette').waitFor({state:'hidden'});
    assert.ok(await card.isVisible(),'Esc closed only the palette');
    await page.keyboard.press('Escape');
    await card.waitFor({state:'hidden'});
```

The open-suggestion-list case stays on the manual list. I did not find a list that can be opened while the chart stays visible.

### Block 10 · Tabs survive reload and arrow keys (QA-11)

Part A, file: workspace. Place: after the `for(const name of ['finder','chain','paper'])` loop.

```js
    for(const name of ['finder','chain','paper']){
      await page.evaluate(n=>location.hash=n,name);
      await page.reload();
      await page.locator('#stack-tab-'+name+'[aria-selected=true]').waitFor({state:'attached'});
      assert.equal(new URL(page.url()).hash,'#'+name);
    }
```

Part B, file: agent. Place: in the signed-out step `Wheel Radar`, after `await page.locator('#stack-tab-paper').click();` and its scroll check.

```js
      await page.locator('#stack-tab-paper').focus();
      for(const [key,name] of [['ArrowRight','finder'],['ArrowRight','chain'],['ArrowRight','paper'],['ArrowLeft','chain']]){
        await page.keyboard.press(key);
        await page.locator('#stack-tab-'+name+'[aria-selected=true]:focus').waitFor();
      }
```

## Manual checklist (cannot be fully automated)

Everything stays in Paper or review-only. Never place an order.

1. Open market, signed in: compare header net, cash and both timestamps with the broker. Leave the tab open for more than 10 minutes and confirm the time updates by itself.
2. Open market: in Paper with reported quotes, take a Radar contract through Full chain and back. Compare ticker, side, expiration, strike and source, then confirm in Paper.
3. With a real short call more than 3% out of the money: open Payoff & Compare and check which call the roll drawer shows (BUG-1).
4. After hours: check the `Market Closed · Last Close` label and one Paper fill.
5. Real phone: bottom sheet, Confirm button above the browser bar, chart pinch, and closing the chart by tapping.
6. If a suggestion list can be opened with the chart visible, press Esc and check that the chart stays.
7. Run the sign-in watch agents from the queue (Trade-live, FIGR-live), and the two-day journal check (J-qa).
