import {optionDte} from '../market-date.ts';
import {SCANNER_MAX_DTE} from './optionChainProvider.ts';
import type {OptionChain, UnderlyingQuote} from './optionChainProvider.ts';

export interface Position {
 kind:string; ticker:string;quantity:string|null;averageCost?:string|null;
 putCall?:string|null;strike?:string|null;expiration?:string|null;
 currency?:string|null;marketValue?:string|null;multiplier?:number|null;
}
export interface ScannerAccount {
 account_id:string;account:{name?:string;number?:string;dataFreshness?:{positionsAsOf:string|null;balancesAsOf:string|null}};positions:Position[];
 balances?:{currency:string|null;cash:string|null;buyingPower?:string|null}[];synced_at?:string|Date;
}
export interface Candidate {
 symbol:string;kind:'CALL'|'PUT';strike:number;expiration:string;bid:number|null;ask:number|null;
 volume?:number|null;openInterest?:number|null;estimatedPrice?:number|null;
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
const multiplierOf = (position:Position) => Number.isFinite(position.multiplier) && position.multiplier!>0 ? position.multiplier! : 100;
const reportedShort = (position:Position,kind:'CALL'|'PUT') =>
 position.kind==='option' && position.putCall?.toUpperCase()===kind && (numeric(position.quantity)??0)<0;

export function analyzePortfolio(accounts:ScannerAccount[],quotes:Record<string,number>,now:number) {
 return accounts.map(account=>{
  const tickers=[...new Set(account.positions.map(tickerOf).filter(Boolean))].sort();
  const coverage=tickers.map(ticker=>{
   const shares=account.positions.filter(p=>isUsdEquity(p)&&tickerOf(p)===ticker).reduce((n,p)=>n+(numeric(p.quantity)??0),0);
   const calls=account.positions.filter(p=>tickerOf(p)===ticker&&reportedShort(p,'CALL'));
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
   return {ticker,shares,shortCalls,coveredShares,uncoveredShares:Math.max(0,shares-coveredShares),
    availableContracts:Math.floor(Math.max(0,shares-coveredShares)/100),uncoveredShortCalls:Math.max(0,shortCalls-contractsCovered)};
  });
  const risks=account.positions.filter(p=>p.kind==='option'&&(numeric(p.quantity)??0)<0).map(p=>{
   const days=p.expiration?optionDte(p.expiration,now):NaN;
   const dte=Number.isFinite(days)?Math.ceil(days):null;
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
  const dte=dtes.get(c.expiration)??optionDte(c.expiration,now);
  dtes.set(c.expiration,dte);
  if(!Number.isFinite(dte)||dte<=0||dte>SCANNER_MAX_DTE||!Number.isFinite(c.strike)||c.strike<=0)return [];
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

function unreservedCash(account:ScannerAccount) {
 const balance=account.balances?.find(balance=>balance.currency?.toUpperCase()==='USD');
 const cash=numeric(balance?.cash)??0;
 const buyingPower=numeric(balance?.buyingPower)??Infinity;
 const puts=account.positions.filter(position=>reportedShort(position,'PUT')&&
  (!position.currency||position.currency.toUpperCase()==='USD'));
 let reserved=0;
 for(const put of puts){
  const strike=numeric(put.strike);
  if(strike===null||strike<=0)return 0;
  reserved-=Number(put.quantity)*strike*multiplierOf(put);
 }
 return Math.max(0,Math.min(cash-reserved,buyingPower));
}

export function scanPortfolio(chain:OptionChain,accounts:ScannerAccount[],template:ScannerTemplate,kind:ScannerKind,now:number) {
 const spot=chain.underlying?.price;
 const analysis=analyzePortfolio(accounts.map(account=>({...account,
  positions:account.positions.filter(position=>tickerOf(position)===chain.symbol),
 })),spot===undefined?{}:{[chain.symbol]:spot},now);
 const contracts=chain.contracts.filter(contract=>contract.contractSize===100&&(kind==='all'||contract.kind===kind));
 const candidates=chain.available&&spot!==undefined?accounts.flatMap((account,index)=>{
  const freshness=account.account.dataFreshness;
  if(freshness && !freshness.positionsAsOf)return [];
  const coverage=analysis[index].coverage[0];
  const availableCalls=coverage?.availableContracts??0;
  const positions=account.positions.filter(position=>isUsdEquity(position)&&tickerOf(position)===chain.symbol);
  const basis=callCostBasis(positions);
  const availableCash=freshness && !freshness.balancesAsOf?0:unreservedCash(account);
  return rankCandidates(contracts,spot,template,now,basis,chain.source).flatMap(contract=>{
   const maxContracts=contract.kind==='CALL'?availableCalls:Math.floor(availableCash/(contract.strike*100));
   if(!Number.isFinite(maxContracts)||maxContracts<1)return [];
   return [{...contract,accountId:account.account_id,account:account.account,maxContracts}];
  });
 }).sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol)||a.accountId.localeCompare(b.accountId)):[];
 return {analysis,candidates};
}

export function syncedUnderlyingQuote(accounts:ScannerAccount[],symbol:string):UnderlyingQuote|null {
 let latest:UnderlyingQuote|null=null;
 for(const account of accounts){
  const reported=account.account.dataFreshness?.positionsAsOf;
  const synced=new Date(reported??account.synced_at??NaN).getTime();
  if(account.account.dataFreshness && !reported)continue;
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
