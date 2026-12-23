import assert from 'node:assert/strict';
import test from 'node:test';

import { EFFORT_CAPS, ORCHESTRATOR, allowedEfforts, routeModels } from '../lib/routing.mjs';

const NEON = 'antigravity/gemini-4-neon';
const FABLE = 'claude/claude-fable-5-2';
const OPUS = 'claude/claude-opus-5-6';

const COMPLEXITIES = ['low', 'medium', 'high', undefined];
const DOMAINS = ['backend', 'infra', 'fullstack', 'frontend', undefined];
const combinations = COMPLEXITIES.flatMap((complexity) => DOMAINS.map((domain) => ({ complexity, domain })));

test('all 20 combinations follow the policy matrix', () => {
  assert.equal(combinations.length, 20);
  for (const { complexity, domain } of combinations) {
    const { brainstorm, impl, review } = routeModels({ complexity, domain });
    const name = `${complexity}/${domain}`;
    const high = complexity === 'high';
    const frontend = domain === 'frontend';
    const expected = [
      [brainstorm, high || frontend ? FABLE : OPUS, 'high', 'high'],
      [impl, frontend ? FABLE : OPUS, high ? 'xhigh' : 'high', high ? 'xhigh' : 'high'],
      [review, NEON, high ? 'xhigh' : 'high', 'high'],
    ];
    for (const [route, ref, intendedEffort, effort] of expected) {
      assert.equal(route.ref, ref, name);
      assert.equal(`${route.agent}/${route.model}`, ref, name);
      assert.equal(route.intendedEffort, intendedEffort, name);
      assert.equal(route.effort, effort, name);
    }
  }
});

test('efforts are always high or xhigh, and Neon never gets more than high', () => {
  for (const combination of combinations) {
    for (const route of Object.values(routeModels(combination))) {
      for (const effort of [route.effort, route.recheckEffort].filter(Boolean)) {
        assert.ok(['high', 'xhigh'].includes(effort));
        if (route.ref === NEON) assert.equal(effort, 'high');
      }
    }
  }
});

test('only the high-complexity review is capped', () => {
  for (const combination of combinations) {
    const { brainstorm, impl, review } = routeModels(combination);
    const uncapped = combination.complexity === 'high' ? [brainstorm, impl] : [brainstorm, impl, review];
    for (const route of uncapped) {
      assert.equal(route.effortCapped, false);
      assert.equal(route.effort, route.intendedEffort);
    }
    if (combination.complexity === 'high') {
      const { effort, recheckEffort, intendedEffort, effortCapped } = review;
      assert.deepEqual({ effort, recheckEffort, intendedEffort, effortCapped },
        { effort: 'high', recheckEffort: 'high', intendedEffort: 'xhigh', effortCapped: true });
    }
  }
});

test('the orchestrator runs at high and only Neon has a cap', () => {
  assert.deepEqual(ORCHESTRATOR, {
    agent: 'antigravity', model: 'gemini-4-neon', effort: 'high', decompositionEffort: 'high', ref: NEON,
  });
  assert.deepEqual(Object.keys(EFFORT_CAPS), [NEON]);
  assert.deepEqual(allowedEfforts(NEON), ['high']);
  assert.deepEqual(allowedEfforts(OPUS), ['high', 'xhigh']);
});

test('unknown values fall back to medium and non-frontend', () => {
  const fallback = routeModels({ complexity: 'medium', domain: 'backend' });
  assert.deepEqual(routeModels(), fallback);
  assert.deepEqual(routeModels({ complexity: 'huge', domain: 'toString' }), fallback);
  assert.deepEqual(routeModels({ complexity: ' HIGH ', domain: ' Frontend ' }), routeModels({ complexity: 'high', domain: 'frontend' }));
});
