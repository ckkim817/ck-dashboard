import test from 'node:test'; import * as fc from 'fast-check';
test('forgotten await', () => {
  fc.assert(fc.property(fc.integer(), (n) => n === n + 1)); // P1 fc.assert without await expect: @typescript-eslint/no-floating-promises
});
test('correct', async () => { await fc.assert(fc.property(fc.integer(), (n) => Number.isInteger(n))); });
