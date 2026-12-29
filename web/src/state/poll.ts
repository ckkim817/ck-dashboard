import type { Seconds } from '../core/ids.ts';
/** How long to wait after a refused read. Without a usable `Retry-After` it is one minute, and never more than 15. */
export const retryDelay = (after: Seconds | null): number => Math.min(after ?? 60, 900) * 1000;
/** How long a good read lasts. It costs about one call to Linear per issue, so a page stays near 600 calls an hour. */
export const pollDelay = (issues: number): number => Math.min(900, Math.max(60, 6 * (issues + 4))) * 1000;
/** When a read is due that would come at `at`. Nobody has touched a page for ten minutes by then: it is a forgotten tab, and reads every quarter of an hour. */
export const putOff = (at: number, activeAt: number, from: number): number => (at - activeAt < 600_000 ? at : Math.max(at, from + 900_000));
/** Somebody comes back to the tab: what is older than this is read at once. */
export const isStale = (age: number, delay: number): boolean => age > Math.max(30_000, delay / 2);
