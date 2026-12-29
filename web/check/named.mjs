// Tests that take the functions they are about, so that check/judges.mjs can ask the same questions of a changed copy.
import { test } from 'node:test';

/** `check(name, run)` adds one. `runAll(real)` hands all of them to `node --test`, and `first(functions)` gives the name of the first one that fails, or null. */
export function named() {
  const all = [];
  return {
    check: (name, run) => all.push([name, run]),
    runAll: (real) => all.forEach(([name, run]) => test(name, () => run(real))),
    first: async (functions) => {
      for (const [name, run] of all)
        try {
          await run(functions);
        } catch {
          return name;
        }
      return null;
    },
  };
}
