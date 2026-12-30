// node web/scripts/lab.mjs [--scenario <name>] [--live]
//   Shows web/dist with invented data on a free port. Writes work, and a restart forgets them. --live reads the real roadmaps instead.
// Not check/lab.mjs, which makes a repository for the tests of the gate.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createDashboardServer, shutdown } from '../../harness/dashboard/server.mjs';
import { createPreviewServer, SCENARIOS } from '../../harness/test-support/ui-preview.mjs';

const publicDir = path.join(import.meta.dirname, '../dist');
const stop = (text, code) => {
  console.log(`FAIL: ${text}`);
  process.exit(code);
};
const read = () => {
  try {
    return parseArgs({ options: { scenario: { type: 'string', default: 'rich' }, live: { type: 'boolean', default: false } } }).values;
  } catch (error) {
    return stop(error.message.split('\n')[0], 2);
  }
};
const { scenario, live } = read();
if (!SCENARIOS.has(scenario)) stop(`--scenario is one of ${[...SCENARIOS.keys()].join(', ')}`, 2);
if (!existsSync(path.join(publicDir, 'index.html'))) stop('there is no page in web/dist yet. Build it: node web/scripts/build.mjs', 1);
const server = live ? createDashboardServer({ publicDir }) : createPreviewServer(scenario, { publicDir });
server.listen(0, '127.0.0.1', () => {
  console.log(
    `${live ? 'the real roadmaps' : `invented data, ${scenario}`}: http://127.0.0.1:${server.address().port}/${live ? '' : '?parent=DEMO-1'}`,
  );
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => shutdown(server).then(() => process.exit(0)));
