import type {Pool} from 'pg';
import {authPool} from './auth.ts';
import {appPool, databaseConnectionString} from './db.ts';
import {brokerEncryptionReady, snaptradeConfigured, snaptradeReady} from './services/snaptrade.ts';
import {createOptionChainProvider} from './services/optionChainProvider.ts';
import {tradierKey} from './services/marketDataFeeds.ts';
import {settlementStatus} from './services/leaderboardStore.ts';

async function healthQuery(pool: Pool, text: string, values: string[] = []) {
  const query = {text, values, query_timeout: 4_000};
  return (await pool.query<{ok: boolean}>(query)).rows[0]?.ok === true;
}

const privateTables = [
  'connections', 'accounts', 'strategies', 'strategy_versions', 'snapshots', 'opportunities',
  'approvals', 'orders', 'executions', 'journal', 'audit',
  'broker_users', 'broker_portfolios', 'broker_authorizations', 'ai_portfolio_analyses',
  'strategy_templates', 'wheel_transactions', 'wheel_ledger', 'trade_proposals',
  'trade_proposal_audit', 'alert_rules', 'alert_history', 'user_broker_connections',
];

const safeRole = `
  current_user = $1 AND session_user = $1 AND rolcanlogin
  AND NOT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member = r.oid)
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_database WHERE datname = current_database() AND datdba = r.oid)
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname IN ('public', 'auth_api') AND nspowner = r.oid)
  AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc WHERE pronamespace = 'auth_api'::regnamespace AND proowner = r.oid)
  AND NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relowner = r.oid
  )
  AND NOT pg_catalog.has_any_column_privilege('public.users', 'SELECT,INSERT,UPDATE,REFERENCES')
  AND NOT pg_catalog.has_any_column_privilege('public.sessions', 'SELECT,INSERT,UPDATE,REFERENCES')
  AND NOT pg_catalog.has_table_privilege('public.users', 'DELETE,TRUNCATE,TRIGGER')
  AND NOT pg_catalog.has_table_privilege('public.sessions', 'DELETE,TRUNCATE,TRIGGER')
`;

async function databaseReady() {
  const runtimePool = appPool();
  const sessionPool = authPool();
  const [runtime, auth] = await Promise.all([
    healthQuery(runtimePool, 'SELECT true AS ok'),
    healthQuery(sessionPool, 'SELECT true AS ok'),
  ]);
  return runtime && auth;
}

async function rlsReady() {
  const runtimePool = appPool();
  const sessionPool = authPool();
  const [runtime, auth] = await Promise.all([
    healthQuery(runtimePool, `
      SELECT (${safeRole}
        AND NOT pg_catalog.has_function_privilege('auth_api.read_session(text)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('auth_api.resolve_identity(text,text)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('auth_api.create_session(text,uuid,text,timestamptz)', 'EXECUTE')
        AND NOT pg_catalog.has_function_privilege('auth_api.revoke_session(text)', 'EXECUTE')
        AND NOT pg_catalog.has_column_privilege('public.connections', 'credential_envelope', 'SELECT,INSERT,UPDATE')
        AND NOT pg_catalog.has_any_column_privilege('public.orders', 'INSERT,UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.orders', 'DELETE,TRUNCATE')
        AND NOT pg_catalog.has_any_column_privilege('public.executions', 'INSERT,UPDATE')
        AND NOT pg_catalog.has_table_privilege('public.executions', 'DELETE,TRUNCATE')
        AND (
          SELECT count(*) FROM pg_catalog.pg_class c
          JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = ANY($2::name[])
            AND c.relforcerowsecurity AND pg_catalog.row_security_active(c.oid)
            AND (
              -- Rules for other roles never apply here. 0 is PUBLIC, which does.
              SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid AND p.polroles && ARRAY[r.oid, 0::oid]
            ) = CASE WHEN c.relname IN ('strategy_templates', 'ai_portfolio_analyses') THEN 2 ELSE 1 END
            AND NOT EXISTS (
              SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid AND p.polroles && ARRAY[r.oid, 0::oid]
                AND (p.polroles <> ARRAY[r.oid] OR
                  (p.polqual IS NOT NULL AND pg_get_expr(p.polqual, c.oid) NOT LIKE '%auth_api.current_tenant()%') OR
                  (p.polwithcheck IS NOT NULL AND pg_get_expr(p.polwithcheck, c.oid) NOT LIKE '%auth_api.current_tenant()%'))
            )
        ) = cardinality($2::name[])
        AND auth_api.current_tenant() IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.accounts)
        AND NOT EXISTS (SELECT 1 FROM public.broker_users)
        AND NOT EXISTS (SELECT 1 FROM public.trade_proposals)
        AND NOT EXISTS (SELECT 1 FROM public.strategy_templates)
      ) AS ok FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`,
    ['options_lab_runtime', `{${privateTables.join(',')}}`]),
    healthQuery(sessionPool, `
      SELECT (${safeRole}
        AND NOT pg_catalog.has_function_privilege('auth_api.current_tenant()', 'EXECUTE')
        AND pg_catalog.has_function_privilege('auth_api.resolve_identity(text,text)', 'EXECUTE')
        AND pg_catalog.has_function_privilege('auth_api.create_session(text,uuid,text,timestamptz)', 'EXECUTE')
        AND pg_catalog.has_function_privilege('auth_api.revoke_session(text)', 'EXECUTE')
        AND NOT EXISTS (
          SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relname = ANY($2::name[])
            AND (pg_catalog.has_any_column_privilege(c.oid, 'SELECT,INSERT,UPDATE,REFERENCES') OR
              pg_catalog.has_table_privilege(c.oid, 'DELETE,TRUNCATE,TRIGGER'))
        )
        AND NOT EXISTS (SELECT 1 FROM auth_api.read_session(''))
      ) AS ok FROM pg_catalog.pg_roles r WHERE r.rolname = current_user`,
    ['options_lab_auth', `{${privateTables.join(',')}}`]),
  ]);
  return runtime && auth;
}

type ProbeResult = boolean | 'unconfigured' | 'public_fallback' | 'configured';
type Probe = () => ProbeResult | Promise<ProbeResult>;
type Checks = Record<'database' | 'rls' | 'encryption' | 'marketFeed' | 'snaptrade', Probe>;

function databasesConfigured() {
  return databaseConnectionString('APP_DATABASE_URL') && databaseConnectionString('AUTH_DATABASE_URL');
}

function marketFeedState() {
  createOptionChainProvider(); // Validate the selected provider and environment without consuming a quote.
  return tradierKey() ? 'configured' : 'public_fallback';
}

async function runProbe(probe: Probe) {
  try {
    const result = await probe();
    if (typeof result === 'string') return result;
    if (result) return 'ok';
  } catch {
    // Dependency exceptions can contain connection strings or broker responses.
  }
  return 'failed';
}

export function createHealthCheck({
  database = () => databasesConfigured() ? databaseReady() : 'unconfigured',
  rls = () => databasesConfigured() ? rlsReady() : 'unconfigured',
  encryption = () => process.env.BROKER_ENCRYPTION_KEY?.trim() ? brokerEncryptionReady() : 'unconfigured',
  marketFeed = marketFeedState, snaptrade = () => snaptradeConfigured() ? snaptradeReady() : 'unconfigured',
}: Partial<Checks> = {}, now = () => performance.now(),
  leaderboard: () => Promise<{status: string}> = async () => databasesConfigured() ? settlementStatus() : {status: 'unconfigured'}) {
  async function runChecks() {
    const [databaseStatus, rlsStatus, encryptionStatus, marketFeedStatus, snaptradeStatus, leaderboardSettlement] = await Promise.all([
      runProbe(database), runProbe(rls), runProbe(encryption), runProbe(marketFeed), runProbe(snaptrade),
      // Weekly archive jobs. Reported beside the checks; a late settlement does not degrade the site.
      leaderboard().catch(() => ({status: 'unavailable'})),
    ]);
    const checks = {database: databaseStatus, rls: rlsStatus, encryption: encryptionStatus, marketFeed: marketFeedStatus, snaptrade: snaptradeStatus};
    const core = {demo: true, live: databaseStatus === 'ok' && rlsStatus === 'ok'};
    const status = core.live && !Object.values(checks).includes('failed') ? 'ok' : 'degraded';
    return {status, core, checks, leaderboardSettlement};
  }

  // Coalesce concurrent checks and bound dependency traffic from unauthenticated probes.
  let last: Promise<Awaited<ReturnType<typeof runChecks>>> | undefined;
  let expires = 0;
  return function health() {
    if (!last || now() >= expires) {
      expires = Infinity;
      last = runChecks().finally(() => { expires = now() + 10_000; });
    }
    return last;
  };
}

export const health = createHealthCheck();
