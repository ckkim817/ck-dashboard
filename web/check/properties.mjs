// The small functions of `core` and `state/poll`, with random input: what must hold for every value, not for a few examples.
import { isDeepStrictEqual } from 'node:util';
import * as fc from 'fast-check';
const workspace = fc.constantFrom(null, 'W1', 'W2');
const live = fc.record({ kind: fc.constantFrom('parent', 'team', 'project'), id: fc.constantFrom('DEMO-1', 'DEMO', 'X'), workspace });
const scope = fc.oneof(fc.constant(null), fc.record({ kind: fc.constant('sample') }), live);
const key = fc.constantFrom('DEMO-1', 'DEMO-2', 'X-1');
const ref = fc.record({ workspace, key });
/** A full board, so that long lines need a channel, and its edges in two orders. */
const board = fc
  .record({ columns: fc.integer({ min: 3, max: 6 }), lanes: fc.integer({ min: 1, max: 3 }), rows: fc.integer({ min: 1, max: 2 }) })
  .chain(({ columns, lanes, rows }) => {
    const spots = Array.from({ length: columns * lanes * rows }, (_, i) => ({
      identifier: `DEMO-${i + 1}`,
      col: i % columns,
      laneIndex: Math.floor(i / columns) % lanes,
      row: Math.floor(i / (columns * lanes)),
    }));
    const place = fc.nat({ max: spots.length - 1 });
    const edge = fc.record({ a: place, b: place, kind: fc.constantFrom('hard', 'soft'), directed: fc.boolean() });
    return fc
      .uniqueArray(
        edge.filter(({ a, b }) => a !== b),
        { minLength: 2, maxLength: 16, selector: ({ a, b }) => `${a} ${b}` },
      )
      .map((list) =>
        list.map(({ a, b, ...rest }) => {
          const [from, to] = [`DEMO-${a + 1}`, `DEMO-${b + 1}`];
          return { id: `${from}>${to}`, from, to, ...rest };
        }),
      )
      .chain((edges) =>
        fc.record({
          grid: fc.constant({
            dag: { columns, tentativeCol: null },
            lanes: Array.from({ length: lanes }, (_, index) => ({
              name: `L${index}`,
              index,
              rows,
              issues: spots.filter(({ laneIndex }) => laneIndex === index).map(({ identifier }) => identifier),
            })),
            issues: spots,
          }),
          edges: fc.constant(edges),
          mixed: fc.shuffledSubarray(edges, { minLength: edges.length }),
        }),
      );
  });
export const properties = ({
  draftKey,
  isIssueKey,
  isNonEmpty,
  isSameRef,
  isSameScope,
  layoutBoard,
  nextTicket,
  retryDelay,
  routeEdges,
  toIssueKey,
  toSeconds,
}) => ({
  'a wait is null or fits a timer': fc.property(
    fc.oneof(
      fc.constant(null),
      fc.string(),
      fc.integer().map(String),
      fc.double().map(String),
      fc.bigInt({ min: 0n }).map(String),
      fc.constantFrom('0', '-5', '2147484', 'Infinity', '1e9', ' 7', '7 '),
    ),
    (header) => {
      const wait = toSeconds(header);
      return (
        (wait === null) === !(header !== null && /^\d+$/.test(header) && !/^0+$/.test(header)) &&
        (wait === null ||
          (Number.isInteger(wait) && wait >= 1 && wait <= 86_400 && (Number(header) > 86_400 || wait === Number(header)))) &&
        retryDelay(wait) >= 1000 &&
        retryDelay(wait) <= 900_000
      );
    },
  ),
  'two scopes are the same exactly when they read the same': fc.property(
    scope,
    scope,
    (a, b) => isSameScope(a, b) === (JSON.stringify(a) === JSON.stringify(b)),
  ),
  'every issue has one draft, whichever board shows it': fc.property(
    live,
    key,
    live,
    key,
    (a, x, b, y) => (draftKey(a, x) === draftKey(b, y)) === (a.workspace === b.workspace && x === y),
  ),
  'two issues are the same exactly when they read the same': fc.property(
    ref,
    ref,
    (a, b) => isSameRef(a, b) === (JSON.stringify(a) === JSON.stringify(b)),
  ),
  'an issue key is text that Linear could have made': fc.property(
    fc.oneof(fc.string(), fc.stringMatching(/^[A-Z0-9]{1,4}-[0-9]{1,4}$/), key),
    (text) => toIssueKey(text) === (/^[A-Z][A-Z0-9]*-[0-9]+$/.test(text) ? text : null),
  ),
  'only text can be an issue key': fc.property(
    fc.anything(),
    (value) => isIssueKey(value) === (typeof value === 'string' && toIssueKey(value) !== null),
  ),
  'a ticket is never used twice': fc.property(fc.nat(), (n) => nextTicket(n) > n),
  'the order of the edges changes no line': fc.property(board, ({ grid, edges, mixed }) => {
    const layout = layoutBoard(grid, 1440);
    const lines = new Map(routeEdges(layout, edges).map((line) => [line.id, line]));
    return routeEdges(layout, mixed).every((line) => isDeepStrictEqual(line, lines.get(line.id)));
  }),
  'a list is empty or not': fc.property(fc.array(fc.nat()), (list) => isNonEmpty(list) === Boolean(list.length)),
});
/** Everything that the properties are about. knip-bun follows only an import that names its file. */
export const functionsOf = async () => ({
  ...(await import('../src/core/ids.ts')),
  ...(await import('../src/state/poll.ts')),
  ...(await import('../src/core/layout.ts')),
  ...(await import('../src/core/edges.ts')),
});
/** The first property that does not hold, or null. `functions` is what `functionsOf` returns, with a changed file on top. */
export async function property(functions, options) {
  for (const [name, rule] of Object.entries(properties(functions)))
    try {
      await fc.assert(rule, { numRuns: 2000, ...options });
    } catch (error) {
      return `${name}\n${error.message}`;
    }
  return null;
}
if (import.meta.main) {
  const functions = await functionsOf();
  const wrong = await property(functions);
  console.log(wrong ? `WRONG ${wrong}` : `${Object.keys(properties(functions)).length} properties with 2,000 inputs each, 0 wrong`);
  process.exitCode = wrong ? 1 : 0;
}
