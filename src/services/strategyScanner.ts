import {calendarDte,marketDate} from '../market-date.ts';
import {funds} from '../config/leaderboardUniverse.ts';
import {validPositionRows, verifiedCapacity} from './tradeGuardrails.ts';
import {SCANNER_MAX_DTE} from './optionChainProvider.ts';
import type {OptionChain, OptionContract, UnderlyingQuote} from './optionChainProvider.ts';
import {scoreContract} from './wheelScoreV2.ts';

export interface Position {
 kind:string; ticker:string;quantity:string|null;averageCost?:string|null;
 putCall?:string|null;strike?:string|null;expiration?:string|null;
 currency?:string|null;marketValue?:string|null;multiplier?:number|null;
}
export interface ScannerAccount {
 account_id:string;account:{name?:string;number?:string;dataFreshness?:{positionsAsOf:string|null;balancesAsOf:string|null}};positions:Position[];
 balances?:{currency:string|null;cash:string|null;buyingPower?:string|null;netValue?:string|null}[];synced_at?:string|Date;
}
export interface Candidate {
 symbol:string;kind:'CALL'|'PUT';strike:number;expiration:string;bid:number|null;ask:number|null;
 volume?:number|null;openInterest?:number|null;estimatedPrice?:number|null;contractSize?:number|null;
}
export const scannerTemplates=['time-efficiency','capital-protection','maximum-income','wheel','portfolio-recovery'] as const;
export type ScannerTemplate=typeof scannerTemplates[number];
export type ScannerKind='CALL'|'PUT'|'all';
const numeric=(v:unknown):number|null =>
 (typeof v==='number'||(typeof v==='string'&&v.trim()!==''))&&Number.isFinite(Number(v))?Number(v):null;

export const isUsdEquity = (position:Pick<Position,'kind'|'currency'>) =>
 ['stock','etf','adr','cef','preferred_stock'].includes(position.kind) &&
 (!position.currency || position.currency.toUpperCase()==='USD');

const tickerOf = (position:Position) => position.ticker?.trim().toUpperCase();
const multiplierOf = (position:Position) => position.multiplier!; // Short sizes validated by verifiedCapacity.
const reportedShort = (position:Position,kind:'CALL'|'PUT') =>
 position.kind==='option' && position.putCall?.toUpperCase()===kind && (numeric(position.quantity)??0)<0;

export function analyzePortfolio(accounts:ScannerAccount[],quotes:Record<string,number>,now:number,symbol?:string) {
 return accounts.filter(Boolean).map(account=>{
  const positions=(validPositionRows(account.positions)?account.positions:[]).filter(p=>!symbol||tickerOf(p)===symbol);
  const tickers=[...new Set(positions.map(tickerOf).filter(Boolean))].sort();
  const coverage=tickers.map(ticker=>{
   const available=verifiedCapacity(account,ticker,now).shares;
   if(available===null)return {ticker,shares:null,shortCalls:null,coveredShares:null,uncoveredShares:null,
    availableContracts:null,uncoveredShortCalls:null};
   const shares=positions.filter(p=>isUsdEquity(p)&&tickerOf(p)===ticker).reduce((n,p)=>n+Number(p.quantity),0);
   const calls=positions.filter(p=>tickerOf(p)===ticker&&reportedShort(p,'CALL'));
   const shortCalls=calls.reduce((n,p)=>n-Number(p.quantity),0);
   const reservedShares=calls.reduce((n,p)=>n-Number(p.quantity)*multiplierOf(p),0);
   const coveredShares=Math.min(Math.max(0,shares),reservedShares);
   let remainingShares=Math.max(0,shares),contractsCovered=0;
   for(const call of calls.sort((a,b)=>multiplierOf(a)-multiplierOf(b))){
    const size=multiplierOf(call);
    const covered=Math.min(-Number(call.quantity),Math.floor(remainingShares/size));
    remainingShares-=covered*size;
    contractsCovered+=covered;
   }
   return {ticker,shares,shortCalls,coveredShares,uncoveredShares:available,
    availableContracts:Math.floor(available/100),uncoveredShortCalls:Math.max(0,shortCalls-contractsCovered)};
  });
  const risks=positions.filter(p=>p.kind==='option'&&(numeric(p.quantity)??0)<0).map(p=>{
   const days=p.expiration?calendarDte(p.expiration,now):NaN;
   const dte=Number.isFinite(days)?days:null;
   const spot=numeric(quotes[tickerOf(p)]),strike=numeric(p.strike),kind=p.putCall?.toUpperCase();
   const itm=spot!==null&&spot>0&&strike!==null&&strike>0&&(kind==='CALL'||kind==='PUT')?(kind==='CALL'?spot>strike:spot<strike):null;
   return {...p,dte,nearExpiration:days>=0&&days<=14,inTheMoney:itm,
    nearMoney:spot!==null&&spot>0&&strike!==null?Math.abs(strike-spot)/spot<=0.02:null};
  });
  return {accountId:account.account_id,coverage,risks};
 });
}
export function rankCandidates<T extends Candidate>(candidates:T[],spot:number,template:ScannerTemplate,now:number,
 costBasis:number|null=null,source:OptionChain['source']='market') {
 if(!scannerTemplates.includes(template)||!Number.isFinite(spot)||spot<=0)return [];
 const dtes=new Map<string,number>();
 const protective=template==='capital-protection'||template==='portfolio-recovery';
 return candidates.flatMap(c=>{
  const dte=dtes.get(c.expiration)??calendarDte(c.expiration,now);
  dtes.set(c.expiration,dte);
  if(c.contractSize!==100||!Number.isFinite(dte)||dte<=0||dte>SCANNER_MAX_DTE||!Number.isFinite(c.strike)||c.strike<=0)return [];
  const premium=source==='theoretical'?c.estimatedPrice:c.bid;
  if(premium==null||!Number.isFinite(premium)||premium<=0)return [];
  let spread:number|null=null;
  if(source==='market'){
   if(c.ask===null||!Number.isFinite(c.ask)||c.ask<premium||(c.openInterest!=null&&c.openInterest<10))return [];
   spread=(c.ask-premium)/(c.ask/2+premium/2);
   if(spread>0.2)return [];
  }
  const otm=(c.kind==='CALL'?c.strike-spot:spot-c.strike)/spot;
  if(otm<0)return [];
  if(c.kind==='CALL'&&(costBasis===null||!Number.isFinite(costBasis)||costBasis<=0||c.strike<costBasis))return [];
  if(protective&&(otm<0.05||(spread!==null&&spread>0.1)))return [];
  if(template==='time-efficiency'&&dte>30)return [];
  const capital=c.kind==='PUT'?c.strike:costBasis!;
  const annualizedYield=premium/capital*365/dte;
  const premiumPerDay=premium*100/dte;
  const score=template==='time-efficiency'?premiumPerDay:
    (protective?otm:annualizedYield)/(1+(spread??0));
  if(![otm,annualizedYield,premiumPerDay,score].every(Number.isFinite))return [];
  return [{...c,dte,spread,otm,premium,annualizedYield,premiumPerDay,score}];
 }).sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol));
}

function callCostBasis(positions:Position[]) {
 let shares=0, totalCost=0;
 for(const position of positions){
  const held=numeric(position.quantity)??0;
  if(held<=0)continue;
  const cost=numeric(position.averageCost);
  if(cost===null||cost<=0)return null;
  shares+=held;
  totalCost+=held*cost;
 }
 const basis=shares>0?totalCost/shares:NaN;
 return Number.isFinite(basis)?basis:null;
}

const usdCurrency=(value:string|null|undefined)=>value?.toUpperCase()==='USD';
const shortPutCollateral=(position:Position)=>reportedShort(position,'PUT')&&usdCurrency(position.currency)
 ?-Number(position.quantity)*Number(position.strike)*multiplierOf(position):0;

/** Account facts for the score, in dollars. Unknown stays null. Call only after verifiedCapacity accepted the account. */
function portfolioContext(account:ScannerAccount,symbol:string,cash:number|null,strikeFloor:number|null) {
 let tickerExposure:number|null=0;
 for(const position of account.positions){
  if(tickerOf(position)!==symbol||numeric(position.quantity)===0)continue;
  const value=reportedShort(position,'PUT')?shortPutCollateral(position):numeric(position.marketValue);
  tickerExposure=value===null||!usdCurrency(position.currency)||tickerExposure===null?null:tickerExposure+Math.abs(value);
 }
 return {equity:numeric(account.balances?.find(b=>usdCurrency(b.currency))?.netValue),tickerExposure,freeCash:cash,
  openPutCollateral:account.positions.reduce((sum,p)=>sum+shortPutCollateral(p),0),
  // Brokers sync one average cost, not purchase lots, so this floor is the average cost and not the true FIFO floor.
  strikeFloor,coverable:true}; // Contracts without free shares never reach the score.
}

/** Implied volatility at the money and the median, for one expiration. */
function volatilityContext(contracts:OptionContract[],spot:number) {
 const quoted=contracts.flatMap(c=>c.impliedVolatility!==null&&c.impliedVolatility>0?[{iv:c.impliedVolatility,gap:Math.abs(c.strike-spot)}]:[]);
 if(!quoted.length)return {median:null,atm:null};
 const sorted=quoted.map(c=>c.iv).sort((a,b)=>a-b),middle=sorted.length>>1;
 return {median:sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2,
  atm:quoted.reduce((a,b)=>b.gap<a.gap?b:a).iv};
}

export function scanPortfolio(chain:OptionChain,accounts:ScannerAccount[],template:ScannerTemplate,kind:ScannerKind,now:number) {
 const spot=chain.underlying?.price;
 const analysis=analyzePortfolio(accounts,spot===undefined?{}:{[chain.symbol]:spot},now,chain.symbol);
 const contracts=chain.contracts.filter(contract=>contract.contractSize===100&&(kind==='all'||contract.kind===kind));
 const volatility=new Map([...new Set(contracts.map(c=>c.expiration))].map(date=>
  [date,volatilityContext(chain.contracts.filter(c=>c.expiration===date),spot??NaN)]));
 const candidates=chain.available&&spot!==undefined?accounts.flatMap(account=>{
  const {shares,cash}=verifiedCapacity(account,chain.symbol,now);
  if(shares===null&&cash===null)return [];
  const availableCalls=Math.floor((shares??0)/100);
  const positions=account.positions.filter(position=>isUsdEquity(position)&&tickerOf(position)===chain.symbol);
  const basis=callCostBasis(positions);
  const portfolio=portfolioContext(account,chain.symbol,cash,basis);
  return rankCandidates(contracts,spot,template,now,basis,chain.source).flatMap(contract=>{
   const maxContracts=contract.kind==='CALL'?availableCalls:Math.floor((cash??0)/Math.round(contract.strike*100));
   if(!Number.isFinite(maxContracts)||maxContracts<1)return [];
   const {median,atm}=volatility.get(contract.expiration)!,iv=contract.impliedVolatility;
   const wheel=scoreContract({kind:contract.kind,strike:contract.strike,spot,dte:contract.dte,bid:contract.bid,ask:contract.ask,
    delta:contract.greeks?.delta??null,gamma:contract.greeks?.gamma,theta:contract.greeks?.theta,iv,
    openInterest:contract.openInterest,volume:contract.volume,chainMedianIv:median,putSkew:iv!==null&&atm!==null?iv-atm:null,
    today:marketDate(now),earningsExempt:funds.has(chain.symbol),portfolio});
   return [{...contract,accountId:account.account_id,account:account.account,maxContracts,wheel}];
  });
 }).sort((a,b)=>(template==='wheel'?b.wheel.wheelScore-a.wheel.wheelScore:0)||b.score-a.score||a.symbol.localeCompare(b.symbol)||a.accountId.localeCompare(b.accountId)):[];
 return {analysis,candidates};
}

export function syncedUnderlyingQuote(accounts:ScannerAccount[],symbol:string):UnderlyingQuote|null {
 let latest:UnderlyingQuote|null=null;
 for(const account of accounts){
  if(!account || !validPositionRows(account.positions))continue;
  const reported=account.account?.dataFreshness?.positionsAsOf;
  const synced=new Date(reported??account.synced_at??NaN).getTime();
  if(account.account?.dataFreshness && !reported)continue;
  for(const position of account.positions){
   if(!isUsdEquity(position)||tickerOf(position)!==symbol)continue;
   const quantity=numeric(position.quantity),value=numeric(position.marketValue);
   if(quantity===null||quantity===0||value===null)continue;
   const price=value/quantity;
   if(!Number.isFinite(price)||price<=0)continue;
   const asOf=Number.isFinite(synced)?new Date(synced).toISOString():null;
   if(!latest||(asOf&&(!latest.asOf||asOf>latest.asOf))){
    latest={price,bid:null,ask:null,source:'Synced brokerage position',asOf};
   }
  }
 }
 return latest;
}
