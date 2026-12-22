import {test} from 'node:test';
import assert from 'node:assert/strict';
import {analyzePortfolio,rankCandidates,scanPortfolio,scannerTemplates,syncedUnderlyingQuote} from '../src/services/strategyScanner.ts';
import type {ScannerAccount} from '../src/services/strategyScanner.ts';
import type {OptionChain,OptionContract} from '../src/services/optionChainProvider.ts';
import {TRADE_LIMITS} from '../src/services/tradeGuardrails.ts';
const now=Date.UTC(2026,0,1);
const asOf=new Date(now).toISOString();
const dataFreshness={positionsAsOf:asOf,balancesAsOf:asOf};
const synced={synced_at:asOf,account:{dataFreshness},balances:[{currency:'USD',cash:'0'}]};
test('coverage stays within each account and flags expiring short calls',()=>{
 const result=analyzePortfolio([{account_id:'a',...synced,positions:[
 {kind:'stock',ticker:'ABC',currency:'USD',quantity:'250'},
 {kind:'option',ticker:'ABC',quantity:'-1',currency:'USD',multiplier:100,putCall:'CALL',strike:'100',expiration:'2026-01-08'}
 ]},{account_id:'b',...synced,positions:[{kind:'stock',ticker:'ABC',currency:'USD',quantity:'50'}]}],{ABC:101},now);
 assert.equal(result[0].coverage[0].availableContracts,1);
 assert.equal(result[0].coverage[0].coveredShares,100);
 assert.equal(result[1].coverage[0].availableContracts,0);
 assert.equal(result[0].risks[0].nearExpiration,true);
 assert.equal(result[0].risks[0].inTheMoney,true);
 assert.equal(analyzePortfolio([{account_id:'a',account:{},positions:[{kind:'option',ticker:'ABC',quantity:'-1',expiration:'2026-01-08'}]}],{},now)[0].risks[0].inTheMoney,null);
});
test('ranking rejects missing prices, protects cost basis and is deterministic',()=>{
 const c={symbol:'C',contractSize:100,kind:'CALL' as const,strike:110,expiration:'2026-01-20',bid:1,ask:1.05,openInterest:100};
 const result=rankCandidates([c],100,'time-efficiency',now,105);
 assert.equal(result.length,1);assert(result[0].annualizedYield>0);
 assert.deepEqual(rankCandidates([c],100,'portfolio-recovery',now,105),rankCandidates([c],100,'capital-protection',now,105));
 assert.deepEqual(rankCandidates([{...c,bid:null}],100,'maximum-income',now,105),[]);
 assert.deepEqual(rankCandidates([c],100,'wheel',now,115),[]);
 assert.deepEqual(rankCandidates([{...c,ask:2}],100,'maximum-income',now,105),[]);
});

const contract=(symbol:string,kind:'CALL'|'PUT',strike:number,overrides:Partial<OptionContract>={}):OptionContract=>({
 symbol,kind,strike,expiration:'2026-01-16',contractSize:100,bid:1,ask:1.05,volume:5,openInterest:50,
 estimatedPrice:null,impliedVolatility:null,greeks:null,...overrides,
});
const chain:OptionChain={available:true,symbol:'ABC',source:'market',sourceLabel:'Market data',
 underlying:{price:100,bid:99,ask:101,source:'Market data',asOf:null},expirations:['2026-01-16','2026-02-13'],
 contracts:[contract('call-covered','CALL',110),contract('call-below-basis','CALL',106),
  contract('put-protected','PUT',95),contract('put-near-spot','PUT',98),
  contract('put-too-long','PUT',94,{expiration:'2026-02-13'}),
  contract('put-low-interest','PUT',92,{openInterest:3}),contract('put-too-wide','PUT',91,{ask:1.5}),
  contract('call-adjusted','CALL',110,{contractSize:150})]};
const accounts:ScannerAccount[]=[
 {account_id:'funded',synced_at:asOf,account:{name:'Funded',dataFreshness},balances:[{currency:'USD',cash:'14500',buyingPower:'14500'}],positions:[
  {kind:'stock',ticker:'ABC',currency:'USD',quantity:'250',averageCost:'106'},
  {kind:'stock',ticker:'abc',currency:'USD',quantity:'50',averageCost:'112'},
  {kind:'option',ticker:'ABC',quantity:'-1',currency:'USD',multiplier:100,putCall:'call',expiration:'2026-01-16'},
  {kind:'option',ticker:'XYZ',quantity:'-1',currency:'USD',multiplier:100,putCall:'PUT',expiration:'2026-01-16',strike:'45'},
 ]},
 {account_id:'small',account:{name:'Small'},balances:[{currency:'USD',cash:'1000'},{currency:'CAD',cash:'50000'}],
  positions:[{kind:'stock',ticker:'ABC',quantity:'75',averageCost:'90'}]},
 {account_id:'obligation-unknown',account:{},balances:[{currency:'USD',cash:'50000'}],positions:[
  {kind:'option',ticker:'XYZ',quantity:'-1',currency:'USD',multiplier:100,putCall:'PUT',expiration:'2026-01-16',strike:null},
 ]},
];

test('every scanner template uses account-level shares and cash after short option commitments',()=>{
 for(const template of scannerTemplates){
  const {candidates,analysis}=scanPortfolio(chain,accounts,template,'all',now);
  const symbols=candidates.map(c=>c.symbol);
  assert(symbols.includes('call-covered'),template);
  assert(symbols.includes('put-protected'),template);
  assert(candidates.every(candidate=>candidate.accountId==='funded'),template);
  assert(candidates.every(c=>c.maxContracts===(c.kind==='CALL'?2:1)),template);
  assert.equal(analysis[0].coverage[0].availableContracts,2);
  assert.equal(symbols.includes('put-too-long'),template!=='time-efficiency',template);
  assert.equal(symbols.includes('put-near-spot'),!['capital-protection','portfolio-recovery'].includes(template),template);
  for(const rejected of ['call-below-basis','put-low-interest','put-too-wide','call-adjusted']){
   assert(!symbols.includes(rejected),`${template} includes ${rejected}`);
  }
 }
 assert.deepEqual(scanPortfolio(chain,accounts,'wheel','CALL',now).candidates.map(c=>c.symbol),['call-covered']);
 const puts=scanPortfolio(chain,accounts,'wheel','PUT',now).candidates;
 assert(puts.length>0&&puts.every(c=>c.kind==='PUT'));
 assert.deepEqual(scanPortfolio(chain,[],'wheel','all',now).candidates,[]);
});

test('cash is reserved using the existing position multiplier and never combined across accounts',()=>{
 const [funded]=accounts;
 const positions=funded.positions.map(position=>position.kind==='option'&&position.ticker==='XYZ'
  ? {...position,multiplier:150}:position);
 const split:ScannerAccount[]=[{...funded,positions},
  {account_id:'second',account:{},positions:[],balances:[{currency:'USD',cash:'3000'}]}];
 assert.deepEqual(scanPortfolio(chain,split,'maximum-income','PUT',now).candidates,[]);
});

test('CSP and call capacity fail closed on incomplete, stale and unreadable holdings',()=>{
 const [base]=accounts;
 const scan=(account:ScannerAccount)=>scanPortfolio(chain,[account],'wheel','all',now);
 const stale=new Date(now-TRADE_LIMITS.snapshotMaxAgeMs-1).toISOString();
 for(const account of [{...base,synced_at:stale},{...base,synced_at:undefined},
  {...base,account:{dataFreshness:{...dataFreshness,balancesAsOf:null}}},
  {...base,account:{dataFreshness:{...dataFreshness,positionsAsOf:stale}}},
  ...[{ticker:123},{putCall:123},{kind:123}].map(patch=>({...base,
   positions:[...base.positions,{...base.positions[2],...patch}]} as unknown as ScannerAccount)),
  ...[undefined,null,{},[null],[...base.positions,null]].map(positions=>({...base,positions} as unknown as ScannerAccount)),
  ...[undefined,null,{},[null],[...base.balances!,null]].map(balances=>({...base,balances} as unknown as ScannerAccount)),
  ...[0,2,3].flatMap(i=>[null,'unreadable'].map(quantity=>({...base,positions:base.positions.map((p,j)=>i===j?{...p,quantity}:p)}))),
  ...[2,3].flatMap(i=>[{multiplier:null},{putCall:null},{multiplier:0}].map(patch=>({...base,
   positions:base.positions.map((p,j)=>i===j?{...p,...patch}:p)})))]){
  assert.deepEqual(scan(account).candidates,[]);
  assert.equal(scan(account).analysis[0].coverage[0]?.availableContracts??null,null);
 }
 const noPower=scan({...base,balances:[{currency:'USD',cash:'14500'}]});
 assert.deepEqual(noPower.candidates.map(c=>c.kind),['CALL']);
 const boundary=scan({...base,synced_at:new Date(now-TRADE_LIMITS.snapshotMaxAgeMs)});
 assert(boundary.candidates.some(c=>c.kind==='PUT'));
 const large=scan({...base,positions:base.positions.map(p=>p.kind==='option'?{...p,multiplier:150}:p)});
 assert.deepEqual(large.candidates.map(c=>[c.kind,c.maxContracts]),[['CALL',1]]);
 assert.equal(large.analysis[0].coverage[0].coveredShares,150);
});

test('ranking uses New York calendar days, rejects holidays, 0 DTE and adjusted contracts',()=>{
 const at=Date.parse('2026-12-23T20:30:00Z');
 const put=contract('P','PUT',95,{expiration:'2026-12-24'});
 for(const template of scannerTemplates){
  for(const expiration of ['2026-12-23','2026-12-25','2026-12-26'])
   assert.deepEqual(rankCandidates([{...put,expiration}],100,template,at),[]);
  for(const contractSize of [null,150])assert.deepEqual(rankCandidates([{...put,contractSize}],100,template,at),[]);
  for(const time of [at,Date.parse('2026-12-24T03:00:00Z')]){
   const [candidate]=rankCandidates([put],100,template,time);
   assert.equal(candidate.dte,1);
   assert.equal(candidate.annualizedYield,1/95*365);
  }
 }
});

test('estimated premiums are ranked explicitly with market quote and liquidity fields unset',()=>{
 const estimated=contract('estimate','PUT',95,{bid:null,ask:null,volume:null,openInterest:null,estimatedPrice:1.25});
 const modeled={...chain,source:'theoretical' as const,contracts:[estimated]};
 const [candidate]=scanPortfolio(modeled,accounts,'capital-protection','PUT',now).candidates;
 assert.equal(candidate.premium,1.25);
 assert.equal(candidate.spread,null);
 assert.equal(candidate.bid,null);
 assert.deepEqual(scanPortfolio({...modeled,source:'market'},accounts,'capital-protection','PUT',now).candidates,[]);
});

test('the estimator can use a price from legacy synced market values',()=>{
 const synced:ScannerAccount[]=[
  {account_id:'old',account:{},synced_at:'2026-01-01T14:00:00Z',positions:[
   {kind:'stock',ticker:'ABC',quantity:'2',marketValue:'200'},
  ]},
  {account_id:'recent',account:{},synced_at:new Date('2026-01-01T15:00:00.123Z'),positions:[
   {kind:'option',ticker:'ABC',quantity:'1',marketValue:'400'},
   {kind:'stock',ticker:'abc',quantity:'-2',marketValue:'-220'},
  ]},
 ];
 assert.deepEqual(syncedUnderlyingQuote(synced,'ABC'),{price:110,bid:null,ask:null,
  source:'Synced brokerage position',asOf:'2026-01-01T15:00:00.123Z'});
 assert.equal(syncedUnderlyingQuote(synced,'XYZ'),null);
});

test('reported positions keep collateral reserved after expiration and buying power caps new puts',()=>{
 const [funded]=accounts;
 const positions:ScannerAccount['positions']=[...funded.positions,
  {kind:'option',ticker:'XYZ',quantity:'-1',currency:'USD',multiplier:100,putCall:'PUT',expiration:'2025-12-19',strike:'100'},
  {kind:'option',ticker:'ABC',quantity:'-2',currency:'USD',multiplier:100,putCall:'CALL',expiration:'2025-12-19',strike:'100'}];
 const result=scanPortfolio(chain,[{...funded,positions}],'wheel','all',now);
 assert.deepEqual(result.candidates,[]);
 assert.equal(result.analysis[0].coverage[0].availableContracts,0);
 assert.equal(result.analysis[0].risks.find(risk=>risk.expiration==='2025-12-19')?.inTheMoney,false);
 assert.deepEqual(scanPortfolio(chain,[{...funded,
  balances:[{currency:'USD',cash:'14500',buyingPower:'1000'}]}],'wheel','PUT',now).candidates,[]);
 assert.deepEqual(scanPortfolio(chain,[{...funded,
  account:{dataFreshness:{positionsAsOf:null,balancesAsOf:'2026-01-01T00:00:00Z'}}}],'wheel','all',now).candidates,[]);
});
