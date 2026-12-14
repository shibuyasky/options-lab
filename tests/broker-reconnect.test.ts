import test from 'node:test';
import assert from 'node:assert/strict';
import type {PoolClient} from 'pg';
import {seal} from '../src/security.ts';
import {BrokerUnavailable, syncBroker, type snaptradeClient} from '../src/services/snaptrade.ts';

const KEY = 'ab'.repeat(32);
function withKey(t: {after: (fn: () => void) => void}, key = KEY) {
  const previous = process.env.BROKER_ENCRYPTION_KEY;
  process.env.BROKER_ENCRYPTION_KEY = key;
  t.after(() => { if (previous === undefined) delete process.env.BROKER_ENCRYPTION_KEY; else process.env.BROKER_ENCRYPTION_KEY = previous; });
}
const db = (secret: unknown) => ({query: async (sql: string) =>
  sql.startsWith('SELECT user_id') ? {rows: [{user_id: 'ol_x', secret}]} : {rows: []}}) as unknown as PoolClient;
const reconnect = (message: RegExp) => (error: unknown) => error instanceof BrokerUnavailable && error.reconnect === true && message.test(error.message);

test('a disabled link that returns zero investment accounts asks to reconnect', async t => {
  withKey(t);
  t.mock.method(console, 'error', () => {});
  const envelope = seal('secret', 'tenant-a', 'snaptrade', '1', Buffer.from(KEY, 'hex'));
  const client = (disabled: boolean) => ({connections: {listBrokerageAuthorizations: async () => ({data: [{id: 'auth-1', disabled}]})},
    accountInformation: {listAllUserAccounts: async () => ({data: {results: []}})}}) as unknown as ReturnType<typeof snaptradeClient>;
  await assert.rejects(syncBroker(db(envelope), 'tenant-a', client(true)), reconnect(/authorization disabled/));
  // A healthy link with no investment accounts keeps the original, non-reconnect message.
  await assert.rejects(syncBroker(db(envelope), 'tenant-a', client(false)),
    (error: unknown) => error instanceof BrokerUnavailable && !error.reconnect && /No investment accounts/.test(error.message));
});

test('saved credentials that no longer decrypt ask to reconnect', async t => {
  withKey(t);
  // Sealed under a different key, e.g. after a key rotation.
  const foreign = seal('secret', 'tenant-a', 'snaptrade', '1', Buffer.from('cd'.repeat(32), 'hex'));
  await assert.rejects(syncBroker(db(foreign), 'tenant-a', {} as ReturnType<typeof snaptradeClient>), reconnect(/could not be decrypted/));
});
