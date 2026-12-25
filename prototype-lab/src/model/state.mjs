// Snapshot v1 in, one plain model out. Every world draws these fields and works nothing out by itself.

import { settle } from './settle.mjs';

export const STATES = ['cycle', 'done', 'canceled', 'tentative', 'live', 'active', 'ready', 'blocked'];

/** The first rule that fits wins. A cycle comes first: contradictory data needs a person, whatever the status says. */
export function stateOf(issue) {
  if (issue.inCycle) return 'cycle';
  if (issue.status === 'done') return 'done';
  if (issue.status === 'canceled') return 'canceled';
  if (issue.tentative) return 'tentative';
  if (issue.inFlight) return 'live';
  if (issue.status === 'active') return 'active';
  return issue.isReady ? 'ready' : 'blocked';
}

const CAN_BE_UNKNOWN = new Set(['live', 'active', 'blocked']);

/** Something may be waited for that cannot be named: its relations were cut off, or the blocker is not on this roadmap. */
const isUnknown = (issue, has) => CAN_BE_UNKNOWN.has(stateOf(issue))
  && (issue.depsUnknown || issue.unmetHardDeps.some((key) => !has(key)));

/** The past: finished or canceled. A model issue, not a snapshot issue. */
export const isPast = (issue) => issue.state === 'done' || issue.state === 'canceled';

/** What somebody could work on right now, or already does. */
export const isNow = (issue) => ['live', 'active', 'ready'].includes(issue.state);

/** Most criteria met, then most issues waiting behind it, then the shorter title. */
const byLead = (a, b) => b.ac.share - a.ac.share || b.downstream.size - a.downstream.size || a.title.length - b.title.length;

/** The one issue that owns the screen, or null when nobody is at work. */
export const leadOf = (issues) => issues.filter((issue) => issue.state === 'live').sort(byLead)[0] ?? null;

const WEIGHT = { high: 1.15, medium: 1, low: 0.86 };

/** Every key that can be reached from `key` through `next`. */
function reach(key, next, seen = new Set()) {
  for (const other of next(key)) {
    if (seen.has(other)) continue;
    seen.add(other);
    reach(other, next, seen);
  }
  return seen;
}

/** Length of the longest chain that starts at `key`. A cycle ends where it closes. */
function chain(key, next, path = new Set()) {
  if (path.has(key)) return 0;
  const lengths = next(key).map((other) => chain(other, next, new Set(path).add(key)));
  return lengths.length ? 1 + Math.max(...lengths) : 0;
}

/**
 * The model of a snapshot in which `done` is imagined to be finished. `after(key)` is the same roadmap one step later,
 * which is what every rehearsal shows.
 */
export function toModel(snapshot, { kind = 'demo', done = [] } = {}) {
  const settled = settle(snapshot, done);
  const byKey = new Map(settled.issues.map((issue) => [issue.identifier, issue]));
  const here = (keys) => keys.filter((key) => byKey.has(key));
  const before = (key) => here(byKey.get(key).deps.hard);
  const waits = (key) => here(byKey.get(key).unmetHardDeps);

  const issues = settled.issues.map((issue, order) => {
    const key = issue.identifier;
    const { total, checked, items } = issue.ac;
    return {
      order,
      key,
      no: issue.number,
      title: issue.title,
      summary: issue.summary ?? '',
      state: stateOf(issue),
      unknown: isUnknown(issue, (other) => byKey.has(other)),
      lead: false,
      worker: issue.orcaSession ? issue.orcaSession.agent ?? 'worker' : issue.assignee?.displayName ?? null,
      weight: WEIGHT[issue.complexity] ?? 1,
      ac: { checked, total, share: total ? checked / total : 0, items },
      level: chain(key, waits),
      depth: chain(key, before),
      behind: chain(key, (other) => (byKey.get(other).inCycle ? [] : waits(other))),
      before: before(key),
      blockers: waits(key),
      dependents: here(issue.dependents.hard),
      soft: here(issue.deps.soft),
      upstream: reach(key, before),
      downstream: reach(key, (other) => here(byKey.get(other).dependents.hard)),
    };
  });
  const lead = leadOf(issues);
  if (lead) lead.lead = true;

  const index = new Map(issues.map((issue) => [issue.key, issue]));
  const later = new Map();
  return {
    kind,
    done,
    issues,
    lead,
    parent: settled.roadmap?.identifier ?? null,
    progress: { done: settled.stats.progress.done, total: settled.stats.progress.total },
    order: here(settled.dag.order),
    get: (key) => index.get(key) ?? null,
    after(key) {
      if (!later.has(key)) later.set(key, toModel(snapshot, { kind, done: [...done, key] }));
      return later.get(key);
    },
  };
}

/** Issues around `key` that the eye should find: everything before it, everything behind it, and its soft partners. */
export function around(model, key) {
  const issue = model.get(key);
  const soft = new Set([...issue.soft, ...model.issues.filter((other) => other.soft.includes(key)).map((other) => other.key)]);
  const hard = new Set([key, ...issue.upstream, ...issue.downstream]);
  for (const other of hard) soft.delete(other);
  return { hard, soft };
}

/** Who can start only because `key` is finished. */
export const freedBy = (model, key) => model.after(key).issues
  .filter((issue) => issue.state === 'ready' && model.get(issue.key).state === 'blocked').map((issue) => issue.key);

/** Who has one thing less to wait for when `key` is finished, but goes on waiting, or has started already. */
export function easedBy(model, key) {
  const freed = freedBy(model, key);
  return model.issues.filter((issue) => issue.blockers.includes(key) && issue.state !== 'cycle' && !freed.includes(issue.key))
    .map((issue) => issue.key);
}

/** The cycles of the roadmap, each as a list in which every issue is followed by the one it waits for. */
export function ringsOf(model) {
  const rings = [];
  for (const start of model.issues.filter((issue) => issue.state === 'cycle')) {
    if (rings.some((ring) => ring.includes(start))) continue;
    const members = model.issues.filter((other) => other.state === 'cycle'
      && (other === start || (start.upstream.has(other.key) && other.upstream.has(start.key))));
    const ring = [];
    for (let issue = start; issue && !ring.includes(issue);) {
      ring.push(issue);
      issue = issue.before.map(model.get).find((other) => members.includes(other));
    }
    rings.push([...ring, ...members.filter((issue) => !ring.includes(issue))]);
  }
  return rings;
}

/** In which order the rest of the roadmap would end: whoever is furthest along first, then what can be started. */
export function upcoming(model) {
  const keys = [];
  for (let now = model; ;) {
    const next = now.lead
      ?? now.issues.filter((issue) => issue.state === 'active').sort(byLead)[0]
      ?? now.issues.filter((issue) => issue.state === 'ready').sort(byLead)[0];
    if (!next) return keys;
    keys.push(next.key);
    now = now.after(next.key);
  }
}
