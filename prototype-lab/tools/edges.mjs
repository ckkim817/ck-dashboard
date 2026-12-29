// Does a picture tell the truth about who waits for whom? What `edges()` of a world has measured is compared with the model
// alone. Used by the tests, with a pretended font, and by the audit, on the real screen.

import { isPast, ringsOf } from '../src/model/state.mjs';

const TOUCH = 6; // px between two that press each other
const SLIP = 0.24; // em, the largest slip of a title in 합

/** Every pair in which `to` still waits for `from`. */
function waitings(model) {
  const rings = ringsOf(model).map((ring) => ring.map((issue) => issue.key));
  return model.issues.filter((issue) => !isPast(issue)).flatMap(({ key: to, blockers }) => blockers.map((from) => (
    { from, to, isRing: rings.some((ring) => ring.includes(from) && ring.includes(to)) })));
}

/** Without the ones that follow from two others: whoever is under something is also under what lies on top of it. */
function direct(pairs) {
  const reaches = (from, to, without) => pairs.some((pair) => pair.from === from && pair.to !== without
    && (pair.to === to || reaches(pair.to, to, without)));
  return pairs.filter(({ from, to }) => !pairs.some((pair) => pair.from === from && pair.to !== to && reaches(pair.to, to, from)));
}

const same = (pair) => (fact) => fact.from === pair.from && fact.to === pair.to;
const nameOf = ({ from, to }) => `${from} before ${to}`;

/** Exactly one fact for each pair, no fact without a pair, and every fact has to hold. `holds(fact)` answers with what is wrong. */
function oneForEach(pairs, facts, holds = () => null) {
  return [
    ...facts.filter((fact) => !pairs.some(same(fact))).map((fact) => `${nameOf(fact)}: shown, but nobody waits`),
    ...pairs.flatMap((pair) => {
      const own = facts.filter(same(pair));
      if (own.length !== 1) return [`${nameOf(pair)}: shown ${own.length} times`];
      const wrong = Boolean(own[0].isRing) === pair.isRing ? holds(own[0]) : 'a cycle and a plain wait look the same';
      return wrong ? [`${nameOf(pair)}: ${wrong}`] : [];
    }),
  ];
}

const JUDGES = {
  sentence: (model, facts) => oneForEach(waitings(model), facts.map((fact) => (
    { ...fact, isRing: waitings(model).find(same(fact))?.isRing }))),

  press: (model, facts, unit) => oneForEach(direct(waitings(model)), facts, ({ gap, shared, isRing }) => {
    if (gap < -0.5 || gap > TOUCH * unit) return `${gap.toFixed(1)} px apart`;
    return shared > 0 || isRing ? null : 'they do not meet';
  }),

  dial: (model, facts) => model.issues.filter((issue) => !isPast(issue)).flatMap((issue) => {
    const fact = facts.find(({ to }) => to === issue.key);
    if (!fact) return [`${issue.key}: has no letters`];
    const parts = issue.blockers.map((key) => 1 - 0.85 * model.get(key).ac.share);
    const em = issue.state === 'cycle' ? 1 : parts.length ? parts.reduce((sum, part) => sum + part, 0) / parts.length : Number(issue.unknown);
    const want = em * SLIP * fact.size;
    const off = Math.max(Math.abs(fact.least - want), Math.abs(fact.most - want));
    if (fact.isRing !== (issue.state === 'cycle')) return [`${issue.key}: is ${fact.isRing ? '' : 'not '}in a circle`];
    return off > 1 ? [`${issue.key}: out of line by ${fact.most.toFixed(1)} px instead of ${want.toFixed(1)}`] : [];
  }),

  paddy: (model, facts) => oneForEach(direct(waitings(model)), facts, ({ gap, isShared }) => {
    if (Math.abs(gap) > 1) return `${gap.toFixed(1)} px between the paddies`;
    return isShared ? null : 'the gate is not on their common bund';
  }),

  sun(model, facts) {
    const pairs = waitings(model);
    const walls = facts.filter((wall) => !wall.isCourt);
    const isInShade = ({ from, to }) => walls.some((wall) => wall.from === from && wall.shaded.some((name) => name.to === to && name.middle));
    const isInCourt = ({ from, to }) => facts.filter((wall) => wall.isCourt && wall.behind.includes(from) && wall.behind.includes(to)).length === 4;
    const ready = model.issues.filter((issue) => issue.state === 'ready').map((issue) => issue.key);
    return [
      ...pairs.filter((pair) => !(pair.isRing ? isInCourt : isInShade)(pair)).map((pair) => `${nameOf(pair)}: the sun reaches it`),
      ...facts.flatMap(({ from, shaded }) => shaded.filter(({ to }) => ready.includes(to))
        .map(({ to }) => `${to} can start, but ${from} takes its sun`)),
      ...walls.filter(({ from }) => !pairs.some((pair) => pair.from === from && !pair.isRing))
        .map(({ from }) => `${from}: a wall that nobody waits behind`),
    ];
  },
};

/** `{ count, problems }`: how many waits there are, and what is wrong with their picture. `unit` is the scale of the screen. */
export function judgeEdges(world, model, facts, unit = 1) {
  return { count: waitings(model).length, problems: JUDGES[world](model, facts, unit) };
}
