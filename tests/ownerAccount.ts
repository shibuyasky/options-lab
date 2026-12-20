// The owner account that private routes need beside the Auth0 session. For tests that stand in for the account table.
const secret = 'o'.repeat(43);
export const OWNER = 'owner-qa';
export const ownerCookies = `ol-user=${secret}; __Host-ol-user=${secret}`;
export const readsAccount = (sql: string) => /app_sessions/.test(sql);
export const ownerRow = {id: '00000000-0000-4000-8000-0000000000aa', username: OWNER, display_name: 'Owner', email: null, password_hash: '',
  role: 'owner', status: 'active', created_at: new Date(0), last_login_at: null, login_count: 1};
