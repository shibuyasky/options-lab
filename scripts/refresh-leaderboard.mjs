import {refreshLeaderboard,sampleSnapshots} from '../src/services/leaderboardRefresh.ts';
import {saveSnapshots,settlementStatus} from '../src/services/leaderboardStore.ts';
import {marketState} from '../src/services/marketCalendar.ts';

if(!process.env.DATABASE_URL && process.env.GITHUB_ACTIONS){
  console.log('::warning::Leaderboard skipped. No archive database configured (GitHub secret DATABASE_URL).');
} else {
  const started=Date.now();
  try {
    const batch=await refreshLeaderboard();
    if(batch.length) console.log(batch.map(s=>[s.week_start,s.strategy,s.data_source,s.universe_count,s.total_contracts,s.status]));
    else if(!process.env.DATABASE_URL){
      await saveSnapshots(sampleSnapshots());
      console.log('No new provider snapshot. Existing real cache preserved. Sample Snapshot available for empty weeks.');
    } else if([started,Date.now()].some(at=>marketState(at)!=='open')){
      // A pre-open or late run can find no usable quotes. That is expected, not a failed job.
      console.log('::warning::No new provider snapshot outside the regular session. Permanent archive unchanged.');
    } else {
      console.error('No new provider snapshot. Permanent archive unchanged.');
      process.exitCode=1;
    }
  } catch {
    console.error('Leaderboard refresh failed. Check database access and market feed configuration.');
    process.exitCode=1;
  }
}
if(process.env.DATABASE_URL || !process.env.GITHUB_ACTIONS){
  // The first in-session run of the week freezes the entry marks that settlement scores.
  const state=await settlementStatus().catch(()=>null);
  if(!state) console.log('::warning::[leaderboard] status=unavailable (archive unreadable)');
  else {
    console.log(`[leaderboard] week=${state.activeWeek} frozen_rows=${state.frozenMondayRows} status=${state.status}`);
    if(state.status!=='ok') console.log('::warning::'+JSON.stringify({status:state.status,unsettledWeeks:state.unsettledWeeks}));
  }
}
