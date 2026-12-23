import pg from 'pg';
import type {PoolClient} from 'pg';
const {Pool}=pg;

type DatabaseVariable = 'APP_DATABASE_URL' | 'AUTH_DATABASE_URL' | 'JOB_DATABASE_URL';

export class DatabaseUnavailable extends Error {
  constructor(database: DatabaseVariable) {
    super(database === 'AUTH_DATABASE_URL' ? 'Session database is unavailable.' : 'Workspace database is unavailable.');
  }
}

export function databaseConnectionString(name: DatabaseVariable) {
  const connectionString = process.env[name]?.trim();
  if (!connectionString) return null;
  const url = URL.parse(connectionString);
  if (!url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname || !url.username || url.pathname.length < 2) return null;
  return connectionString;
}

export function createDatabasePool(name: DatabaseVariable, connectionString: string) {
  const pool = new Pool({
    connectionString, max: name === 'APP_DATABASE_URL' ? 10 : 3, connectionTimeoutMillis: 5000,
    query_timeout: name === 'AUTH_DATABASE_URL' ? 5000 : 15_000,
    // Idle timers stop while a Vercel instance is suspended: close idle connections quickly (SEC-10).
    idleTimeoutMillis: 5000,
  });
  pool.on('error', () => console.error(JSON.stringify({event: 'database_idle_connection_error', database: name})));
  // pg-pool listens only on idle clients. A connection lost mid-transaction would otherwise be an uncaught exception;
  // the failed query still rejects for its caller.
  pool.on('connect', client => client.on('error', () => console.error(JSON.stringify({event: 'database_connection_error', database: name}))));
  return pool;
}

let pool: pg.Pool | undefined;
export function appPool() {
  const connectionString = databaseConnectionString('APP_DATABASE_URL');
  if (!connectionString) throw new DatabaseUnavailable('APP_DATABASE_URL');
  return pool ??= createDatabasePool('APP_DATABASE_URL', connectionString);
}
let job: pg.Pool | undefined;
/** Publishes the user leaderboard. Its own role once migration 019 has run; until JOB_DATABASE_URL is set, the site's. */
export function jobPool() {
  const connectionString = databaseConnectionString('JOB_DATABASE_URL');
  return connectionString ? job ??= createDatabasePool('JOB_DATABASE_URL', connectionString) : appPool();
}
export async function tenant<T>(sessionHash: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  return withSession(appPool(), sessionHash, fn);
}

// Both pools need the same transaction-local scope and rollback/discard guarantees.
export const withSession = <T>(pool: pg.Pool, sessionHash: string, fn: (c: PoolClient) => Promise<T>) =>
  scoped(pool, "SELECT set_config('app.session_hash',$1,true)", sessionHash, fn);

/** Leaderboard tables (017). `userId` comes from a verified account or the job's own account list, never from a request. */
export const asUser = <T>(userId: string, fn: (c: PoolClient) => Promise<T>) =>
  scoped(appPool(), "SELECT set_config('app.current_user_id',$1,true)", userId, fn);

/** No database, or migration 017 has not run here. */
export const leaderboardMissing = (error: unknown) => error instanceof DatabaseUnavailable ||
  ['42P01', '42883', '3F000'].includes((error as {code?: string} | null)?.code ?? '');

async function scoped<T>(pool: pg.Pool, setting: string, value: string, fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query('BEGIN');
    await client.query(setting, [value]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // A connection with uncertain transaction state must leave the pool.
      discard = true;
    }
    throw error;
  } finally {
    client.release(discard);
  }
}
export async function audit(c:PoolClient,id:string,event:string,details:object){await c.query('INSERT INTO audit(user_id,event,details) VALUES($1,$2,$3)',[id,event,JSON.stringify(details)]);}
