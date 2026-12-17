// Yahoo's options endpoint needs a session cookie plus a matching "crumb". Both are kept in memory only and never logged.
const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SESSION_TTL = 60 * 60_000, SESSION_TIMEOUT = 5_000;
const COOKIE_PAGES = ['https://fc.yahoo.com/', 'https://finance.yahoo.com/'];
type Session = {cookie: string; crumb: string; until: number};

/** A fetch that signs Yahoo requests, and opens one new session when Yahoo rejects the current one. */
export function yahooFetch(fetcher: typeof fetch, now: () => number) {
  let session: Session | null = null, pending: Promise<Session> | null = null;

  async function open(): Promise<Session> {
    const signal = AbortSignal.timeout(SESSION_TIMEOUT);
    for (const page of COOKIE_PAGES) {
      // fc.yahoo.com answers 404 and still sets the cookie, so the status does not matter here.
      const response = await fetcher(page, {headers: {'User-Agent': USER_AGENT}, redirect: 'manual', signal}).catch(() => null);
      void response?.body?.cancel().catch(() => {});
      const cookie = response?.headers.getSetCookie().map(value => value.split(';')[0]).join('; ');
      if (!cookie) continue;
      const answer = await fetcher('https://query1.finance.yahoo.com/v1/test/getcrumb',
        {headers: {'User-Agent': USER_AGENT, Cookie: cookie}, redirect: 'error', signal});
      const crumb = answer.ok ? (await answer.text()).trim() : '';
      if (/^[^\s<>{}]{5,64}$/.test(crumb)) return {cookie, crumb, until: now() + SESSION_TTL};
    }
    throw new Error('Yahoo session unavailable');
  }
  async function current(rejected?: Session) {
    if (session && session !== rejected && session.until > now()) return session;
    pending ??= open().then(value => session = value).finally(() => { pending = null; });
    return pending;
  }

  return async (input: URL, init: RequestInit = {}) => {
    const request = (active: Session) => {
      const url = new URL(input);
      url.searchParams.set('crumb', active.crumb);
      return fetcher(url, {...init, headers: {...init.headers as Record<string, string>, 'User-Agent': USER_AGENT, Cookie: active.cookie}});
    };
    const active = await current();
    const response = await request(active);
    if (response.status !== 401) return response;
    void response.body?.cancel().catch(() => {});
    return request(await current(active));
  };
}
