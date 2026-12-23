// Which agent, model and effort each stage of an issue should run with.
// Pure module: policy (what we want) and execution caps (what the runtime accepts) live only here.

/** Highest effort a model accepts at launch. Change this line when the runtime accepts more. */
export const EFFORT_CAPS = { 'antigravity/gemini-4-neon': 'high' };

/** The policy uses two tiers only; nothing runs below `high`. */
const EFFORTS = ['high', 'xhigh'];

const FABLE = { agent: 'claude', model: 'claude-fable-5-2' };
const OPUS = { agent: 'claude', model: 'claude-opus-5-6' };
const NEON = { agent: 'antigravity', model: 'gemini-4-neon' };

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

export const ORCHESTRATOR = {
  ...NEON,
  effort: capEffort(refOf(NEON), 'high'),
  decompositionEffort: capEffort(refOf(NEON), 'xhigh'),
  ref: refOf(NEON),
};

/** `effort` is always launchable; `intendedEffort` is the policy tier before the cap. */
export function routeModels({ complexity, domain } = {}) {
  const high = String(complexity ?? '').trim().toLowerCase() === 'high';
  const frontend = String(domain ?? '').trim().toLowerCase() === 'frontend';
  const stageEffort = high ? 'xhigh' : 'high';
  return {
    brainstorm: route(high || frontend ? FABLE : OPUS, 'high'),
    impl: route(frontend ? FABLE : OPUS, stageEffort),
    review: { ...route(NEON, stageEffort), recheckEffort: capEffort(refOf(NEON), 'high') },
  };
}
