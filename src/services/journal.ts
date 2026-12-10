import type {PoolClient} from 'pg';
import {audit} from '../db.ts';
import {calendarDay, underlyingTicker, uuid, text, ValidationError} from '../security.ts';
export async function journal(c: PoolClient, u: {id: string}, method: string, path: string, b: Record<string, unknown>) {
  if (method === 'GET' && path === 'journal/list') {
    return (await c.query(`SELECT id, account_id, note, created_at FROM journal
      WHERE user_id=$1 AND account_id IS NOT NULL ORDER BY created_at DESC LIMIT 100`, [u.id])).rows;
  }
  if (method === 'POST' && path === 'journal/create') {
    const accountId = uuid(b.accountId);
    const {id} = await tradeJournal(c, u.id, method, undefined, {accountId, note: b.note});
    return {id};
  }
  return null;
}

const fields = `id, account_id AS "accountId", ticker, strategy, traded_on::text AS "tradedOn", tags,
  note, created_at AS "createdAt", COALESCE(updated_at, created_at) AS "updatedAt"`;

export function journalEntryRoute(path: string) {
  if (path === 'journal') return {id: undefined, allow: ['GET', 'POST']};
  const match = /^journal\/([a-f0-9-]{36})$/i.exec(path);
  if (match) return {id: match[1], allow: ['GET', 'PATCH', 'DELETE']};
  return null;
}

function readTags(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 12) throw new ValidationError('Enter up to 12 tags.');
  const tags = new Map<string, string>();
  for (const raw of value) {
    const tag = text(raw, 32);
    if (/[\r\n\0]/.test(tag)) throw new ValidationError('Enter each tag on a single line.');
    if (!tags.has(tag.toLowerCase())) tags.set(tag.toLowerCase(), tag);
  }
  return [...tags.values()];
}

const entryFields = {
  accountId: {column: 'account_id', parse: (value: unknown) => value === null ? null : uuid(value)},
  ticker: {column: 'ticker', parse: (value: unknown) => value === null ? null : underlyingTicker(value)},
  strategy: {column: 'strategy', parse: (value: unknown) => value === null ? null : text(value, 80)},
  tradedOn: {column: 'traded_on', parse: (value: unknown) => value === null ? null : calendarDay(value, 'trade date')},
  tags: {column: 'tags', parse: readTags},
  note: {column: 'note', parse: (value: unknown) => text(value, 4000)},
};

export async function tradeJournal(c: PoolClient, userId: string, method: string, id: string | undefined,
  body: Record<string, unknown>) {
  if (id !== undefined) uuid(id);
  if (method === 'GET') {
    if (id) return (await c.query(`SELECT ${fields} FROM journal WHERE user_id=$1 AND id=$2`, [userId, id])).rows[0] ?? null;
    return (await c.query(`SELECT ${fields} FROM journal WHERE user_id=$1 ORDER BY created_at DESC, id LIMIT 100`, [userId])).rows;
  }
  if (method === 'DELETE') {
    const {rows: [entry]} = await c.query('DELETE FROM journal WHERE user_id=$1 AND id=$2 RETURNING id', [userId, id]);
    if (!entry) return null;
    await audit(c, userId, 'journal_deleted', {id: entry.id});
    return entry;
  }

  const changes = Object.entries(entryFields)
    .filter(([key]) => Object.hasOwn(body, key))
    .map(([key, field]) => ({column: field.column, value: field.parse(body[key])}));
  if (!changes.length || changes.length !== Object.keys(body).length) throw new ValidationError('Provide valid journal fields.');

  const values = changes.map(change => change.value);
  if (method === 'POST') {
    if (!Object.hasOwn(body, 'note')) throw new ValidationError('Enter a trade note.');
    const columns = changes.map(change => change.column);
    const parameters = changes.map((_, index) => `$${index + 2}`);
    const {rows: [entry]} = await c.query(`INSERT INTO journal (user_id, ${columns.join(', ')})
      VALUES ($1, ${parameters.join(', ')}) RETURNING ${fields}`, [userId, ...values]);
    await audit(c, userId, 'journal_created', {id: entry.id});
    return entry;
  }

  const assignments = changes.map((change, index) => `${change.column}=$${index + 3}`);
  const {rows: [entry]} = await c.query(`UPDATE journal SET ${assignments.join(', ')}, updated_at=statement_timestamp()
    WHERE user_id=$1 AND id=$2 RETURNING ${fields}`, [userId, id, ...values]);
  if (!entry) return null;
  await audit(c, userId, 'journal_updated', {id: entry.id});
  return entry;
}
