import assert from 'node:assert/strict';
import test from 'node:test';

import { EFFORT_CAPS, ORCHESTRATOR, POLICY, allowedEfforts, routeModels } from '../lib/routing.mjs';

const NEON = 'antigravity/gemini-4-neon';
const OPUS = 'claude/claude-opus-5-6';

const COMPLEXITIES = ['low', 'medium', 'high', undefined];
const DOMAINS = ['backend', 'infra', 'fullstack', 'frontend', undefined];
const combinations = COMPLEXITIES.flatMap((complexity) => DOMAINS.map((domain) => ({ complexity, domain })));

// Written out instead of read from POLICY, so that a wrong policy fails here.
const GENERAL = { low: 'high', medium: 'high', high: 'xhigh', undefined: 'high' };
const FRONTEND = { low: 'high', medium: 'xhigh', high: 'max', undefined: 'xhigh' };

test('all 20 combinations follow the policy matrix', () => {
  assert.equal(combinations.length, 20);
  for (const { complexity, domain } of combinations) {
    const { brainstorm, impl, review } = routeModels({ complexity, domain });
    const name = `${complexity}/${domain}`;
    const author = (domain === 'frontend' ? FRONTEND : GENERAL)[complexity];
    const expected = [
      [brainstorm, OPUS, author, author],
      [impl, OPUS, author, author],
      [review, NEON, GENERAL[complexity], 'high'],
    ];
    for (const [route, ref, intendedEffort, effort] of expected) {
      assert.equal(route.ref, ref, name);
      assert.equal(`${route.agent}/${route.model}`, ref, name);
      assert.equal(route.intendedEffort, intendedEffort, name);
      assert.equal(route.effort, effort, name);
      assert.equal(route.effortCapped, effort !== intendedEffort, name);
    }
    assert.equal(review.recheckEffort, 'high', name);
  }
});

test('the policy names six roles and only two models', () => {
  const rows = Object.entries(POLICY).map(([role, { target, efforts }]) => (
    [role, `${target.agent}/${target.model}`, efforts.low, efforts.medium, efforts.high]));
  assert.deepEqual(rows, [
    ['orchestrator', NEON, 'high', 'high', 'xhigh'],
    ['brainstorm', OPUS, 'high', 'high', 'xhigh'],
    ['brainstormFrontend', OPUS, 'high', 'xhigh', 'max'],
    ['impl', OPUS, 'high', 'high', 'xhigh'],
    ['implFrontend', OPUS, 'high', 'xhigh', 'max'],
    ['review', NEON, 'high', 'high', 'xhigh'],
  ]);
});

test('the orchestrator runs at high and only Neon has a cap', () => {
  assert.deepEqual(ORCHESTRATOR, {
    agent: 'antigravity', model: 'gemini-4-neon', effort: 'high', decompositionEffort: 'high', ref: NEON,
  });
  assert.deepEqual(Object.keys(EFFORT_CAPS), [NEON]);
  assert.deepEqual(allowedEfforts(NEON), ['high']);
  assert.deepEqual(allowedEfforts(OPUS), ['high', 'xhigh', 'max']);
});

test('unknown values fall back to medium and non-frontend', () => {
  const fallback = routeModels({ complexity: 'medium', domain: 'backend' });
  assert.deepEqual(routeModels(), fallback);
  assert.deepEqual(routeModels({ complexity: 'huge', domain: 'toString' }), fallback);
  assert.deepEqual(routeModels({ complexity: ' HIGH ', domain: ' Frontend ' }), routeModels({ complexity: 'high', domain: 'frontend' }));
});
