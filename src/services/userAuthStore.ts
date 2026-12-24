import {randomBytes,randomUUID,scryptSync,timingSafeEqual} from 'node:crypto';
import {authPool} from '../auth.ts';
import {databaseConnectionString,withSession} from '../db.ts';
import {hash,token} from '../security.ts';
import type {Identity} from '../types.ts';

export const SESSION_DAYS = 14;
const sessionMs = SESSION_DAYS * 86_400_000;

export class AccountError extends Error {
  readonly status: number; readonly code: string; readonly field?: string;
  constructor(status: number, code: string, message: string, field?: string) {
    super(message);
    this.status = status; this.code = code; this.field = field;
  }
}

type Row = {id: string; username: string; display_name: string; email: string | null; password_hash: string;
  role: 'owner' | 'member'; status: 'active' | 'disabled'; created_at: Date; last_login_at: Date | null; login_count: number;
  // Absent until migration 014 has run.
  last_seen_at?: Date | null; leaderboard_opt_in?: boolean;
  // Absent until migration 023 has run. Only scripts/seed-strategy-bots.mjs sets them.
  is_bot?: boolean; bot_strategy_id?: string | null; bot_strategy_label?: string | null};
type Listed = Row & {active_sessions: number};
type Saved = {data: object; revision: number; updated_at?: Date};
type Live = {connected: boolean; last_synced_at: Date | null; closed_cycles: number; open_cycles: number; wins: number;
  net_premium: string | number; realized_stock: string | number};
const SEEN_MS = 5 * 60_000;

const cost = {N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024};
export function hashPassword(password: string, salt = randomBytes(16)) {
  return 'scrypt$' + salt.toString('base64url') + '$' + scryptSync(password.normalize('NFKC'), salt, 32, cost).toString('base64url');
}
export function verifyPassword(password: string, stored: string) {
  const [, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64url');
  return timingSafeEqual(scryptSync(password.normalize('NFKC'), Buffer.from(salt, 'base64url'), expected.length, cost), expected);
}

const listed = (name: string, value: string | null) =>
  !!value && (process.env[name] ?? '').toLowerCase().split(',').some(entry => entry.trim() === value);
const ownerListed = (user: {username: string; email: string | null}) =>
  listed('OWNER_USERNAMES', user.username) || listed('OWNER_EMAILS', user.email);
/** Owner needs both the stored role and a place on the server's owner list, so removing either one demotes at once. */
const roleOf = (row: Row) => row.role === 'owner' && ownerListed(row) ? 'owner' as const : 'member' as const;
const iso = (value: Date | null) => value && new Date(value).toISOString();
const botOf = (row: Row) => row.is_bot ? {strategyId: row.bot_strategy_id!, strategyLabel: row.bot_strategy_label!} : null;
const publicUser = (row: Row) => ({id: row.id, displayName: row.display_name, username: row.username, email: row.email,
  role: roleOf(row), createdAt: iso(row.created_at), lastLoginAt: iso(row.last_login_at),
  ...(row.is_bot && {bot: botOf(row)!})});
export type Account = ReturnType<typeof publicUser>;

type Session = {tokenHash: string; agent: string};
const taken = (field: string) => new AccountError(409, 'account_taken',
  field === 'email' ? 'That email already has an account.' : 'That username is taken.', field);

// Session creation shares one statement with the account change, so neither can exist without the other.
const addSession = (n: number) => `INSERT INTO app_sessions(user_id,token_hash,expires_at,user_agent)
  SELECT id,$${n},now()+interval '${SESSION_DAYS} days',$${n + 1} FROM u`;
const postgres = {
  async create(u: Row, s: Session): Promise<Row> {
    try {
      const {rows} = await authPool().query(`WITH u AS (INSERT INTO app_users(id,username,display_name,email,password_hash,role,last_login_at,login_count)
        VALUES($1,$2,$3,$4,$5,$6,now(),1) RETURNING *), s AS (${addSession(7)}) SELECT * FROM u`,
        [u.id, u.username, u.display_name, u.email, u.password_hash, u.role, s.tokenHash, s.agent]);
      return rows[0];
    } catch (error) {
      const {code, constraint} = error as {code?: string; constraint?: string};
      if (code === '23505') throw taken(constraint === 'app_users_email_key' ? 'email' : 'username');
      throw error;
    }
  },
  async find(identifier: string): Promise<Row | undefined> {
    return (await authPool().query('SELECT * FROM app_users WHERE username=$1 OR email=$1', [identifier])).rows[0];
  },
  async start(id: string, s: Session): Promise<Row | undefined> {
    return (await authPool().query(`WITH u AS (UPDATE app_users SET last_login_at=now(),login_count=login_count+1
      WHERE id=$1 AND status='active' RETURNING *), s AS (${addSession(2)}) SELECT * FROM u`, [id, s.tokenHash, s.agent])).rows[0];
  },
  async read(tokenHash: string): Promise<Row | undefined> {
    return (await authPool().query(`SELECT u.* FROM app_sessions s JOIN app_users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND u.status='active'`, [tokenHash])).rows[0];
  },
  async byId(id: string): Promise<Row | undefined> {
    return (await authPool().query('SELECT * FROM app_users WHERE id=$1', [id])).rows[0];
  },
  async seen(id: string) {
    await authPool().query(`UPDATE app_users SET last_seen_at=now()
      WHERE id=$1 AND (last_seen_at IS NULL OR last_seen_at<now()-interval '5 minutes')`, [id]);
  },
  async live(ownerHash: string, id: string): Promise<Live | undefined> {
    return (await authPool().query('SELECT * FROM auth_api.owner_live_summary($1,$2)', [ownerHash, id])).rows[0];
  },
  async workspace(tokenHash: string): Promise<Identity | undefined> {
    return (await authPool().query('SELECT * FROM auth_api.account_workspace($1)', [tokenHash])).rows[0];
  },
  async revoke(tokenHash: string) {
    await authPool().query('UPDATE app_sessions SET revoked_at=now() WHERE token_hash=$1 AND revoked_at IS NULL', [tokenHash]);
  },
  async revokeAll(id: string) {
    await authPool().query('UPDATE app_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id]);
  },
  async status(id: string, status: Row['status']) {
    return (await authPool().query('UPDATE app_users SET status=$2 WHERE id=$1 RETURNING id', [id, status])).rows.length > 0;
  },
  async state(id: string, sessionHash: string, ownerRead = false): Promise<Saved | undefined> {
    const read = (source: string) => withSession(authPool(), sessionHash,
      async c => (await c.query<Saved>('SELECT data,revision,updated_at FROM ' + source, [id])).rows[0]);
    const own = 'public.app_user_state WHERE user_id=$1';
    if (!ownerRead) return read(own);
    // 42883: migration 016 has not run here, so row security is off and the owner check in accountSources is the gate.
    return read('auth_api.owner_paper_state($1)').catch(error => {
      if ((error as {code?: string}).code === '42883') return read(own);
      throw error;
    });
  },
  async saveState(id: string, data: object, revision: number, sessionHash: string): Promise<number | undefined> {
    return withSession(authPool(), sessionHash, async c => (await c.query<{revision:number}>(`INSERT INTO public.app_user_state AS s(user_id,data,revision) VALUES($1,$2,1)
      ON CONFLICT(user_id) DO UPDATE SET data=excluded.data,revision=s.revision+1,updated_at=now()
      WHERE s.revision=$3 RETURNING revision`, [id, JSON.stringify(data), revision])).rows[0]?.revision);
  },
  // shortcut: reads every account, page and aggregate in SQL past a few thousand.
  async all(): Promise<Listed[]> {
    return (await authPool().query(`SELECT u.*,(SELECT count(*)::int FROM app_sessions s
      WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at>now()) active_sessions FROM app_users u`)).rows;
  },
};

const users = new Map<string, Row>();
const sessions = new Map<string, {userId: string; expires: number}>();
const states = new Map<string, Saved>();
/** Local runs and CI without a database. Lasts for this process. */
const memory: typeof postgres = {
  async create(u, s) {
    for (const other of users.values()) {
      if (other.username === u.username) throw taken('username');
      if (u.email && other.email === u.email) throw taken('email');
    }
    users.set(u.id, {...u, last_login_at: new Date(), login_count: 1, last_seen_at: null, leaderboard_opt_in: false});
    sessions.set(s.tokenHash, {userId: u.id, expires: Date.now() + sessionMs});
    return users.get(u.id)!;
  },
  async find(identifier) { return [...users.values()].find(u => u.username === identifier || u.email === identifier); },
  async start(id, s) {
    const user = users.get(id);
    if (user?.status !== 'active') return undefined;
    user.last_login_at = new Date();
    user.login_count++;
    sessions.set(s.tokenHash, {userId: id, expires: Date.now() + sessionMs});
    return user;
  },
  async read(tokenHash) {
    const session = sessions.get(tokenHash), user = session && session.expires > Date.now() ? users.get(session.userId) : undefined;
    return user?.status === 'active' ? user : undefined;
  },
  async byId(id) { return users.get(id); },
  async seen(id) {
    const user = users.get(id);
    if (user) user.last_seen_at = new Date();
  },
  // No database, so no broker or ledger to total.
  async live() { return {connected: false, last_synced_at: null, closed_cycles: 0, open_cycles: 0, wins: 0, net_premium: 0, realized_stock: 0}; },
  async workspace(tokenHash) {
    const user = await memory.read(tokenHash);
    return user && {id: user.id, role: 'member' as const, assurance: 'password'};
  },
  async revoke(tokenHash) { sessions.delete(tokenHash); },
  async revokeAll(id) { for (const [key, session] of sessions) if (session.userId === id) sessions.delete(key); },
  async status(id, status) {
    const user = users.get(id);
    if (user) user.status = status;
    return !!user;
  },
  async state(id, sessionHash, ownerRead) {
    const actor = await memory.read(sessionHash);
    if (!actor || (ownerRead ? roleOf(actor) !== 'owner' : actor.id !== id)) return undefined;
    return states.get(id);
  },
  async saveState(id, data, revision, sessionHash) {
    if ((await memory.read(sessionHash))?.id !== id) throw new AccountError(403, 'forbidden', 'Forbidden');
    const current = states.get(id)?.revision ?? 0;
    if (current && current !== revision) return undefined;
    states.set(id, {data, revision: current + 1, updated_at: new Date()});
    return current + 1;
  },
  async all() {
    return [...users.values()].map(u => ({...u, active_sessions: [...sessions.values()].filter(s => s.userId === u.id && s.expires > Date.now()).length}));
  },
};
// On Vercel a missing database must fail, never fall back to accounts that vanish.
const store = () => process.env.VERCEL || databaseConnectionString('AUTH_DATABASE_URL') ? postgres : memory;

const newSession = (agent: string) => {
  const secret = token();
  return {secret, session: {tokenHash: hash(secret), agent: agent.slice(0, 200)}};
};

export async function register(input: {displayName: string; username: string; password: string; email?: string | null; ownerCode?: string}, agent = '') {
  const display_name = input.displayName.trim(), username = input.username.trim().toLowerCase(), email = input.email?.trim().toLowerCase() || null;
  const invalid = (field: string, message: string) => new AccountError(400, 'invalid_account', message, field);
  if (display_name.length < 2 || display_name.length > 60 || /\p{C}/u.test(display_name)) throw invalid('displayName', 'Use 2 to 60 characters for the display name.');
  if (!/^[a-z0-9_.-]{3,24}$/.test(username)) throw invalid('username', 'Use 3 to 24 letters, numbers, dots, dashes or underscores.');
  // Reserved for scripts/seed-strategy-bots.mjs.
  if (/^bot[_.-]/.test(username)) throw taken('username');
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw invalid('email', 'Enter a valid email or leave it blank.');
  if (input.password.length < 8) throw invalid('password', 'Use at least 8 characters for the password.');
  const owner = ownerListed({username, email});
  // Sign-up is public, so a listed name alone must not grant the role to whoever registers it first.
  const code = process.env.OWNER_SIGNUP_CODE?.trim() ?? '';
  if (owner && (code.length < 16 || !timingSafeEqual(Buffer.from(hash(code)), Buffer.from(hash(input.ownerCode?.trim() ?? ''))))) {
    throw new AccountError(403, 'owner_code_required', 'This name is reserved for the site owner. Enter the owner setup code.', 'ownerCode');
  }
  const {secret, session} = newSession(agent);
  const row = await store().create({id: randomUUID(), username, display_name, email, password_hash: hashPassword(input.password),
    role: owner ? 'owner' : 'member', status: 'active', created_at: new Date(), last_login_at: null, login_count: 0}, session);
  return {secret, user: publicUser(row)};
}

const decoy = hashPassword(token());
export async function signIn(identifier: string, password: string, agent = '') {
  const row = await store().find(identifier.trim().toLowerCase());
  // Unknown accounts cost the same time as a wrong password.
  const valid = verifyPassword(password, row?.password_hash ?? decoy);
  if (!row || !valid) throw new AccountError(401, 'invalid_login', 'Wrong username or password.');
  const {secret, session} = newSession(agent);
  const user = row.status === 'active' ? await store().start(row.id, session) : undefined;
  if (!user) throw new AccountError(403, 'account_disabled', 'This account is disabled.');
  return {secret, user: publicUser(user)};
}

export async function readAccount(secret: string): Promise<Account | null> {
  const row = secret ? await store().read(hash(secret)) : undefined;
  if (!row) return null;
  // At most one write per 5 minutes. Undefined means the column is not there yet. A failure never blocks the request.
  if (row.last_seen_at !== undefined && !(row.last_seen_at && Date.now() - new Date(row.last_seen_at).getTime() < SEEN_MS)) {
    await store().seen(row.id).catch(() => console.warn('Could not record last seen.'));
  }
  return publicUser(row);
}
const activity = (row: Row) => ({lastSeenAt: iso(row.last_seen_at ?? null), leaderboardOptIn: row.leaderboard_opt_in ?? false});

/** Everything the owner drill-down reads. The caller checks the owner role; the database function checks it again. */
export async function accountSources(ownerSecret: string, id: string) {
  const ownerHash = hash(ownerSecret);
  const actor = await store().read(ownerHash);
  if (!actor || roleOf(actor) !== 'owner') throw new AccountError(403, 'owner_required', 'Owner access required');
  const row = await store().byId(id);
  if (!row) throw new AccountError(404, 'account_missing', 'Account not found.');
  const [saved, live] = await Promise.all([store().state(id, ownerHash, true), store().live(ownerHash, id).catch(error => {
    // 42883: migration 014 has not run here. Paper results still work; Live totals read as unavailable.
    if ((error as {code?: string}).code === '42883') return null;
    throw error;
  })]);
  if (live === undefined) throw new AccountError(403, 'owner_required', 'Owner access required');
  const paper = (saved?.data as {paper?: unknown} | undefined)?.paper ?? null;
  return {
    user: {id: row.id, username: row.username, displayName: row.display_name, role: roleOf(row), status: row.status,
      createdAt: iso(row.created_at), ...activity(row)},
    paper, savedAt: iso(saved?.updated_at ?? null) ?? null,
    live: live && {connected: live.connected, lastSyncedAt: iso(live.last_synced_at), closedCycles: live.closed_cycles,
      openCycles: live.open_cycles, wins: live.wins, netPremium: Number(live.net_premium), realizedStock: Number(live.realized_stock)},
  };
}
/** The account's own brokerage workspace. Its id is the account id, never another tenant's. */
export const accountWorkspace = async (secret: string): Promise<Identity | null> => await store().workspace(hash(secret)) ?? null;
export const readState = async (id: string, secret: string) => {
  const saved = await store().state(id, hash(secret));
  return {...saved?.data, revision: saved?.revision ?? 0};
};
/** `revision` is the one the browser loaded, so an old tab cannot overwrite newer trades. */
export async function writeState(id: string, data: object, revision: number, secret: string) {
  const next = await store().saveState(id, data, revision, hash(secret));
  if (next === undefined) throw new AccountError(409, 'state_conflict', 'Newer changes were saved from another tab or device. Reload to see them.');
  return next;
}
export const signOut = (secret: string) => store().revoke(hash(secret));

/** Null when the account is a person's or does not exist. */
export async function botAccount(id: string) {
  const row = await store().byId(id), bot = row && botOf(row);
  return bot ? {id, ...bot} : null;
}

const sorts = ['created_at', 'last_login_at', 'display_name', 'username', 'login_count', 'last_seen_at'] as const;
export async function listAccounts(params: URLSearchParams, now = Date.now()) {
  const all = await store().all();
  const since = (value: Date | null, days: number) => !!value && now - new Date(value).getTime() < days * 86_400_000;
  const sortBy = sorts.find(key => key === params.get('sortBy')) ?? 'created_at', sign = params.get('sortDir') === 'asc' ? 1 : -1;
  const search = params.get('search')?.trim().toLowerCase() ?? '';
  const rank = (row: Row) => { const value = row[sortBy]; return value instanceof Date ? value.getTime() : typeof value === 'string' ? value.toLowerCase() : value ?? 0; };
  return {
    stats: {
      totalUsers: all.length, activeUsers: all.filter(u => u.status === 'active').length,
      membersCount: all.filter(u => roleOf(u) === 'member').length, ownersCount: all.filter(u => roleOf(u) === 'owner').length,
      newLast7Days: all.filter(u => since(u.created_at, 7)).length, activeLast24Hours: all.filter(u => since(u.last_seen_at ?? u.last_login_at, 1)).length,
    },
    users: all.filter(u => !search || [u.username, u.display_name, u.email].some(value => value?.toLowerCase().includes(search)))
      .sort((a, b) => { const x = rank(a), y = rank(b); return (x < y ? -1 : x > y ? 1 : 0) * sign || a.username.localeCompare(b.username); })
      .map(u => ({...publicUser(u), ...activity(u), status: u.status, loginCount: u.login_count, activeSessions: u.active_sessions, bot: botOf(u)})),
  };
}

export async function manageAccount(me: Account, id: string, status?: Row['status']) {
  if (status === 'disabled' && id === me.id) throw new AccountError(400, 'own_account', 'You cannot disable your own account.');
  if (status && !await store().status(id, status)) throw new AccountError(404, 'account_missing', 'Account not found.');
  if (status !== 'active') await store().revokeAll(id);
}
