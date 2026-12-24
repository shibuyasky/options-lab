// Runs the six strategy bots once: simulated fills on real quotes, never a broker order. --dry-run is the default and saves nothing.
import {strategyBots} from '../src/config/strategyBots.ts';

const args = process.argv.slice(2), known = ['--dry-run', '--live-paper', '--allow-closed'];
const live = args.includes('--live-paper'), allowClosed = args.includes('--allow-closed');
const only = args.find(arg => arg.startsWith('--bot='))?.slice(6), bots = strategyBots.filter(bot => !only || bot.strategyId === only);
const stop = message => { console.error(message); process.exit(1); };
if (args.some(arg => !known.includes(arg) && !arg.startsWith('--bot='))) stop('Usage: run-strategy-bots.mjs [--dry-run | --live-paper] [--allow-closed] [--bot=<strategyId>]');
if (live && args.includes('--dry-run')) stop('Choose --dry-run or --live-paper, not both.');
if (live && allowClosed) stop('--allow-closed works only with --dry-run: last-close quotes never fill an order.');
if (!bots.length) stop('Unknown bot. Use one of: ' + strategyBots.map(bot => bot.strategyId).join(', '));

if (process.env.DATABASE_URL) process.env.APP_DATABASE_URL ||= process.env.DATABASE_URL;
const log = line => process.stdout.write(line + '\n');
// Library events name accounts and arrive for every request. This output can be a public log, so only `log` writes to it.
console.info = console.log = console.warn = console.error = () => {};

const {runStrategyBots} = await import('../src/services/botRunner.ts');
const {createBotMarket} = await import('../src/services/botMarket.ts');
const {appPool, databaseConnectionString} = await import('../src/db.ts');

let requests = 0;
const started = Date.now(), market = createBotMarket({allowClosed, fetcher: (...call) => { requests++; return fetch(...call); }});
if (!live) log(`DRY RUN: nothing is saved.${allowClosed ? ' Market hours are ignored and closed-market quotes are the last ones. They may be wide or missing, and a real run would not fill on them.' : ''}\n`);
try {
  const run = await runStrategyBots({dryRun: !live, allowClosed, market, bots, log});
  if (run.status === 'not_ready') log('::warning::Strategy bots skipped. The database, migration 023 or the seeded bot accounts are missing.');
  else log(`${run.tradeDate} ${run.slot ?? 'closed'}: ${run.bots.length} bots, ${requests} market requests, ${Math.round((Date.now() - started) / 1000)} s.${live ? '' : ' Dry run: nothing was saved.'}`);
  const waiting = run.bots.filter(bot => bot.state === 'waiting' || bot.state === 'postponed').length;
  if (live && waiting) log(`::warning::${waiting} bots are not finished. The next run goes on where this one stopped.`);
  if (run.bots.some(bot => bot.state === 'failed')) process.exitCode = 1;
} catch (error) {
  log(`Strategy bots failed (${/^\w{3,40}$/.exec(String(error?.code ?? error?.name))?.[0] ?? 'error'}). Check database access and the market feed.`);
  process.exitCode = 1;
} finally {
  if (databaseConnectionString('APP_DATABASE_URL')) await appPool().end();
}
