import {test} from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {hash, token} from '../src/security.ts';
import {readState, writeState} from '../src/services/userAuthStore.ts';
import {portfolio} from '../src/services/portfolio.ts';

test('each Paper read and write binds its own session on the checked-out auth connection', async t => {
  const old = process.env.AUTH_DATABASE_URL;
  process.env.AUTH_DATABASE_URL = 'postgresql://fixture@localhost/mock';
  t.after(() => {
    if (old === undefined) delete process.env.AUTH_DATABASE_URL;
    else process.env.AUTH_DATABASE_URL = old;
  });
  const actors = [token(), token(), token()];
  let connections = 0;
  const traces: string[][] = [];
  t.mock.method(pg.Pool.prototype, 'connect', async () => {
    const n = connections++, trace: string[] = [];
    traces.push(trace);
    return {
      async query(sql: string, args: unknown[] = []) {
        trace.push(sql.split(' ')[0]);
        if (sql.includes('set_config')) {
          assert.equal(sql, "SELECT set_config('app.session_hash',$1,true)");
          assert.ok(args[0] === hash(actors[n]));
        } else if (sql.includes('public.app_user_state')) {
          assert.equal(args[0], 'member');
          if (n === 2) throw new Error('scope rejected');
          return {rows:[{revision:1,data:{paper:{}}}]};
        }
        return {rows:[]};
      },
      release() { trace.push('release'); },
    };
  });
  assert.equal(await writeState('member', {paper:{}}, 0, actors[0]), 1);
  assert.deepEqual(await readState('member', actors[1]), {paper:{},revision:1});
  await assert.rejects(readState('member', actors[2]), /scope rejected/);
  assert.deepEqual(traces, [
    ['BEGIN','SELECT','INSERT','COMMIT','release'],
    ['BEGIN','SELECT','SELECT','COMMIT','release'],
    ['BEGIN','SELECT','SELECT','ROLLBACK','release'],
  ]);
});

test('portfolio snapshots project only public fields and bind the tenant', async () => {
  const client = {async query(sql: string, args: unknown[]) {
    assert.equal(sql, 'SELECT id,account_id,source,observed_at,received_at,equity,cash,realized_pnl,margin_debit,currency FROM snapshots WHERE user_id=$1 ORDER BY observed_at DESC LIMIT 100');
    assert.deepEqual(args,['member']);
    return {rows:[]};
  }} as unknown as pg.PoolClient;
  assert.deepEqual(await portfolio(client,{id:'member'},'GET','portfolio/snapshots',{}), []);
});
