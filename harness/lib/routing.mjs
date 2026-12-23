// Which agent, model and effort each stage of an issue should run with.
// Pure module: policy (what we want) and what the runtime accepts live only here.

/** Highest effort a model can run with. Models that are not listed take every policy effort. */
export const EFFORT_CAPS = { 'antigravity/gemini-4-neon': 'xhigh' };

/**
 * Efforts that `worker-start --effort` refuses, although the agent can run with them. A worker gets them by
 * inheriting the default set in Orca Settings > Agents, which happens only without --model and --effort.
 */
export const INHERITED_EFFORTS = { 'antigravity/gemini-4-neon': 'xhigh' };

/** Every effort the policy uses, lowest first; nothing runs below `high`. */
const EFFORTS = ['high', 'xhigh', 'max'];

const OPUS = { agent: 'claude', model: 'claude-opus-5-6' };
const NEON = { agent: 'antigravity', model: 'gemini-4-neon' };

/** The orchestrator only coordinates, so it stays at `high` to save quota. */
const FIXED = { low: 'high', medium: 'high', high: 'high' };
const GENERAL = { low: 'high', medium: 'high', high: 'xhigh' };
const FRONTEND = { low: 'high', medium: 'xhigh', high: 'max' };

/**
 * Who does what, and the intended effort per complexity before EFFORT_CAPS. The orchestrator skill and
 * bot/SOUL.md show this table to people; test/kit.test.mjs fails when a copy differs.
 */
export const POLICY = {
  orchestrator: { target: NEON, efforts: FIXED },
  brainstorm: { target: OPUS, efforts: GENERAL },
  brainstormFrontend: { target: OPUS, efforts: FRONTEND },
  impl: { target: OPUS, efforts: GENERAL },
  implFrontend: { target: OPUS, efforts: FRONTEND },
  review: { target: NEON, efforts: GENERAL },
};

const refOf = ({ agent, model }) => `${agent}/${model}`;

/** Policy efforts the given model can actually run with. */
export function allowedEfforts(ref) {
  const cap = Object.hasOwn(EFFORT_CAPS, ref) ? EFFORT_CAPS[ref] : EFFORTS.at(-1);
  return EFFORTS.slice(0, EFFORTS.indexOf(cap) + 1);
}

const capEffort = (ref, effort) => (allowedEfforts(ref).includes(effort) ? effort : allowedEfforts(ref).at(-1));

function route(target, intendedEffort) {
  const ref = refOf(target);
  const effort = capEffort(ref, intendedEffort);
  return { ...target, effort, intendedEffort, effortCapped: effort !== intendedEffort, ref };
}

/**
 * The `orca orchestration worker-start` flags for this agent, model and effort.
 * An inherited effort comes with the agent's default model, which harness/bot/SETUP.md has the owner check.
 */
export function workerStartFlags({ agent, model, effort }) {
  const inherited = INHERITED_EFFORTS[refOf({ agent, model })] === effort;
  return inherited ? `--agent ${agent}` : `--agent ${agent} --model ${model} --effort ${effort}`;
}

const { target: orchestrator, efforts: orchestratorEfforts } = POLICY.orchestrator;

export const ORCHESTRATOR = {
  ...orchestrator,
  effort: capEffort(refOf(orchestrator), orchestratorEfforts.medium),
  decompositionEffort: capEffort(refOf(orchestrator), orchestratorEfforts.high),
  ref: refOf(orchestrator),
};

/**
 * `effort` is what the worker runs with; `intendedEffort` is the policy value before the cap.
 * A missing or unknown complexity counts as medium.
 */
export function routeModels({ complexity, domain } = {}) {
  const given = String(complexity ?? '').trim().toLowerCase();
  const level = Object.hasOwn(GENERAL, given) ? given : 'medium';
  const frontend = String(domain ?? '').trim().toLowerCase() === 'frontend';
  const routeFor = ({ target, efforts }) => route(target, efforts[level]);
  return {
    brainstorm: routeFor(frontend ? POLICY.brainstormFrontend : POLICY.brainstorm),
    impl: routeFor(frontend ? POLICY.implFrontend : POLICY.impl),
    review: { ...routeFor(POLICY.review), recheckEffort: capEffort(refOf(POLICY.review.target), 'high') },
  };
}
