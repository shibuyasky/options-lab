export type StrikeLimit = 10 | 20 | 30 | 40 | 'all';
export interface StrikeWindowMeta { strikeLimit: StrikeLimit; displayedStrikes: number; totalAvailableStrikes: number; atmStrike: number | null; spotPrice: number | null }
export const STRIKE_COUNTS: number[];
export function parseStrikeLimit(value: unknown): StrikeLimit | null | undefined;
export function strikeWindow(strikes: number[], spot: number, limit?: StrikeLimit): StrikeWindowMeta & {strikes: number[]};
export function sliceChain<T extends {spot: number; calls?: {strike: number}[]; puts?: {strike: number}[]}>(chain: T, limit: StrikeLimit): T & {strikeWindow: StrikeWindowMeta};
export function windowLabel(meta: StrikeWindowMeta): string;
export function preferredStrikeLimit(storage?: Pick<Storage, 'getItem'> | null, mobile?: boolean): StrikeLimit;
export function setStrikeLimit(limit: StrikeLimit, storage?: Pick<Storage, 'setItem'> | null): void;
export function strikePills(current: StrikeLimit, onPick: (limit: StrikeLimit) => void, id?: string): HTMLElement;
