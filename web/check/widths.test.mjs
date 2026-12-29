import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutBoard } from '../src/core/layout.ts';
import { overlaps } from './widths.mjs';

test('no width and no lane makes cards overlap or leave the board', () => {
  const { count, wrong } = overlaps(layoutBoard);
  console.log(`${count} boards`);
  assert.deepEqual(wrong, []);
  assert.equal(count, 123_029);
});
