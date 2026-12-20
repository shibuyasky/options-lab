import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore JavaScript served directly in the browser
import {normalizeAccounts,selectAccount} from '../public/accountState.js';
// @ts-ignore Browser module
import {attentionReasons} from '../public/accountAttention.js';
// @ts-ignore Browser module
import {payoffAt} from '../public/components/contractCompare.js';
// @ts-ignore Browser module
import {earningsRisk} from '../public/eventGuard.js';
// @ts-ignore Browser module
import {impactAtLimit} from '../public/portfolioImpact.js';
// @ts-ignore Browser module
import {rollMetrics,rollChoices} from '../public/components/tradeStatsDrawer.js';

const now = Date.parse('2026-12-15T18:00:00Z'), at = new Date(now).toISOString();
const trade = {ticker:'FIGR',strike:30,expiration:'2026-12-18',kind:'CALL',entry:1,contracts:1,basis:28};
const quote = {...trade,bid:.4,ask:.5,quoteAt:at};
const live = {symbol:'FIGR',provider:'Fixture',dataSource:'live',spot:29.9,asOf:at,retrievedAt:at,expiration:trade.expiration,calls:[quote]};
const positions = [{kind:'equity',ticker:'FIGR',currency:'USD',averageCost:28,marketValue:5980,quantity:200},
  {...trade,kind:'option',currency:'USD',putCall:'CALL',multiplier:100,quantity:-1,averageCost:1,marketValue:-50}];
const broker = {account_id:'one',positions,balances:[{currency:'USD',cash:-5947.12,netValue:10000,buyingPower:1200}]};
const usd = {netLiquidity:10000,unreservedCash:0,buyingPower:1200,putCollateral:0};

test('one USD view carries debit, free cash, short exposure and a synchronized zero',()=>{
  const s=selectAccount([broker],usd,{active:1,realized:0});
  assert.deepEqual([s.marginDebit,s.freeCash,s.buyingPower,s.net,s.active,s.realized,s.lots,s.top],[5947.12,0,1200,10000,1,0,1,5980]);
  assert.equal(s.shorts[0].mark,.5);
  assert.equal(selectAccount([broker],usd).realized,null);
  assert.equal(selectAccount([broker],{...usd,incompleteAccounts:[{id:'one'}]}).lots,0);
});

test('fresh ask and strike trigger alerts, delayed and stale inputs do not',()=>{
  assert.deepEqual(attentionReasons(trade,live,now),['3 DTE','Within 2%','50% captured at ask']);
  for (const chain of [{...live,dataSource:'delayed'},{...live,asOf:new Date(now-120001).toISOString()}])
    assert.deepEqual(attentionReasons(trade,chain,now),['3 DTE']);
  assert.deepEqual(attentionReasons(trade,{...live,calls:[{...quote,bid:.7}]},now),['3 DTE','Within 2%']);
});

test('stress uses selected limit, existing marks once and cash reserved at gross strike',()=>{
  const s=selectAccount([broker],usd);
  const put={...trade,kind:'PUT',spot:30};
  const r=impactAtLimit(put,s,.6);
  assert.deepEqual([r.assignment,r.concentration,r.buyingPower,r.remaining,r.down10,r.down20],[3000,60,-1740,-2940,-790,-1690]);
  assert.equal(payoffAt({...put,limit:.6},27),-240);
  assert.equal(payoffAt({...trade,limit:.6},36,28),260);
  assert.equal(impactAtLimit(put,{...s,complete:false},.6),null);
});

test('roll replaces existing collateral, keeps coverage and uses incremental time',()=>{
  const next={...trade,spot:30,strike:32,expiration:'2027-01-01',delta:.24,bid:.9,ask:1,quoteAt:at};
  const metrics=rollMetrics(trade,next,30,.42);
  assert.equal(metrics.added,14);
  assert.equal(metrics.improvement,2);
  assert.ok(Math.abs(metrics.annualized-36.5)<1e-8);
  const list = (over:object)=>rollChoices(trade,quote,[{...live,expiration:next.expiration,calls:[next],...over}],now);
  assert.equal(list({}).length,1);
  for (const invalid of [{dataSource:'delayed'},{provider:null},{calls:[{...next,deltaSource:'modeled'}]},{calls:[{...next,delta:-.1}]}])
    assert.equal(list(invalid).length,0);
  const old={...trade,kind:'PUT',mark:.5};
  const s={net:10000,power:1000,trades:[old],holdings:[]};
  const result=impactAtLimit({...next,kind:'PUT',strike:29},s,.9,{trade:old,price:.5});
  assert.deepEqual([result.assignment,result.remaining,result.down10,result.down20],[2900,1140,-110,-410]);
});

test('only current provider dates inside the contract window flag earnings',()=>{
  const badge=(date:string,status='estimated')=>earningsRisk(trade.expiration,{date,status},'2026-12-15');
  assert.equal(badge('2026-12-18').inside,true);
  assert.equal(badge('2026-12-19'),null);
  assert.equal(badge('2026-12-14').text,'Earnings date unverified');
  assert.equal(badge('2026-12-17','simulated').inside,false);
});

test('brokerage share kinds reach every holdings view, and options stay options',()=>{
  for (const kind of ['stock','etf','adr','cef','preferred_stock']) {
    const raw={...broker,positions:[{...positions[0],kind},positions[1]]};
    const [account]=normalizeAccounts([raw]);
    assert.deepEqual(account.positions.map((p:{kind:string})=>p.kind),['equity','option']);
    assert.equal(raw.positions[0].kind,kind,'the synced record is not changed');
    const s=selectAccount([account],usd);
    assert.deepEqual([s.lots,s.holdings[0].basis,s.deployed],[1,28,5980]);
  }
  assert.equal(normalizeAccounts([{positions:null}])[0].positions,null);
});
