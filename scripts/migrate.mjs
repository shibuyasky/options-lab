import { readFile } from 'node:fs/promises';
import pg from 'pg';

const connectionString = process.env.DATABASE_URL?.trim();
const url = URL.parse(connectionString ?? '');
if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !url.hostname || !url.username || url.pathname.length < 2) {
  console.error('Set DATABASE_URL to the direct PostgreSQL URL for the target database owner.');
  process.exitCode = 1;
} else {
  let client;
  try {
    client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
    await client.connect();
    // Once row security is on, every run reapplies 016, because migrate_all.sql resets function grants.
    const {rows: [saved]} = await client.query("SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('public.app_user_state')");
    const stateRls = process.argv.includes('--state-rls') || saved?.relrowsecurity;
    // The same for 019, because 017 lets the site's role publish again.
    const {rows: [job]} = await client.query(`SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.rolname='options_lab_job'
      WHERE p.proname='ul_publish_run' AND has_function_privilege(r.oid,p.oid,'EXECUTE')`);
    const jobRole = process.argv.includes('--job-role') || job;
    // Send each file as one simple query. The SQL owns the transaction boundary.
    for (const file of ['migrate_all.sql', '010_user_accounts.sql', '011_user_state.sql', '012_member_brokers.sql', '013_wheel_realized_stock.sql', '014_user_insights.sql',
      '015_leaderboard_provenance.sql', '017_user_leaderboard.sql', '018_ranked_corporate_actions.sql', '020_score_samples.sql', '021_score_sample_version.sql',
      '022_score_sample_version_check.sql',
      // After 017 and 018, which on every run define the daily job's functions again without it.
      '023_strategy_bots.sql',
      // Deployments older than 6.3 Phase 4 read saved Paper trades without a session and would see none.
      ...(stateRls ? ['016_user_state_rls.sql'] : []), ...(jobRole ? ['019_ul_job_role.sql'] : [])]) {
      await client.query(await readFile(new URL('../database/' + file, import.meta.url), 'utf8'));
    }
    console.log('Options Lab database schema and role grants are up to date.');
  } catch (error) {
    const detail = error?.severity ? error.message : error?.code ?? 'invalid connection settings or file error';
    console.error(`Database migration failed: ${detail}`);
    process.exitCode = 1;
  } finally {
    await client?.end().catch(() => {
      console.error('Could not close the migration database connection.');
      process.exitCode = 1;
    });
  }
}
