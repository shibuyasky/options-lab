// One-time backfill of the three finished December 2026 weeks. Safe to repeat. --force rebuilds earlier backfills only.
import {universe} from '../src/config/leaderboardUniverse.ts';
import {activeWeek,weekEnd} from '../src/services/leaderboardEngine.ts';
import {DECEMBER,backfillWeek,earningsCalendar,weekBars} from '../src/services/leaderboardSettlement.ts';
import {refileLateCaptures,saveSettled} from '../src/services/leaderboardStore.ts';

const force=process.argv.includes('--force');
const weeks=DECEMBER.filter(week=>week<activeWeek());
console.info=()=>{}; // Silences one log line per market request.
const symbols=Object.keys(universe);
const bars=await weekBars(symbols,'2026-10-20',weekEnd(weeks.at(-1)));
const missing=symbols.filter(s=>!bars.get(s)?.length);
if(missing.length>symbols.length*.1) throw Error('Daily prices are missing for '+missing.length+' tickers. Nothing was written.');
if(missing.length) console.log('Skipped, no usable daily prices:',missing.join(' '));
const earnings=await earningsCalendar(weeks[0],weekEnd(weeks.at(-1)));
console.log('Earnings inside the backfill:',[...earnings].map(([t,e])=>t+' '+e.map(x=>x.date.slice(5)+' '+x.time.replace('time-','')).join(',')).join(' · ')||'none');
// Picks captured after Friday's close belong to the coming week. Moving them frees the finished week for its results.
for(const line of await refileLateCaptures()) console.log('Refiled late capture',line);
for(const week of weeks){
  const batch=backfillWeek(week,bars,Date.now(),earnings), saved=await saveSettled(batch,force);
  for(const s of batch) console.log(week,s.strategy,saved.includes(s)?'saved':'kept existing',s.rows.length+' rows',JSON.stringify(s.summary_stats_json));
}
process.exit();
