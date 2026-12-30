// Runs the tests of this folder, two at a time, while the gate holds the one slot for a browser.
//   slot-lock --pool browser -- node web/e2e/run.mjs [--base <commit>]
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { BUSY } from '../scripts/busy.mjs';

const HERE = import.meta.dirname;
const base = process.argv.includes('--base') ? process.argv.slice(process.argv.indexOf('--base')) : [];
/** The longest first. */
const TESTS = [
  ['faults'],
  ['access'],
  ['shell-cases'],
  ['looks'],
  ['remount'],
  ['flows'],
  ...(base.length > 0 ? [['looks', ...base]] : []), // compares two versions of the page. The one above tests itself
];
/** Both write web/.cache/libraries, so the second one begins in the same lane when the first has ended. */
const AFTER = { access: ['libraries'] };
/** Parts of their own: the first one measures time, and the other one tests the probes and not the page. */
const ALONE = ['speed', 'probe-cases'];
const known = new Set([...TESTS, ...Object.values(AFTER)].map(([name]) => name).concat(ALONE));
const lost = readdirSync(HERE)
  .filter((file) => file.endsWith('.mjs') && !known.has(path.parse(file).name))
  .filter((file) => /^await test\(/m.test(readFileSync(path.join(HERE, file), 'utf8')));
for (const file of lost) console.log(`web/e2e/${file}  is a test that nobody runs. Write it into e2e/run.mjs`);

/** News for people: gate.mjs shows these lines also when everything has passed. */
const isNews = (line) => /^(changed|same) /.test(line);
const took = [];
const codes = [];
const one = ([name, ...args]) =>
  new Promise((done) => {
    const began = performance.now();
    // tied.mjs ends the test when this process is gone, whatever has ended it.
    const child = spawn(process.execPath, ['--import', path.join(HERE, '../scripts/tied.mjs'), path.join(HERE, `${name}.mjs`), ...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (some) => (text += some));
    child.once('close', (code) => {
      took.push(`${name} ${((performance.now() - began) / 1000).toFixed(1)}`);
      const lines = text.trimEnd().split('\n');
      const own = lines.filter((line) => !isNews(line));
      const isFine = code === 0 && lines.at(-1).startsWith('ok');
      codes.push(isFine ? 0 : code === BUSY ? BUSY : 1);
      const wrong = own.filter((line) => line.startsWith('WRONG '));
      const why = isFine ? [] : wrong.length > 0 ? wrong : own.slice(-3);
      for (const line of [...lines.filter(isNews), ...why.map((said) => `web/e2e/${name}.mjs  ${said}`)]) console.log(line);
      done();
    });
  });
const queue = [...TESTS];
const lane = async () => {
  for (let next = queue.shift(); next; next = queue.shift()) {
    await one(next);
    if (AFTER[next[0]]) await one(AFTER[next[0]]);
  }
};
await Promise.all([lane(), lane()]);
// A failure counts more than a missing result.
const code = lost.length > 0 || codes.includes(1) ? 1 : codes.includes(BUSY) ? BUSY : 0;
console.log(`${{ 0: 'ok', 1: 'FAIL', [BUSY]: 'NO RESULT' }[code]} ${took.length} files: ${took.join(', ')}`);
process.exitCode = code;
