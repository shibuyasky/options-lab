import {usesAlpaca} from './services/alpacaMarketData.ts';
import {authConfig, identity} from './auth.ts';
import {appPool} from './db.ts';
import {canRead} from './risk.ts';
import {brokerConnectionConfigured} from './services/snaptrade.ts';
import type {Identity} from './types.ts';

async function workspaceReady() {
  const probe = {text: 'SELECT account_id FROM public.broker_portfolios LIMIT 0', query_timeout: 3000};
  await appPool().query(probe);
}

/** The desktop Robinhood connector is for the owner's Live session, and only while no server feed has live option quotes. */
export async function offersLocalQuotes(session: {mode: string; capabilities: {optionQuotes: boolean}}, owner: boolean, registered: boolean,
  serverFeed: () => Promise<boolean>) {
  return owner && registered && session.mode === 'live' && !session.capabilities.optionQuotes && !await serverFeed();
}

export async function bootstrap(cookie: string, paperRequested = false, {
  readIdentity = identity, checkWorkspace = workspaceReady,
} = {}) {
  let user: Identity | null = null;
  let state: 'signed-out' | 'paper' | 'ready' | 'unavailable' = paperRequested ? 'paper' : 'signed-out';
  try {
    const session = cookie ? await readIdentity(cookie) : null;
    if (session && canRead(session.role)) {
      user = session;
      if (!paperRequested) {
        await checkWorkspace();
        state = 'ready';
      }
    }
  } catch {
    state = 'unavailable';
  }
  const live = state === 'ready';
  return {
    authenticated: Boolean(user),
    mode: live ? 'live' as const : 'demo' as const,
    user: user && {id: user.id, role: user.role},
    workspace: {name: live ? 'Brokerage workspace' : 'Paper workspace', state},
    capabilities: {paper: true,
      optionQuotes: live && usesAlpaca() && Boolean(process.env.ALPACA_MARKET_DATA_KEY?.trim() && process.env.ALPACA_MARKET_DATA_SECRET?.trim()) &&
        (process.env.MARKET_DATA_ALLOWED_TENANT_IDS ?? '').split(',').some(id => id.trim() === user?.id),
      signIn: Boolean(authConfig()), snaptrade: live && brokerConnectionConfigured()},
  };
}
