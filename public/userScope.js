// The signed-in account's ID, kept on this device so saved settings load under the right person before the first reply.
const KEY = 'options-account';
export function accountId() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
export function setAccountId(id) {
  try {
    if (id) localStorage.setItem(KEY, id); else localStorage.removeItem(KEY);
    sessionStorage.clear();
  } catch { /* Storage can be disabled. */ }
}
export const userKey = name => accountId() ? name + '.' + accountId() : name;
