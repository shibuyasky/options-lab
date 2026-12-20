import {settleFinishedWeeks} from '../src/services/leaderboardSettlement.ts';

if(!process.env.DATABASE_URL && process.env.GITHUB_ACTIONS){
  console.log('Settlement skipped. No archive database configured.');
} else {
  try {
    const done=await settleFinishedWeeks();
    console.log(done.length ? done : 'No finished week to settle.');
  } catch(e) {
    console.error('Settlement failed. The week stays open for the next run.',e.message);
    process.exitCode=1;
  }
}
