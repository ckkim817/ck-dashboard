// node web/scripts/tests.mjs [--again] [<glob>...]   runs tests, and prints every failure as one line of JSON for gate.mjs. The last line is the verdict.
// Without a glob it runs what `node --test` finds in this folder. A file without test() counts as one test: it passes with exit code 0.
// --again: what has failed runs once more by itself, and only a second failure counts. For tests with a limit in milliseconds, which a busy computer fails.
import { existsSync, globSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { run } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';

const plain = (error, depth = 0) =>
  error !== null && typeof error === 'object'
    ? {
        message: String(error.message ?? error),
        stack: String(error.stack ?? ''),
        ...(error.cause !== undefined && depth < 8 ? { cause: plain(error.cause, depth + 1) } : {}),
      }
    : { message: String(error), stack: '' };

/** Runs them all once and returns { count, failed: [{ test, error }] }. */
async function once(options) {
  const spoken = new Map();
  const failed = [];
  let count = 0;
  for await (const { type, data } of run({ ...options, concurrency: true })) {
    if (type === 'test:stderr') spoken.set(data.file, `${spoken.get(data.file) ?? ''}${data.message}`);
    if (type === 'test:summary' && data.file === undefined) count = data.counts.tests;
    // A suite fails with its tests. They are in the list already.
    if (type !== 'test:fail' || data.details.error.failureType === 'subtestsFailed') continue;
    // A file that cannot even start has said why on stderr.
    const isFile = data.name === data.file || data.details.error.cause === 'test failed';
    const why = isFile ? { message: /^\s*(\w*Error.*)$/m.exec(spoken.get(data.file) ?? '')?.[1], stack: spoken.get(data.file) } : null;
    failed.push({ test: data.name, error: why?.message ? why : plain(data.details.error.cause ?? data.details.error) });
  }
  return { count, failed };
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { again: { type: 'boolean', default: false } } });
const found = positionals.map((glob) => ({ glob, files: globSync(glob) }));
// Otherwise a test that was moved away would pass.
const lost = found
  .filter(({ files }) => files.length === 0)
  .map(({ glob }) => ({ test: glob, error: { message: 'no file has this name, so nothing was tested', stack: '' } }));
const options = positionals.length > 0 ? { files: found.flatMap(({ files }) => files).toSorted() } : {};
let count = 0;
let failed = [];
let slow = [];
if (!values.again) ({ count, failed } = await once(options));
else {
  const temp = mkdtempSync(path.join(tmpdir(), 'ck-tests-'));
  process.once('exit', () => rmSync(temp, { recursive: true, force: true }));
  options.rerunFailuresFilePath = path.join(temp, 'state.json');
  ({ count, failed } = await once(options));
  slow = failed.map(({ test }) => test);
  // Node writes down what has passed right after the last event.
  for (let i = 0; i < 500 && !existsSync(options.rerunFailuresFilePath); i += 1) await delay(10);
  if (slow.length > 0) ({ failed } = await once(options));
}
if (count === 0 && lost.length === 0) lost.push({ test: 'all', error: { message: 'no test ran', stack: '' } });
const bad = [...lost, ...failed];
const second = slow.length > 0 ? `, ${slow.length} only at the second try: ${slow.join(', ').slice(0, 200)}` : '';
for (const one of bad) console.log(JSON.stringify(one));
console.log(bad.length === 0 ? `ok ${count} tests${second}` : `FAIL ${bad.length} of ${count} tests`);
process.exitCode = bad.length === 0 ? 0 : 1;
