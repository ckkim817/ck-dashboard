import assert from 'node:assert/strict';
import test from 'node:test';

import { modelOf } from './support.mjs';
import { place, plan } from '../src/solve/stack.mjs';

const meets = (a, b) => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6;

for (const [kind, ...done] of [['demo'], ['demo', 'DEMO-5'], ['cycle'], ['rich'], ['busy']]) {
  test(`${[kind, ...done].join(' without ')}: whoever waits lies under what it waits for, and nothing overlaps`, () => {
    const drawn = plan(modelOf(kind, ...done));
    const { boxes, contacts, wanted } = place(drawn, { touch: 0.006, gap: 0.017 });
    assert.equal(contacts, wanted);
    for (const block of drawn.blocks) {
      const own = boxes.get(block);
      assert.ok(own.x1 > own.x0 && own.y1 > own.y0, block.key);
      assert.ok(own.x0 >= -1e-6 && own.x1 <= 1 + 1e-6 && own.y0 >= -1e-6 && own.y1 <= 1 + 1e-6, block.key);
      for (const other of drawn.pressing(block)) {
        const upper = boxes.get(other);
        assert.ok(meets(own, upper) && Math.abs(own.y0 - upper.y1) <= 0.009, `${other.key} on ${block.key}`);
      }
      for (const other of drawn.blocks) {
        const theirs = boxes.get(other);
        if (other === block || !meets(own, theirs)) continue;
        assert.ok(own.y1 <= theirs.y0 + 1e-6 || theirs.y1 <= own.y0 + 1e-6, `${other.key} over ${block.key}`);
      }
    }
  });
}

test('a cycle is one block, and something undecided has no weight', () => {
  const cycle = plan(modelOf('cycle'));
  assert.deepEqual(cycle.blocks.filter((block) => block.ring).map((block) => block.ring.length), [3]);
  assert.ok(!plan(modelOf('demo')).blockOf.has('DEMO-13'));
});

test('the lead gets at least the width it asks for', () => {
  const drawn = plan(modelOf('demo'));
  for (const leadShare of [0.36, 0.5]) {
    const { x0, x1 } = place(drawn, { leadShare }).boxes.get(drawn.lead);
    assert.ok(x1 - x0 >= leadShare * 0.9, `${x1 - x0} for ${leadShare}`);
  }
});
