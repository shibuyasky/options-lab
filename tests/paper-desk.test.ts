import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore Browser module
import {checkPaper,ruleStatus} from '../public/paperDesk.js';

const now=Date.parse('2026-12-12T19:00:00Z');
const time=new Date(now).toISOString();
const put={source:'simulated',provider:'Preview model',deltaSource:'modeled',kind:'PUT',ticker:'TEST',multiplier:100,
  expiration:'2027-01-11',bid:5,ask:5.1,spot:110,strike:100,delta:-.3,openInterest:500,volume:500,
  asOf:time,retrievedAt:time,quoteAt:time};
const call={...put,kind:'CALL',strike:115,bid:11,ask:11.1,delta:.25};
const h={ticker:'TEST',shares:100,basis:114,available:1};
const a={holdings:[h],power:10000,trades:[]};

test('practice checks term, bid yield, provenance, quote freshness and liquidity before filling',()=>{
  assert.equal(checkPaper(put,a,now).monthly,5);
  assert.equal(checkPaper(call,a,now).monthly,10);
  for(const change of [{source:'live'},{deltaSource:'reported'},{quoteAt:null},{bid:4.99},{bid:0},{ask:4},{ask:9},
    {delta:-.301},{delta:.1},{openInterest:9},{volume:0},{expiration:'2026-12-12'},{expiration:'2027-01-27'},
    {multiplier:10},{retrievedAt:'2026-12-12T18:57:00Z'}])assert.equal(checkPaper({...put,...change},a,now),null);
  assert.equal(checkPaper(put,a,now+120000),null);
  assert.equal(checkPaper({...call,bid:11.01},a,now),null);
  assert.equal(checkPaper({...call,bid:3.85,ask:3.95},a,now).monthly.toFixed(2),'3.50','a covered call on held shares has no 5% minimum');
  assert.equal(checkPaper({...call,bid:2.2,ask:2.25},a,now),null,'the 65 score still rejects a call that barely pays');
});

test('paper revalidation prevents duplicate fills, insufficient collateral and below-basis calls',()=>{
  assert.equal(checkPaper(put,{...a,power:9999},now),null);
  assert.equal(checkPaper(put,{...a,trades:[put]},now),null);
  assert.equal(checkPaper(put,{...a,holdings:[]},now).monthly,5,'a put needs collateral, not shares');
  assert.equal(checkPaper(call,{...a,holdings:[]},now),null,'a covered call needs shares');
  for(const change of [{basis:116},{available:0},{shares:99}])
    assert.equal(checkPaper(call,{...a,holdings:[{...h,...change}]},now),null);
});

test('a last-close reported quote can fill a practice put after hours; a stale live quote cannot',()=>{
  const close={...put,source:'historical close',lastClose:true,deltaSource:'reported',reasons:[],
    asOf:'2026-12-11T20:59:00Z',retrievedAt:'2026-12-11T21:05:00Z',quoteAt:'2026-12-11T21:00:00Z'};
  assert.equal(checkPaper(close,a,now).monthly,5);
  assert.equal(checkPaper(close,a,Date.parse('2026-12-14T14:30Z')),null);
  assert.equal(checkPaper({...close,quoteAt:'2026-12-10T21:00Z'},a,now),null);
  assert.equal(checkPaper({...put,contracts:2},a,now),null);
  assert.equal(checkPaper({...call,contracts:2},a,now),null);
  assert.equal(checkPaper({...close,reasons:['Spot unknown']},a,now),null);
  assert.equal(checkPaper({...close,lastClose:false,source:'live',freshUntil:now+1},a,now),null,'live needs fresh times');
  assert.equal(checkPaper({...close,quoteAt:new Date(now+60000).toISOString()},a,now),null,'never a future time');
});

test('21-day review and take-profit evaluate independently on the close ask',()=>{
  const t={...put,review:true,profit:true};
  assert.equal(ruleStatus(t,2.51,now),'');
  assert.equal(ruleStatus(t,2.50,now),'Profit target reached');
  assert.equal(ruleStatus(t,null,now+9*86400000),'21 DTE · inside 21-day review window');
});

// @ts-ignore Browser module
import {contractSelection,reviewValues,watchQuote} from '../public/contractReview.js';
// @ts-ignore Browser module
import {createPaperLedger} from '../public/paperLedger.js';
// @ts-ignore Browser module
import {optionValue} from '../public/components/optionMath.js';

test('practice detail Greeks use daily theta and per-point rate sensitivity',()=>{
  const put=optionValue('PUT',100,100,1,.2), call=optionValue('CALL',100,100,1,.2);
  assert.ok(Math.abs(put.gamma-.01907)<.0001);
  assert.equal(call.gamma,put.gamma);
  assert.ok(put.rho<0 && call.rho>0);
  assert.ok(Math.abs(call.rho-put.rho-Math.exp(-.04))<1e-6);
});

test('dismissed and superseded drawers cannot confirm a different selection',()=>{
  const selection=contractSelection();
  const first=selection.select(put);
  selection.close();
  assert.equal(selection.selectedContract,first);
  assert.equal(selection.confirm(first,()=>assert.fail()),false);
  const next=selection.select({...put,ticker:'OTHER'});
  assert.equal(selection.confirm(first,()=>assert.fail()),false);
  assert.equal(selection.selectedContract,next);
  assert.ok(Object.isFrozen(next));
  selection.clear();
  assert.equal(selection.selectedContract,null);
  assert.equal(selection.confirm(next,()=>assert.fail()),false);
});

test('review revalidates at confirm, hands one exact position to Paper and matches its cash',()=>{
  const ledger=createPaperLedger();
  const selection=contractSelection();
  const selected=selection.select(put);
  const preview=reviewValues(selected,ledger.snapshot());
  assert.equal(preview.allocation,10);
  assert.equal(preview.payoff(99),400);
  const fill=(row:typeof put,at:number)=>{
    const trade=checkPaper(row,ledger.snapshot(),at);
    return !!trade && ledger.record({...trade,id:'P-1'});
  };
  assert.equal(selection.confirm(selected,(r:typeof put)=>fill(r,now+120000)),false);
  assert.equal(ledger.snapshot().journal.length,0);
  const fresh=selection.select(put);
  assert.equal(selection.confirm(fresh,(r:typeof put)=>fill(r,now)),true);
  assert.equal(selection.confirm(fresh,()=>assert.fail()),false);
  const account=ledger.snapshot();
  assert.equal(account.power,preview.remaining);
  assert.equal(account.journal.length,1);
  for(const key of ['ticker','expiration','kind','strike','bid'] as const)
    assert.equal(account.trades[0][key],put[key]);
  const covered=reviewValues(call,{...a,net:20000,coverLots:()=>[{lot:{basis:11400},count:100}]});
  assert.equal(covered.remaining,11100);
  assert.equal(covered.payoff(140),1200);
});

test('review uses the same unlocked FIFO shares as call settlement',()=>{
  const ledger=createPaperLedger();
  for(const strike of [130,100,105,110]){
    const id='put-'+strike;
    assert.ok(ledger.record({...put,id,strike}));
    assert.ok(ledger.assign(id,time));
  }
  assert.ok(ledger.record({...call,id:'locked'}));
  const row={...call,id:'next',contracts:2};
  const preview=reviewValues(row,{...ledger.snapshot(),coverLots:ledger.coverLots});
  assert.equal(preview.basis,102.5);
  assert.equal(preview.payoff(99),1500);
  assert.ok(ledger.record(row));
  assert.equal(ledger.assign(row.id,time).pnl,preview.payoff(130));
});

test('live review expires at its deadline without a confirm click',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now});
  const badge={textContent:''}, confirm={disabled:false}, message={textContent:''};
  watchQuote({...put,source:'live',freshUntil:now+500},badge,confirm,message);
  t.mock.timers.tick(499);
  assert.equal(badge.textContent,'Live quote');
  assert.equal(confirm.disabled,false);
  t.mock.timers.tick(1);
  assert.equal(badge.textContent,'Stale quote');
  assert.equal(confirm.disabled,true);
  assert.match(message.textContent,/Rescan/);
});

test('paper journal sorts match the Live journal: six modes, NULLS LAST for open trades, creation order breaks ties', async () => {
  // @ts-ignore Browser module
  const {sortPaperJournal} = await import('../public/paperDesk.js');
  // @ts-ignore Browser module
  const {JOURNAL_SORTS} = await import('../public/ui.js');
  // Newest first, as the ledger stores them.
  const entries = [
    {id: 'P-5', ticker: 'gemi', kind: 'PUT', opened: '2026-12-11'},                                        // open: no P&L
    {id: 'P-4', ticker: 'AAPL', kind: 'CALL', opened: '2026-12-10', settlement: {type: 'Closed', pnl: -40}},
    {id: 'P-3', ticker: 'aapl', kind: 'PUT', opened: '2026-12-10', settlement: {type: 'Assigned'}},        // assigned: no P&L
    {id: 'P-2', ticker: 'BULL', kind: 'PUT', opened: '2026-12-09', settlement: {type: 'Closed', pnl: 120}},
    {id: 'P-1', ticker: 'AAPL', kind: 'PUT', opened: '2026-12-09', settlement: {type: 'Closed', pnl: 120}}];
  const ids = (sort?: string) => sortPaperJournal(entries, sort).map((t: {id: string}) => t.id);
  assert.deepEqual(JOURNAL_SORTS.map(([value]: string[]) => value), ['date_desc', 'date_asc', 'pnl_desc', 'pnl_asc', 'ticker_asc', 'strategy_asc']);
  assert.deepEqual(ids(), ['P-5', 'P-4', 'P-3', 'P-2', 'P-1']);
  assert.deepEqual(ids('date_asc'), ['P-1', 'P-2', 'P-3', 'P-4', 'P-5']);
  assert.deepEqual(ids('pnl_desc'), ['P-2', 'P-1', 'P-4', 'P-5', 'P-3'], 'ties newest first; open and assigned last');
  assert.deepEqual(ids('pnl_asc'), ['P-4', 'P-2', 'P-1', 'P-5', 'P-3']);
  assert.deepEqual(ids('ticker_asc'), ['P-4', 'P-3', 'P-1', 'P-2', 'P-5'], 'case-insensitive');
  assert.deepEqual(ids('strategy_asc'), ['P-5', 'P-3', 'P-2', 'P-1', 'P-4'], 'cash-secured put before covered call');
  assert.equal(entries[0].id, 'P-5', 'the ledger order is untouched');
});

test('ETF close follows the early close, excludes Curb and expires at reopen',()=>{
  const r={...put,source:'historical close',lastClose:true,ticker:'SPY',provider:'Robinhood',deltaSource:'reported',
    expiration:'2026-12-28',bid:5.5,ask:5.6,asOf:'2026-11-27T18:00:03Z',quoteAt:'2026-11-27T18:14:59Z',retrievedAt:'2026-11-27T18:16:00Z'};
  const at=Date.parse(r.retrievedAt);
  assert.ok(checkPaper(r,a,at));
  for (const quoteAt of ['2026-11-27T18:00:00Z','2026-11-27T18:15:01Z']) assert.equal(checkPaper({...r,quoteAt},a,at),null);
  assert.equal(checkPaper({...r,ticker:'AAPL'},a,at),null);
  assert.equal(checkPaper(r,a,Date.parse('2026-11-30T14:30Z')),null);
});

test('paper journal dates sort by time in both directions, across New Year and older rows', async () => {
  // @ts-ignore Browser module
  const {sortPaperJournal} = await import('../public/paperDesk.js');
  // Newest first, as the ledger stores them. Stock rows carry a display string, which would put 1/2/2027 before 12/31/2026.
  const entries = [
    {id: 'stock-jan', opened: '1/2/2027, 10:00:00 AM', confirmedAt: '2027-01-02T15:00:00.000Z'},
    {id: 'option-jan', opened: '2027-01-02', confirmedAt: '2027-01-02T15:00:00.000Z'},
    {id: 'stock-dec', opened: '12/31/2026, 3:00:00 PM', confirmedAt: '2026-12-31T20:00:00.000Z'},
    {id: 'legacy-dec', opened: '2026-12-30'},
    {id: 'unreadable', opened: 'unknown'}];
  const before = structuredClone(entries), ids = (sort: string) => sortPaperJournal(entries, sort).map((t: {id: string}) => t.id);
  assert.deepEqual(ids('date_desc'), ['stock-jan', 'option-jan', 'stock-dec', 'legacy-dec', 'unreadable']);
  assert.deepEqual(ids('date_asc'), ['legacy-dec', 'stock-dec', 'option-jan', 'stock-jan', 'unreadable'], 'tied times keep fill order; no date sorts last');
  assert.deepEqual(entries, before, 'the ledger order is untouched');
});
