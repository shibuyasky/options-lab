// Creates the six strategy-bot accounts, each with $100,000 of Ranked Paper. Safe to repeat: what exists stays as it is.
//   DATABASE_URL (the owner's direct URL) and BOT_ACCOUNT_PASSWORD, then: node --experimental-strip-types scripts/seed-strategy-bots.mjs
//   --rotate-password also gives existing bots the new password and signs them out everywhere.
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {strategyBots} from '../src/config/strategyBots.ts';
import {hashPassword} from '../src/services/userAuthStore.ts';

/** A reason the owner can act on. Its text never holds a secret. */
class Refused extends Error {}
const password = process.env.BOT_ACCOUNT_PASSWORD ?? '', rotate = process.argv.includes('--rotate-password');

async function seed(c) {
  // Two runs at once take turns, and neither overlaps a migration.
  await c.query('SELECT pg_advisory_xact_lock(352001, 10)');
  const {rows: [{ready}]} = await c.query("SELECT to_regclass('public.ul_bot_status') IS NOT NULL AS ready");
  if (!ready) throw new Refused('Migration 023 has not run on this database. Run npm run db:migrate first.');
  const created = [], existing = [];
  for (const bot of strategyBots) {
    const {rows: [saved]} = await c.query('SELECT id, bot_strategy_id FROM public.app_users WHERE username=$1', [bot.username]);
    if (saved && saved.bot_strategy_id !== bot.strategyId) throw new Refused(`The username ${bot.username} already belongs to another account.`);
    const id = saved?.id ?? randomUUID();
    if (!saved) {
      await c.query(`INSERT INTO public.app_users(id,username,display_name,password_hash,role,is_bot,bot_strategy_id,bot_strategy_label)
        VALUES($1,$2,$3,$4,'member',true,$5,$6)`, [id, bot.username, bot.displayName, hashPassword(password), bot.strategyId, bot.strategyLabel]);
    } else if (rotate) {
      await c.query('UPDATE public.app_users SET password_hash=$2 WHERE id=$1', [id, hashPassword(password)]);
      await c.query('UPDATE public.app_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
    }
    await c.query('INSERT INTO public.ul_accounts(user_id,opened_at) VALUES($1,now()) ON CONFLICT DO NOTHING', [id]);
    // A bot the owner took off the board stays off.
    if (!(await c.query("SELECT 1 FROM public.ul_enrollments WHERE user_id=$1 AND mode='paper'", [id])).rowCount) {
      await c.query("SELECT set_config('app.current_user_id',$1,true)", [id]);
      await c.query("SELECT auth_api.ul_set_consent('paper',true,$1)", [bot.pseudonym]).catch(error => {
        throw error.code === '23505' ? new Refused(`The public name ${bot.pseudonym} is already taken by another account.`) : error;
      });
    }
    (saved ? existing : created).push(bot.strategyLabel);
  }
  return {created, existing};
}

async function main() {
  if (process.env.RUNNER_DEBUG === '1') throw new Refused('Turn off debug logging first: this run would write to a public log.');
  if (password.length < 16 || password !== password.trim()) {
    throw new Refused('Set BOT_ACCOUNT_PASSWORD to at least 16 characters, without a space or line break at either end.');
  }
  const url = URL.parse(process.env.DATABASE_URL?.trim() ?? '');
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username || url.pathname.length < 2) {
    throw new Refused('Set DATABASE_URL to the direct PostgreSQL URL for the target database owner.');
  }
  const client = new pg.Client({connectionString: process.env.DATABASE_URL.trim(), connectionTimeoutMillis: 10_000});
  try {
    await client.connect();
    await client.query('BEGIN');
    const {created, existing} = await seed(client);
    await client.query('COMMIT');
    if (created.length) console.log(`Created ${created.length} bot accounts: ${created.join(', ')}.`);
    if (existing.length) console.log(`Already there: ${existing.length} (${existing.join(', ')}). ${rotate ? 'Password changed and sessions ended.' : 'Not changed.'}`);
  } finally {
    // Ending the connection rolls back whatever was not committed.
    await client.end().catch(() => {});
  }
}

await main().catch(error => {
  // A PostgreSQL message names no value. Other errors can hold the host, so only their code is shown.
  const reason = error instanceof Refused || error?.severity ? error.message : error?.code ?? 'invalid connection settings';
  console.error('No bot account was created or changed. ' + reason);
  process.exitCode = 1;
});
