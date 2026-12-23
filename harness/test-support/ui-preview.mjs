// Serves the real dashboard on top of an invented roadmap, to look at the page and to try things out.
// Writes work, but nothing reaches Orca or Linear, and a restart forgets them.
//   node harness/test-support/ui-preview.mjs [--scenario rich] [--port 4399]

import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

import { createDashboardServer, shutdown } from '../dashboard/server.mjs';
import { FakeOrcaError, createFakeOrca } from './demo.mjs';
import { ROADMAP, bigDemo, cycleDemo, emptyDemo, richDemo } from './ui-fixtures.mjs';

const HOST = '127.0.0.1';
const RETRY_AFTER = 120;
const SLOW_MS = 4000;

const fail = (code, data) => () => { throw new FakeOrcaError(code, data); };
const everyMethod = Object.keys(createFakeOrca(emptyDemo())).filter((name) => name !== 'calls');
const allDown = Object.fromEntries(everyMethod.map((name) => [name, fail('runtime_unavailable')]));

async function listSlowly(query, original) {
  await delay(SLOW_MS);
  return original(query);
}

/** The first read of the board works and every later one hits the limit. */
function limitReads() {
  let reads = 0;
  return {
    listIssues(query, original) {
      if (query.parentId) reads += 1;
      return query.parentId && reads > 1 ? fail('linear_rate_limited', { retryAfter: RETRY_AFTER })() : original(query);
    },
  };
}

/** Each scenario gives the roadmap and the methods of the Orca client that behave differently. */
export const SCENARIOS = new Map([
  ['rich', () => ({ demo: richDemo() })],
  ['cycle', () => ({ demo: cycleDemo() })],
  ['empty', () => ({ demo: emptyDemo() })],
  ['big', () => ({ demo: bigDemo() })],
  ['partial-failure', () => ({ demo: richDemo(), overrides: { addRelation: fail('linear_timeout') } })],
  ['rate-limited', () => ({ demo: richDemo(), overrides: limitReads() })],
  ['orca-down', () => ({ demo: richDemo(), overrides: allDown })],
  ['slow', () => ({ demo: richDemo(), overrides: { listIssues: listSlowly } })],
]);

/** The dashboard server over one scenario, not listening yet. `options` go to createDashboardServer. */
export function createPreviewServer(scenario, options = {}) {
  const { demo, overrides } = SCENARIOS.get(scenario)();
  return createDashboardServer({ orca: createFakeOrca(demo, overrides), env: { ROADMAP_PARENT: ROADMAP }, ...options });
}

function main(argv) {
  const { values } = parseArgs({
    args: argv, options: { scenario: { type: 'string', default: 'rich' }, port: { type: 'string', default: '4399' } },
  });
  if (!SCENARIOS.has(values.scenario)) throw new Error(`--scenario must be one of ${[...SCENARIOS.keys()].join(', ')}`);
  const server = createPreviewServer(values.scenario);
  server.once('error', (error) => { throw error; });
  server.listen(Number(values.port), HOST, () => {
    console.log(`ui-preview: ${values.scenario} on http://${HOST}:${server.address().port}/ (pid ${process.pid})`);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => shutdown(server).then(() => process.exit(0)));
}

if (import.meta.main) main(process.argv.slice(2));
