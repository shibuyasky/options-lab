import {refreshLeaderboard,sampleSnapshots} from '../src/services/leaderboardRefresh.ts';
import {saveSnapshots} from '../src/services/leaderboardStore.ts';

if(!process.env.DATABASE_URL && process.env.GITHUB_ACTIONS){
  console.log('Leaderboard skipped. No archive database configured.');
} else {
  try {
    const batch=await refreshLeaderboard();
    if(batch.length) console.log(batch.map(s=>[s.week_start,s.strategy,s.data_source,s.universe_count,s.total_contracts,s.status]));
    else if(!process.env.DATABASE_URL){
      await saveSnapshots(sampleSnapshots());
      console.log('No new provider snapshot. Existing real cache preserved. Sample Snapshot available for empty weeks.');
    } else {
      console.error('No new provider snapshot. Permanent archive unchanged.');
      process.exitCode=1;
    }
  } catch {
    console.error('Leaderboard refresh failed. Check database access and market feed configuration.');
    process.exitCode=1;
  }
}
