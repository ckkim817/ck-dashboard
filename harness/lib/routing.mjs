// Which agent, model and effort each stage of an issue should run with.
// Pure module: policy (what we want) and execution caps (what the runtime accepts) live only here.

/** Highest effort a model accepts at launch. Change this line when the runtime accepts more. */
export const EFFORT_CAPS = { 'antigravity/gemini-4-neon': 'high' };

/** Every effort the policy uses, lowest first; nothing runs below `high`. */
const EFFORTS = ['high', 'xhigh', 'max'];

const OPUS = { agent: 'claude', model: 'claude-opus-5-6' };
const NEON = { agent: 'antigravity', model: 'gemini-4-neon' };

const GENERAL = { low: 'high', medium: 'high', high: 'xhigh' };
const FRONTEND = { low: 'high', medium: 'xhigh', high: 'max' };

/**
 * Who does what, and the intended effort per complexity before EFFORT_CAPS. The orchestrator skill and
 * bot/SOUL.md show this table to people; test/kit.test.mjs fails when a copy differs.
 */
export const POLICY = {
  orchestrator: { target: NEON, efforts: GENERAL },
  brainstorm: { target: OPUS, efforts: GENERAL },
  brainstormFrontend: { target: OPUS, efforts: FRONTEND },
  impl: { target: OPUS, efforts: GENERAL },
  implFrontend: { target: OPUS, efforts: FRONTEND },
  review: { target: NEON, efforts: GENERAL },
};

const refOf = ({ agent, model }) => `${agent}/${model}`;

/** Policy efforts the given model can actually be started with. */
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

const { target: orchestrator, efforts: orchestratorEfforts } = POLICY.orchestrator;

export const ORCHESTRATOR = {
  ...orchestrator,
  effort: capEffort(refOf(orchestrator), orchestratorEfforts.medium),
  decompositionEffort: capEffort(refOf(orchestrator), orchestratorEfforts.high),
  ref: refOf(orchestrator),
};

/**
 * `effort` is always launchable; `intendedEffort` is the policy value before the cap.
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
