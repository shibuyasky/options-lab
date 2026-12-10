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
    const sql = await readFile(new URL('../database/migrate_all.sql', import.meta.url), 'utf8');
    client = new pg.Client({ connectionString, connectionTimeoutMillis: 10_000 });
    await client.connect();
    // Send the file as one simple query. The SQL owns the transaction boundary.
    await client.query(sql);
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
