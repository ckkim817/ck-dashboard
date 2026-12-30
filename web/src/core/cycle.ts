// Would one more dependency close a cycle? Only a hint, because the server knows edges that are not on the board.
import type { IssueKey } from './ids.ts';
import type { Edge } from './layout.ts';

/** The cycle that a new hard edge `from -> to` would close, as keys that begin and end with `to`, or null. */
export function wouldCycle(edges: readonly Edge[], from: IssueKey, to: IssueKey): readonly IssueKey[] | null {
  const next = Map.groupBy(
    edges.filter(({ kind, directed }) => kind === 'hard' && directed),
    (edge) => edge.from,
  );
  const cameFrom = new Map<IssueKey, IssueKey | null>([[to, null]]);
  for (const key of cameFrom.keys()) {
    if (key === from) {
      const path = [to];
      for (let step: IssueKey | null = key; step !== null; step = cameFrom.get(step) ?? null) path.unshift(step);
      return path;
    }
    for (const edge of next.get(key) ?? []) if (!cameFrom.has(edge.to)) cameFrom.set(edge.to, key);
  }
  return null;
}
