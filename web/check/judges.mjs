// Who notices a changed file. Every file of `core`, `state` and `transport` has one line here, and a file without one stops the run instead of being left out.
export const JUDGE = {
  'state/page.ts': 'worlds',
  'state/promises.ts': 'promises',
  'state/poll.ts': 'properties',
  'state/board.ts': 'boards',
  'state/trace.ts': 'traces',
  'core/keep.ts': 'boards',
  'core/layout.ts': 'drawings',
  'core/edges.ts': 'drawings',
  'core/cycle.ts': 'cycles',
  'core/ids.ts': 'properties',
  'core/schema.ts': 'schemas',
  'transport/http.ts': 'contract',
};
/** What finds most in the shortest time comes first. This is only an order: a world that is not in it comes last, and check/worlds.ts alone says which there are. */
const ORDER = [
  'twice',
  'doubles',
  'twins',
  'hover',
  'boards',
  'drafts',
  'project',
  'again',
  'home',
  'either',
  'rival',
  'dialogs',
  'quick',
  'roadmap',
  'navigation',
  'pointer',
  'issue',
  'meta',
  'orphan',
  'doubt',
  'gone',
  'titles',
];
/** Runs in a worker. Returns `judge(name, module)`, which gives the first thing that is wrong, or null when nobody notices the change. */
export async function judges({ harness, plants }) {
  const { explore } = await import('./explore.ts');
  const { SMALL } = await import('./worlds.ts');
  const names = new Set([...ORDER.filter((name) => name in SMALL), ...Object.keys(SMALL)]);
  const worlds = (core) => {
    for (const name of names) {
      const out = explore(core, SMALL[name], 400_000);
      if (out.found || !out.complete) return `${out.found?.invariant ?? 'too many states'} in ${name}`;
    }
    return null;
  };
  let real;
  const server = async () => (real ??= (await import('./contract.mjs')).loadServer(harness));
  let known;
  const answers = async () => (known ??= (await import('./schemas.mjs')).answers(harness));
  const { functionsOf, property } = await import('./properties.mjs');
  const broken = async (changed) => (await property({ ...(await functionsOf()), ...changed }, { seed: 1 }))?.split('\n')[0] ?? null;
  const all = {
    worlds,
    // A promise is too weak when a planted bug gets through, and too strong when it is broken in a healthy world.
    async promises({ broken }) {
      for (const { name, rule, world, file } of plants) {
        const got = explore({ ...(await import(file)), broken }, SMALL[world], 400_000).found?.invariant;
        if (got !== rule) return `a planted bug gets through: ${name}`;
      }
      return worlds({ ...(await import('../src/state/page.ts')), broken });
    },
    properties: broken,
    async boards(changed) {
      const { wrongIn } = await import('./board.test.mjs');
      return wrongIn({ ...(await import('../src/state/board.ts')), ...(await import('../src/core/keep.ts')), ...changed });
    },
    traces: async (changed) => (await import('./trace.test.mjs')).wrongIn(changed),
    async drawings(changed) {
      const functions = { ...(await functionsOf()), ...changed };
      await (await import('./differential.test.mjs')).sameAsV1(functions); // it throws
      const { overlaps } = await import('./widths.mjs');
      const { wrongIn } = await import('./layout.test.mjs');
      return overlaps(functions.layoutBoard).wrong[0] ?? (await wrongIn(functions)) ?? (await broken(changed));
    },
    async cycles(changed) {
      (await import('./differential.test.mjs')).sameCycles(changed);
      return null;
    },
    async schemas(changed) {
      const { widths } = await import('./schemas.mjs');
      return widths(changed, await answers())[0]?.join(': ') ?? null;
    },
    async contract(api) {
      const { contract, simulation } = await import('./contract.mjs');
      const first = (await contract(api, await server()))[0] ?? (await simulation(api, await server())).wrong[0];
      if (first) return first;
      const { REAL, simulate } = await import('./simulate.mjs');
      for (let seed = 1; seed <= 120; seed += 1) {
        const { broken: rule } = await simulate({ ...REAL, createTransport: api.createTransport }, seed);
        if (rule !== null) return rule;
      }
      return null;
    },
  };
  return async (name, file) => {
    try {
      return await all[name](await import(file));
    } catch (error) {
      return `threw ${error.message.split('\n')[0].slice(0, 60)}`;
    }
  };
}
