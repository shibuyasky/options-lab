import {accountSources} from './userAuthStore.ts';

/** The browser writes this state, so every field is untrusted: anything unexpected reads as null. */
const START = 100_000;
type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : null;
const list = (value: unknown) => Array.isArray(value) ? value : [];
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const money = (value: number | null) => value === null || !Number.isFinite(value) ? null : Math.round(value * 100) / 100;
const cents = (value: unknown) => Number.isSafeInteger(value) ? (value as number) / 100 : null;
const count = (value: unknown) => Number.isSafeInteger(value) && (value as number) > 0 ? value as number : null;
const day = (value: unknown) => typeof value === 'string' && value.length <= 40 && /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z)?$/.test(value) &&
  Number.isFinite(Date.parse(value)) ? value : null;
const ticker = (value: unknown) => typeof value === 'string' && /^[A-Z][A-Z0-9.-]{0,14}$/.test(value) ? value : null;

const statuses = {Closed: 'closed', Rolled: 'rolled', Expired: 'expired', Assigned: 'assigned', 'Called away': 'assigned'} as const;
type Trade = {id: string; ticker: string; kind: 'PUT' | 'CALL' | 'SPREAD'; strike: number | null; contracts: number | null;
  openedAt: string | null; expiration: string | null; credit: number | null; status: 'open' | 'closed' | 'rolled' | 'assigned' | 'expired';
  closedAt: string | null; realizedPnl: number | null};
/** `result` is what a finished position made, counted once. A rolled leg has none: its chain is judged on the last leg. */
type Position = {trade: Trade; result: number | null};

function positions(paper: Obj): Position[] {
  const short = list(paper.journal).flatMap((value): Position[] => {
    const t = obj(value), name = ticker(t?.ticker);
    if (!t || !name || (t.kind !== 'PUT' && t.kind !== 'CALL')) return [];
    const settled = obj(t.settlement);
    // An unknown settlement type is still settled, never an open position.
    const type = settled?.type;
    const status = !t.settlement ? 'open' as const :
      typeof type === 'string' && Object.hasOwn(statuses, type) ? statuses[type as keyof typeof statuses] : 'closed';
    const realizedPnl = money(num(settled?.pnl)), contracts = count(t.contracts), bid = num(t.bid);
    return [{
      trade: {id: typeof t.id === 'string' ? t.id.slice(0, 40) : '', ticker: name, kind: t.kind, strike: num(t.strike), contracts,
        openedAt: day(t.confirmedAt) ?? day(t.opened), expiration: day(t.expiration),
        credit: bid === null || contracts === null ? null : money(bid * contracts * 100), status,
        closedAt: day(settled?.date), realizedPnl},
      // An assigned put's own premium moves into the share basis, but what its earlier rolls made or lost still counts.
      result: status === 'rolled' || status === 'open' ? null : realizedPnl === null ? cents(t.cyclePnl) || null :
        money(realizedPnl + (cents(t.cyclePnl) ?? 0)),
    }];
  });
  const spreads = list(paper.spreads).flatMap((value, index): Position[] => {
    const p = obj(value), name = ticker(p?.ticker);
    if (!p || !name) return [];
    const closedAt = p.closed ? day(p.closedAt) : null, expiration = day(p.expiration), cost = cents(p.cost);
    const realizedPnl = p.closed ? money(num(p.pnl)) : null;
    // The ledger keeps single long options here too: those are not spreads.
    const single = p.long === true && (p.kind === 'PUT' || p.kind === 'CALL') ? p.kind : null;
    return [{
      trade: {id: 'S-' + (index + 1), ticker: name, kind: single ?? 'SPREAD', strike: single ? num(p.low) : null, contracts: count(p.contracts),
        openedAt: day(p.confirmedAt), expiration, credit: cost !== null && cost < 0 ? -cost : null,
        status: !p.closed ? 'open' : closedAt && expiration && closedAt.slice(0, 10) > expiration ? 'expired' : 'closed',
        closedAt, realizedPnl},
      result: realizedPnl,
    }];
  });
  return [...short, ...spreads];
}

export function paperStats(state: unknown) {
  const paper = obj(state);
  if (!paper) return null;
  const all = Array.isArray(paper.journal) ? positions(paper) : null, realizedPnl = cents(paper.realized);
  // Share sales count as wins or losses too, as they do in the member's own journal.
  const results = all && [...all.map(p => p.result), ...list(paper.stockFills).map(fill => num(obj(fill)?.pnl))];
  const wins = results?.filter(result => result !== null && result > 0).length ?? null;
  const losses = results?.filter(result => result !== null && result < 0).length ?? null;
  return {
    realizedPnl, returnPct: realizedPnl === null ? null : money(realizedPnl / START * 100), cash: cents(paper.cash),
    openTrades: all?.filter(p => p.trade.status === 'open').length ?? null,
    closedTrades: all?.filter(p => p.trade.status !== 'open' && p.trade.status !== 'rolled').length ?? null,
    wins, losses, winRatePct: wins === null || losses === null || !(wins + losses) ? null : money(wins / (wins + losses) * 100),
  };
}

export function paperTrades(state: unknown): Trade[] {
  const paper = obj(state);
  if (!paper) return [];
  return positions(paper).map(p => p.trade).sort((a, b) => (b.openedAt ?? '').localeCompare(a.openedAt ?? '')).slice(0, 200);
}

/** Owner-only: the route must check the role first. Live is totals only. */
export async function userInsights(ownerSecret: string, userId: string) {
  const {user, paper, savedAt, live} = await accountSources(ownerSecret, userId);
  const stats = paperStats(paper);
  return {
    user, paper: stats && {...stats, savedAt},
    live: live && {...live, winRatePct: live.closedCycles ? money(live.wins / live.closedCycles * 100) : null},
    trades: paperTrades(paper),
  };
}
