// "What if this were finished?" Nothing here is ever written back.

/** Finished or canceled: nobody waits for it any more. The same rule as `isSettled` in dag.mjs. */
const isSettled = (issue) => issue.status === 'done' || issue.status === 'canceled';

/**
 * A copy of the snapshot in which `keys` are finished and everybody who only waited for them can start.
 * A cycle stays a cycle when one of its members is finished: contradictory data needs a person first.
 */
export function settle(snapshot, keys) {
  const wanted = keys.filter((key) => snapshot.issues.some((issue) => issue.identifier === key && !isSettled(issue)));
  if (!wanted.length) return snapshot;
  const next = structuredClone(snapshot);
  for (const key of wanted) {
    const issue = next.issues.find((candidate) => candidate.identifier === key);
    if (!issue.tentative) next.stats.progress.done += 1;
    Object.assign(issue, { status: 'done', inFlight: false, isReady: false, isBlocked: false });
    issue.ac = { ...issue.ac, checked: issue.ac.total, items: issue.ac.items.map((item) => ({ ...item, checked: true })) };
    for (const other of next.issues) {
      other.unmetHardDeps = other.unmetHardDeps.filter((blocker) => blocker !== key);
      const free = !other.unmetHardDeps.length && !other.depsUnknown && !other.inCycle && !other.tentative;
      if (other.status === 'todo' && free) Object.assign(other, { isReady: true, isBlocked: false });
    }
  }
  return next;
}
