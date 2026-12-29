import assert from 'node:assert/strict';
import test from 'node:test';

import {
  EFFORT_CAPS, MODEL_ID_EFFORTS, ORCHESTRATOR, POLICY, allowedEfforts, routeModels, workerStartFlags,
} from '../lib/routing.mjs';

const NEON = 'antigravity/gemini-4-neon';
const OPUS = 'claude/claude-opus-5-6';

const COMPLEXITIES = ['low', 'medium', 'high', undefined];
const DOMAINS = ['backend', 'infra', 'fullstack', 'frontend', 'design', undefined];
const combinations = COMPLEXITIES.flatMap((complexity) => DOMAINS.map((domain) => ({ complexity, domain })));

// Written out instead of read from POLICY, so that a wrong policy fails here.
const GENERAL = { low: 'medium', medium: 'high', high: 'xhigh', undefined: 'high' };
const DESIGN = { low: 'high', medium: 'xhigh', high: 'max', undefined: 'xhigh' };

test('all 24 combinations follow the policy matrix', () => {
  assert.equal(combinations.length, 24);
  for (const { complexity, domain } of combinations) {
    const { brainstorm, impl, review } = routeModels({ complexity, domain });
    const name = `${complexity}/${domain}`;
    const author = (domain === 'design' ? DESIGN : GENERAL)[complexity];
    const expected = [
      [brainstorm, OPUS, author, author],
      [impl, OPUS, author, author],
      [review, NEON, GENERAL[complexity], GENERAL[complexity]],
    ];
    for (const [route, ref, intendedEffort, effort] of expected) {
      assert.equal(route.ref, ref, name);
      assert.equal(`${route.agent}/${route.model}`, ref, name);
      assert.equal(route.intendedEffort, intendedEffort, name);
      assert.equal(route.effort, effort, name);
      assert.equal(route.effortCapped, false, name);
    }
    assert.equal(review.recheckEffort, complexity === 'low' ? 'medium' : 'high', name);
  }
});

test('the policy names six roles and only two models', () => {
  const rows = Object.entries(POLICY).map(([role, { target, efforts }]) => (
    [role, `${target.agent}/${target.model}`, efforts.low, efforts.medium, efforts.high]));
  assert.deepEqual(rows, [
    ['orchestrator', NEON, 'high', 'high', 'high'],
    ['brainstorm', OPUS, 'medium', 'high', 'xhigh'],
    ['brainstormDesign', OPUS, 'high', 'xhigh', 'max'],
    ['impl', OPUS, 'medium', 'high', 'xhigh'],
    ['implDesign', OPUS, 'high', 'xhigh', 'max'],
    ['review', NEON, 'medium', 'high', 'xhigh'],
  ]);
});

test('Neon runs up to xhigh, Opus up to max', () => {
  assert.deepEqual(Object.keys(EFFORT_CAPS), [NEON]);
  assert.deepEqual(allowedEfforts(NEON), ['medium', 'high', 'xhigh']);
  assert.deepEqual(allowedEfforts(OPUS), ['medium', 'high', 'xhigh', 'max']);
});

test('worker-start gets the effort as a flag, except where it belongs in the model id', () => {
  assert.deepEqual(MODEL_ID_EFFORTS, { [NEON]: 'xhigh' });
  const flagsOf = (issue) => Object.values(routeModels(issue)).map(workerStartFlags);
  const opus = (effort) => `--agent claude --model claude-opus-5-6 --effort ${effort}`;
  const neonMedium = '--agent antigravity --model gemini-4-neon --effort medium';
  const neonHigh = '--agent antigravity --model gemini-4-neon --effort high';
  const neonXhigh = '--agent antigravity --model gemini-4-neon-xhigh';
  assert.deepEqual(flagsOf({ complexity: 'low' }), [opus('medium'), opus('medium'), neonMedium]);
  assert.deepEqual(flagsOf({ complexity: 'low', domain: 'design' }), [opus('high'), opus('high'), neonMedium]);
  assert.deepEqual(flagsOf({ complexity: 'medium', domain: 'design' }), [opus('xhigh'), opus('xhigh'), neonHigh]);
  assert.deepEqual(flagsOf({ complexity: 'high' }), [opus('xhigh'), opus('xhigh'), neonXhigh]);
  assert.deepEqual(flagsOf({ complexity: 'high', domain: 'design' }), [opus('max'), opus('max'), neonXhigh]);
});

test('the orchestrator stays at high for every complexity', () => {
  assert.deepEqual(POLICY.orchestrator.efforts, { low: 'high', medium: 'high', high: 'high' });
  assert.deepEqual(ORCHESTRATOR, {
    agent: 'antigravity', model: 'gemini-4-neon', effort: 'high', decompositionEffort: 'high', ref: NEON,
  });
});

test('frontend work is routed like backend work', () => {
  for (const complexity of COMPLEXITIES) {
    assert.deepEqual(routeModels({ complexity, domain: 'frontend' }), routeModels({ complexity, domain: 'backend' }), String(complexity));
  }
});

test('unknown values fall back to medium and non-design', () => {
  const fallback = routeModels({ complexity: 'medium', domain: 'backend' });
  assert.deepEqual(routeModels(), fallback);
  assert.deepEqual(routeModels({ complexity: 'huge', domain: 'toString' }), fallback);
  assert.deepEqual(routeModels({ complexity: 'high', domain: 'ui-design' }), routeModels({ complexity: 'high', domain: 'backend' }));
  assert.deepEqual(routeModels({ complexity: ' HIGH ', domain: ' Design ' }), routeModels({ complexity: 'high', domain: 'design' }));
});
