export interface Position {
 kind:string; ticker:string;quantity:string|null;averageCost?:string|null;
 putCall?:string|null;strike?:string|null;expiration?:string|null;
}
export interface ScannerAccount {account_id:string;account:{name?:string;number?:string};positions:Position[]}
export interface Candidate {symbol:string;kind:'CALL'|'PUT';strike:number;expiration:string;bid:number|null;ask:number|null;volume?:number|null;openInterest?:number|null}
export const scannerTemplates=['time-efficiency','capital-protection','maximum-income','wheel','portfolio-recovery'] as const;
export type ScannerTemplate=typeof scannerTemplates[number];
const numeric=(v:unknown):number|null => v!==null && v!==undefined && v!=='' && Number.isFinite(Number(v))?Number(v):null;
export function analyzePortfolio(accounts:ScannerAccount[],quotes:Record<string,number>,now:number) {
 return accounts.map(account=>{
  const tickers=[...new Set(account.positions.map(p=>p.ticker))].sort();
  const coverage=tickers.map(ticker=>{
   const shares=account.positions.filter(p=>p.kind!=='option'&&p.ticker===ticker).reduce((n,p)=>n+(numeric(p.quantity)??0),0);
   const shortCalls=account.positions.filter(p=>p.kind==='option'&&p.ticker===ticker&&p.putCall==='CALL'
    && p.expiration && Date.parse(p.expiration+'T23:59:59Z')>=now)
    .reduce((n,p)=>n+Math.max(0,-(numeric(p.quantity)??0)),0);
   const coveredShares=Math.min(Math.max(0,shares),shortCalls*100);
   return {ticker,shares,shortCalls,coveredShares,uncoveredShares:Math.max(0,shares-coveredShares),
    availableContracts:Math.floor(Math.max(0,shares-coveredShares)/100),uncoveredShortCalls:Math.max(0,shortCalls-Math.floor(Math.max(0,shares)/100))};
  });
  const risks=account.positions.filter(p=>p.kind==='option'&&(numeric(p.quantity)??0)<0).map(p=>{
   const dte=p.expiration?Math.ceil((Date.parse(p.expiration+'T23:59:59Z')-now)/86400000):null;
   const spot=numeric(quotes[p.ticker]),strike=numeric(p.strike);
   const itm=spot!==null&&strike!==null?(p.putCall==='CALL'?spot>=strike:spot<=strike):null;
   return {...p,dte,nearExpiration:dte!==null&&dte>=0&&dte<=14,inTheMoney:itm,
    nearMoney:spot!==null&&spot>0&&strike!==null?Math.abs(strike-spot)/spot<=0.02:null};
  });
  return {accountId:account.account_id,coverage,risks};
 });
}
export function rankCandidates(candidates:Candidate[],spot:number,template:ScannerTemplate,now:number,costBasis:number|null=null) {
 if(!scannerTemplates.includes(template)||!Number.isFinite(spot)||spot<=0)return [];
 return candidates.flatMap(c=>{
  const dte=(Date.parse(c.expiration+'T20:00:00Z')-now)/86400000;
  if(!Number.isFinite(dte)||dte<=0||dte>60||!Number.isFinite(c.strike)||c.strike<=0
    || c.bid===null || c.ask===null || !Number.isFinite(c.bid)||!Number.isFinite(c.ask)||c.bid<=0||c.ask<c.bid)return [];
  const spread=(c.ask-c.bid)/((c.ask+c.bid)/2);
  const otm=(c.kind==='CALL'?c.strike-spot:spot-c.strike)/spot;
  if(spread>0.2||otm<0||(c.openInterest!=null&&c.openInterest<10))return [];
  if(c.kind==='CALL'&&(costBasis===null||!Number.isFinite(costBasis)||costBasis<=0||c.strike<costBasis))return [];
  if(['capital-protection','portfolio-recovery'].includes(template)&&(otm<0.05||spread>0.1))return [];
  if(template==='time-efficiency'&&dte>30)return [];
  const capital=c.kind==='PUT'?c.strike:costBasis!;
  const annualizedYield=c.bid/capital*365/dte;
  const premiumPerDay=c.bid*100/dte;
  const score=template==='time-efficiency'?premiumPerDay:
    ['capital-protection','portfolio-recovery'].includes(template)?otm/(1+spread):annualizedYield/(1+spread);
  return [{...c,dte,spread,otm,annualizedYield,premiumPerDay,score}];
 }).sort((a,b)=>b.score-a.score||a.symbol.localeCompare(b.symbol));
}
