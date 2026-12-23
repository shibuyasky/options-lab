import {settleFinishedWeeks} from '../src/services/leaderboardSettlement.ts';
import {settlementStatus} from '../src/services/leaderboardStore.ts';
import {settleScoreSamples} from '../src/services/scoreSamples.ts';

if(!process.env.DATABASE_URL && process.env.GITHUB_ACTIONS){
  console.log('::warning::Settlement skipped. No archive database configured (GitHub secret DATABASE_URL).');
} else {
  try {
    const done=await settleFinishedWeeks();
    console.log(done.length ? done : 'No finished week or expired carried-over contract to settle.');
  } catch(e) {
    console.error('Settlement failed. The week stays open for the next run.',e.message);
    process.exitCode=1;
  }
  try {
    const samples=await settleScoreSamples();
    console.log('[score sample] '+(samples===null ? 'skipped, migration 020 has not run' : samples+' rows settled'));
  } catch(e) { console.log('::warning::[score sample] not settled',e.code ?? ''); }
  const state=await settlementStatus().catch(()=>null);
  if(!state) console.log('::warning::[leaderboard] status=unavailable (archive unreadable)');
  else {
    console.log(`[leaderboard] week=${state.activeWeek} frozen_rows=${state.frozenMondayRows} status=${state.status}`);
    if(state.status==='week_not_settled') console.log('::warning::'+JSON.stringify({status:state.status,unsettledWeeks:state.unsettledWeeks}));
  }
}
