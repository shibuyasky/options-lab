import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {Activity} from 'snaptrade-typescript-sdk';
import {hash,ValidationError} from '../security.ts';
import {BrokerUnavailable,credentials,lockBrokerSync,logBrokerError,readAccountTransactions,readPortfolio,snaptradeClient,syncBroker} from './snaptrade.ts';
import {DAY_MS} from '../market-date.ts';
import {brokerJournalEntry,JOURNALED_ACTIONS,settleProvisional,shareJournalEntry,upsertAutoJournal,type ShareJournalEvent,type BrokerJournalCycle} from './journal.ts';
import {actions,contractKey,groupKey,tradeDate,reconcileWheelCycles,putCycleResults,cumulativeWheelPremium,
  wheelMetrics as metrics,type WheelEvent,type Contract,type Cycle,type OpenOption,type Status} from '../../packages/wheel-engine/src/ledger.ts';
export {tradeDate,reconcileWheelCycles,putCycleResults,cumulativeWheelPremium,type WheelEvent};
export const wheelMetrics=(cycle:Parameters<typeof metrics>[0],now=Date.now())=>metrics(cycle,now);

const tickerPattern=/^[A-Z][A-Z0-9.-]{0,14}$/;
const currencyPattern=/^[A-Z]{3}$/;
const equityKinds=new Set(['stock','etf','adr','preferred_stock','cef']);

function numeric(value:unknown) {
  if(typeof value!=='number' && (typeof value!=='string'||!value.trim())) return null;
  const number=Number(value);
  return Number.isFinite(number)?number:null;
}

function contract(kind:unknown,strike:unknown,expiration:unknown,multiplier:unknown):Contract|null {
  const price=numeric(strike), size=numeric(multiplier);
  if((kind!=='PUT'&&kind!=='CALL')||price===null||price<=0||size===null||!Number.isSafeInteger(size)||size<=0||
    typeof expiration!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(expiration)||expiration.startsWith('0000-')||
    !Number.isFinite(Date.parse(expiration))||new Date(expiration).toISOString().slice(0,10)!==expiration) return null;
  return {kind,strike:price,expiration,multiplier:size};
}

// Activity permits broker extensions. A transaction id identifies a fill, never a combo.
function comboLink(activity:Activity) {
  const link=activity.combo_id??activity.roll_id??(activity.is_combo===true?activity.order_id:null);
  return typeof link==='string'&&link.trim()?link.trim():undefined;
}

function explicitVoid(activity:Activity) {
  return activity.voided===true||activity.is_void===true||activity.status==='VOIDED'||activity.status==='VOID'||
    activity.type==='VOID'||activity.type==='VOIDED';
}

/** Normalize brokerage fills and lifecycle events, retaining distinct fills even without a provider ID. */
export function normalizeWheelTransactions(activities:readonly Activity[]):WheelEvent[] {
  const events=new Map<string,WheelEvent>(), occurrences=new Map<string,number>();
  for(const activity of activities) {
    if(!activity) continue;
    const instrument=activity.instrument;
    if(instrument?.kind!=='option'||!Object.hasOwn(actions,activity.type)) continue;
    if(activity.priced_in&&activity.priced_in.kind!=='cash') continue;
    const action=actions[activity.type as keyof typeof actions];
    const ticker=instrument.underlying?.symbol?.trim().toUpperCase();
    const currency=activity.priced_in?.kind==='cash'?activity.priced_in.code:instrument.underlying?.currency;
    const option=contract(instrument.option_type,instrument.strike_price,instrument.expiration_date,instrument.multiplier);
    const units=Math.abs(numeric(activity.units)??0), date=Date.parse(activity.date);
    if(!ticker||!tickerPattern.test(ticker)||typeof currency!=='string'||!currencyPattern.test(currency)||
      !option||!Number.isSafeInteger(units)||units<1||!Number.isSafeInteger(units*option.multiplier)||
      !Number.isFinite(units*option.multiplier*option.strike)||!Number.isFinite(date)) continue;
    // Strikes and cash flows must use the same denomination.
    if(instrument.underlying?.currency && instrument.underlying.currency!==currency) continue;

    const fee=Math.abs(numeric(activity.fee)??0);
    const price=numeric(activity.price);
    const amount=numeric(activity.amount);
    // Normalize negative zero so repeated zero-fee expirations match their JSONB history.
    let netPremium=fee?-fee:0;
    if(action==='open'||action==='sell'||action==='close'||action==='buy') {
      const credit=action==='open'||action==='sell';
      if(price!==null&&price>=0) netPremium+=(credit?1:-1)*price*units*option.multiplier;
      else if(amount!==null&&(credit?amount>=0:amount<=0)) netPremium=amount;
      else continue;
    }
    if(!Number.isFinite(netPremium)) continue;
    const event={ticker,currency,date:new Date(date).toISOString(),action,contract:option,contracts:units,netPremium};
    let id:string;
    if(activity.transaction_id) id='tx:'+activity.transaction_id;
    else {
      const fingerprint=hash(JSON.stringify(event));
      const occurrence=(occurrences.get(fingerprint)??0)+1;
      occurrences.set(fingerprint,occurrence);
      id='fill:'+fingerprint+':'+occurrence;
    }
    const comboId=comboLink(activity);
    events.set(id,{id,...event,...(comboId?{comboId}:{}),...(explicitVoid(activity)?{voided:true}:{})});
  }
  return [...events.values()];
}

/**
 * Share backfill version. Raising it re-runs the share backfill once per account, even for fills already stored.
 * v2: a year of share fills, plus every fill (any age) for tickers still held, so an older buy like GEMI appears.
 */
const SHARE_BACKFILL=2;
const SHARE_BACKFILL_MS=365*DAY_MS;

/** Share BUY/SELL fills (e.g. BUY 300 GEMI). Stored beside option fills for dedup, but never part of Wheel cycle math. */
export function normalizeShareTransactions(activities:readonly Activity[]):ShareJournalEvent[] {
  const events=new Map<string,ShareJournalEvent>(), occurrences=new Map<string,number>();
  for(const activity of activities) {
    const instrument=activity?.instrument;
    if(!instrument||!equityKinds.has(instrument.kind)||(activity.type!=='BUY'&&activity.type!=='SELL')) continue;
    if(activity.priced_in&&activity.priced_in.kind!=='cash') continue;
    const ticker=String((instrument as {symbol?:unknown}).symbol??'').trim().toUpperCase();
    const currency=activity.priced_in?.kind==='cash'?activity.priced_in.code:(instrument as {currency?:string|null}).currency;
    const shares=Math.abs(numeric(activity.units)??0), date=Date.parse(activity.date);
    if(!tickerPattern.test(ticker)||typeof currency!=='string'||!currencyPattern.test(currency)||!(shares>0)||
      !Number.isFinite(shares)||!Number.isFinite(date)) continue;
    const price=numeric(activity.price), amount=numeric(activity.amount);
    const event={ticker,currency,date:new Date(date).toISOString(),action:activity.type==='BUY'?'share_buy' as const:'share_sell' as const,
      shares,price:price!==null&&price>=0?price:null,amount};
    let id:string;
    if(activity.transaction_id) id='tx:'+activity.transaction_id;
    else {
      const fingerprint=hash(JSON.stringify(event));
      const occurrence=(occurrences.get(fingerprint)??0)+1;
      occurrences.set(fingerprint,occurrence);
      id='share:'+fingerprint+':'+occurrence;
    }
    // The backfill marker is added after the fingerprint, so it never changes a fill's id.
    events.set(id,{id,...event,backfill:SHARE_BACKFILL,...(explicitVoid(activity)?{voided:true}:{})});
  }
  return [...events.values()];
}
type LedgerEvent=WheelEvent|ShareJournalEvent;
const optionFill=(event:LedgerEvent):event is WheelEvent=>'contract' in event;

interface LedgerRow {
  account_id:string; cycle_id:string; ticker:string; currency:string; status:Status;
  started_at:Date; closed_at:Date|null; shares:string; share_cost:string; realized_stock:string; capital:string;
  net_premium:string; rolled_contracts:string; open_options:OpenOption[]; tracked:boolean;
}

type SyncedAccount=Awaited<ReturnType<typeof readPortfolio>>['accounts'][number];

function snapshotMatches(cycle:Cycle,account:SyncedAccount|undefined) {
  if(!account || (account.account.dataFreshness && !account.account.dataFreshness.positionsAsOf)) return false;
  const positions=account.positions.filter(p=>p.ticker?.toUpperCase()===cycle.ticker&&p.currency===cycle.currency);
  const shares=positions.filter(p=>equityKinds.has(p.kind)).reduce((total,p)=>total+(numeric(p.quantity)??0),0);
  if(shares<cycle.shares) return false;
  const options=new Map<string,number>();
  for(const position of positions) {
    if(position.kind!=='option') continue;
    const option=contract(position.putCall,position.strike,position.expiration,position.multiplier??100);
    if(!option) continue;
    const key=contractKey(option);
    options.set(key,(options.get(key)??0)-(numeric(position.quantity)??0));
  }
  return cycle.openOptions.every(leg=>(options.get(contractKey(leg))??0)>=leg.contracts);
}

export async function readWheelLedger(c:PoolClient,tenantId:string) {
  const {accounts,connected}=await readPortfolio(c,tenantId);
  const byAccount=new Map(accounts.map(account=>[account.account_id,account]));
  const {rows}=await c.query<LedgerRow>(`SELECT account_id,cycle_id,ticker,currency,status,started_at,closed_at,
    shares,share_cost,realized_stock,capital,net_premium,rolled_contracts,open_options,tracked
    FROM wheel_ledger WHERE tenant_id=$1 AND reconciled ORDER BY started_at DESC,account_id,cycle_id`,[tenantId]);
  const now=Date.now();
  const totals=new Map<string,number>();
  const cycles=rows.map(row=>{
    const cycle:Cycle={
      id:row.cycle_id,ticker:row.ticker,currency:row.currency,status:row.status,
      startedAt:row.started_at.toISOString(),closedAt:row.closed_at?.toISOString()??null,shares:Number(row.shares),
      shareCost:Number(row.share_cost),realizedStock:Number(row.realized_stock??0),capital:Number(row.capital),netPremium:Number(row.net_premium),
      rolledContracts:Number(row.rolled_contracts),openOptions:row.open_options,
    };
    if(row.tracked) totals.set(cycle.currency,(totals.get(cycle.currency)??0)+cycle.netPremium);
    const account=byAccount.get(row.account_id);
    return {...cycle,...wheelMetrics(cycle,now),accountId:row.account_id,account:account?.account??{},
      tracked:row.tracked,positionsMatch:cycle.closedAt?null:snapshotMatches(cycle,account)};
  });
  const tracked=new Map<string,Set<string>>();
  for(const cycle of cycles) {
    if(!cycle.tracked) continue;
    const ids=tracked.get(cycle.accountId)??new Set();
    ids.add(cycle.id);
    tracked.set(cycle.accountId,ids);
  }
  const groups=new Map<string,WheelEvent[]>();
  if(tracked.size) {
    const {rows:transactions}=await c.query<{account_id:string;event:WheelEvent}>(`
      SELECT account_id,event FROM wheel_transactions WHERE tenant_id=$1 AND account_id=ANY($2::text[]) AND event ? 'contract'`,
      [tenantId,[...tracked.keys()]]);
    for(const {account_id,event} of transactions) {
      if(!optionFill(event)) continue;
      const history=groups.get(account_id)??[];
      history.push(event);
      groups.set(account_id,history);
    }
  }
  const premiumHistory=cumulativeWheelPremium([...groups].flatMap(([accountId,history])=>
    reconcileWheelCycles(history,true).filter(cycle=>tracked.get(accountId)?.has(cycle.id))
      .flatMap(cycle=>(cycle.premiumEvents??[]).map(event=>({...event,currency:cycle.currency})))));
  return {connected,cycles,premiumHistory,premiumTotals:[...totals].map(([currency,netPremium])=>({currency,netPremium}))};
}

// On an account's first import only trades from the last week are journaled, so history does not flood the journal.
const FIRST_IMPORT_JOURNAL_MS=7*DAY_MS;
async function saveAccountCycles(c:PoolClient,tenantId:string,accountId:string,events:LedgerEvent[],now=Date.now(),
  held:ReadonlySet<string>=new Set(),voidIds:ReadonlySet<string>=new Set()) {
  const stored=(await c.query<{source_id:string;event?:LedgerEvent}>(
    'SELECT source_id,event FROM wheel_transactions WHERE tenant_id=$1 AND account_id=$2',[tenantId,accountId])).rows;
  const known=new Map(stored.map(row=>[row.source_id,row.event] as const));
  // Explicit tombstones can omit the instrument and price. A missing history row is never a void.
  const incoming=new Map(events.map(event=>[event.id,event] as const));
  for(const id of voidIds) {
    const prior=known.get(id)??incoming.get(id);
    if(prior) incoming.set(id,{...prior,voided:true});
  }
  events=[...incoming.values()];
  const affected=new Set<string>(), correctedShares=new Set<string>();
  for(const event of events) {
    const previous=known.get(event.id);
    if(!previous||isDeepStrictEqual(previous,event)) continue;
    if(!optionFill(previous)&&!optionFill(event)) {
      correctedShares.add(event.id);
      continue;
    }
    affected.add(groupKey(previous.ticker,previous.currency));
    affected.add(groupKey(event.ticker,event.currency));
  }
  // Rebuild existing auto rows only. Preserve first-import windows, user notes and manual entries.
  const ref=(event:LedgerEvent)=>`broker:${accountId}:${event.id}`;
  const targets=stored.flatMap(({event})=>{
    if(!event) return [];
    const changed=optionFill(event)?affected.has(groupKey(event.ticker,event.currency)):correctedShares.has(event.id);
    return changed?[ref(event)]:[];
  });
  const refresh=new Set(targets.length?(await c.query<{source_ref:string}>(
    "SELECT source_ref FROM journal WHERE user_id=$1 AND source='broker' AND source_ref=ANY($2::text[])",
    [tenantId,targets])).rows.map(row=>row.source_ref):[]);
  // Shares arrived later than options: an account's first share import also journals only the last week.
  // Backfilled already: some share fill was stored under the current backfill version.
  const sharesKnown=stored.some(row=>row.event&&!optionFill(row.event)&&(row.event as ShareJournalEvent).backfill===SHARE_BACKFILL);
  await c.query(`INSERT INTO wheel_transactions (tenant_id,account_id,source_id,event)
    SELECT $1,$2,event->>'id',event FROM jsonb_array_elements($3::jsonb) AS item(event)
    ON CONFLICT (tenant_id,account_id,source_id) DO UPDATE SET event=EXCLUDED.event
    WHERE wheel_transactions.event IS DISTINCT FROM EXCLUDED.event`,[tenantId,accountId,JSON.stringify(events)]);
  const {rows}=await c.query<{event:WheelEvent}>(
    "SELECT event FROM wheel_transactions WHERE tenant_id=$1 AND account_id=$2 AND event ? 'contract'",[tenantId,accountId]);
  const history=rows.map(row=>row.event).filter(optionFill);
  const advice=new Map<string,BrokerJournalCycle>();
  const cycles=reconcileWheelCycles(history,false,advice);
  await c.query(`UPDATE wheel_ledger SET reconciled=false
    WHERE tenant_id=$1 AND account_id=$2 AND reconciled AND NOT (cycle_id=ANY($3::text[]))`,
    [tenantId,accountId,cycles.map(cycle=>cycle.id)]);
  await c.query(`INSERT INTO wheel_ledger
    (tenant_id,account_id,cycle_id,ticker,currency,status,started_at,closed_at,shares,share_cost,realized_stock,capital,net_premium,
      rolled_contracts,open_options)
    SELECT $1,$2,id,ticker,currency,status,"startedAt","closedAt",shares,"shareCost","realizedStock",capital,"netPremium",
      "rolledContracts","openOptions"
    FROM jsonb_to_recordset($3::jsonb) AS cycle(id text,ticker text,currency text,status text,
      "startedAt" timestamptz,"closedAt" timestamptz,shares bigint,"shareCost" numeric,"realizedStock" numeric,capital numeric,
      "netPremium" numeric,"rolledContracts" bigint,"openOptions" jsonb)
    ON CONFLICT (tenant_id,account_id,cycle_id) DO UPDATE SET
      ticker=EXCLUDED.ticker,currency=EXCLUDED.currency,status=EXCLUDED.status,started_at=EXCLUDED.started_at,
      closed_at=EXCLUDED.closed_at,shares=EXCLUDED.shares,share_cost=EXCLUDED.share_cost,realized_stock=EXCLUDED.realized_stock,capital=EXCLUDED.capital,
      net_premium=EXCLUDED.net_premium,rolled_contracts=EXCLUDED.rolled_contracts,open_options=EXCLUDED.open_options,
      reconciled=true,reconciled_at=statement_timestamp()`,[tenantId,accountId,JSON.stringify(cycles)]);
  const recent=(event:LedgerEvent,seen:boolean)=>!known.has(event.id)&&(seen||now-Date.parse(event.date)<=FIRST_IMPORT_JOURNAL_MS);
  // Backfill journals by window, not by "already stored", so fills imported before the wider window are picked up.
  // Re-journaling a fill only refreshes its own row (same source_ref); notes are kept.
  const shareDue=(event:ShareJournalEvent)=>refresh.has(ref(event))||(!event.voided&&(sharesKnown ? !known.has(event.id) :
    held.has(event.ticker)||now-Date.parse(event.date)<=SHARE_BACKFILL_MS));
  for(const event of (events.filter(event=>!optionFill(event)) as ShareJournalEvent[]).filter(shareDue)) {
    const tradedOn=tradeDate(event.date);
    await upsertAutoJournal(c,tenantId,shareJournalEntry(accountId,event,tradedOn),
      refresh.has(ref(event))?'':await settleProvisional(c,tenantId,accountId,event.ticker,tradedOn));
  }
  const seen=stored.some(row=>!row.event||optionFill(row.event));
  const results=putCycleResults(cycles);
  for(const event of history) {
    const updating=refresh.has(ref(event));
    if(!updating&&(event.voided||!recent(event,seen))) continue;
    if(!JOURNALED_ACTIONS.has(event.action)) continue;
    const entry=brokerJournalEntry(accountId,event,advice.get(event.id)??null,tradeDate(event.date),results.get(event.id)??null);
    if(entry) await upsertAutoJournal(c,tenantId,entry,updating?'':await settleProvisional(c,tenantId,accountId,event.ticker,tradeDate(event.date)));
  }
}

export async function refreshWheelLedger(c:PoolClient,tenantId:string,client?:ReturnType<typeof snaptradeClient>) {
  // Serialize against position sync as well as concurrent ledger refreshes.
  await lockBrokerSync(c,tenantId);
  const {accounts}=await readPortfolio(c,tenantId);
  if(!accounts.length) return null;
  client??=snaptradeClient();
  const auth=await credentials(c,tenantId,false,client);
  if(!auth) return null;
  for(const {account_id,positions} of accounts) {
    let activities:Activity[];
    try { activities=await readAccountTransactions(client,auth,account_id); }
    catch { throw new BrokerUnavailable('Could not import SnapTrade transaction history'); }
    // Tickers still held as shares: their buys are journaled whatever their age.
    const held=new Set((positions??[]).filter(p=>p.kind!=='option'&&Number(p.quantity)>0).map(p=>String(p.ticker??'').toUpperCase()));
    const voidIds=new Set(activities.flatMap(a=>a?.transaction_id&&explicitVoid(a)?['tx:'+a.transaction_id]:[]));
    await saveAccountCycles(c,tenantId,account_id,[...normalizeWheelTransactions(activities),...normalizeShareTransactions(activities)],Date.now(),held,voidIds);
  }
  return readWheelLedger(c,tenantId);
}

/**
 * POST brokers/sync: holdings first, then a best-effort fill import so the Trade Journal fills itself.
 * Each step runs in its own transaction (`run`), so a transaction-history outage never undoes the holdings sync.
 */
export async function syncWithJournal(run:<T>(work:(c:PoolClient)=>Promise<T>)=>Promise<T>,tenantId:string,client=snaptradeClient()) {
  const portfolio=await run(c=>syncBroker(c,tenantId,client));
  try {
    await run(c=>refreshWheelLedger(c,tenantId,client));
    return {...portfolio,journal:{imported:true}};
  } catch(error) {
    logBrokerError('sync.journal',error);
    return {...portfolio,journal:{imported:false,
      message:'Holdings synced. Broker transaction history is unavailable right now; the journal catches up on the next sync.'}};
  }
}

export async function updateWheelTracking(c:PoolClient,tenantId:string,body:Record<string,unknown>) {
  const {accountId,cycleId,tracked}=body;
  if(typeof accountId!=='string'||!accountId.trim()||accountId.length>200||
     typeof cycleId!=='string'||!/^[a-f0-9]{64}$/.test(cycleId)||typeof tracked!=='boolean') {
    throw new ValidationError('Provide an accountId, cycleId, and tracked boolean.');
  }
  const result=await c.query(`UPDATE wheel_ledger SET tracked=$4
    WHERE tenant_id=$1 AND account_id=$2 AND cycle_id=$3 AND reconciled`,[tenantId,accountId,cycleId,tracked]);
  return result.rowCount?readWheelLedger(c,tenantId):null;
}
