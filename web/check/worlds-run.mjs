// node web/check/worlds-run.mjs SMALL|LARGE [world | 1/2] [core file]: visits every state. `1/2` takes every second world, for two processes. A violation and a world that was cut off are both a failure, and then only those worlds are listed: the gate reads every line before FAIL as a cause.
import { setFlagsFromString } from 'node:v8';
import { explore } from './explore.ts';
import * as worlds from './worlds.ts';

// Every world brings objects of a new shape, so V8 compiles the same functions again and again. Less inlining makes that cheaper, and the code is about as fast.
setFlagsFromString('--max-inlined-bytecode-size-cumulative=100');
const core = await import(process.argv[4] ?? '../src/state/page.ts');
const set = worlds[process.argv[2]];
const only = process.argv[3];
const share = /^(\d+)\/(\d+)$/.exec(only ?? '');
const good = [];
const bad = [];
for (const [index, [name, limits]] of Object.entries(set).entries()) {
  if (share ? index % share[2] !== share[1] - 1 : only && name !== only) continue;
  const out = explore(core, limits, 1_500_000);
  (out.complete ? good : bad).push(
    `${name}: ${limits.parts.join(' ') || 'no parts'} on ${limits.scopes.join(' ')}: ${out.states} states, ${out.moves} moves, depth ${out.depth}, ${(out.ms / 1000).toFixed(2)} s, ${Math.round(process.memoryUsage().rss / 1048576)} MB, ${out.complete ? 'complete' : out.found ? `VIOLATION ${out.found.invariant}: ${out.found.path.join(' > ')}` : 'cut off'}`,
  );
}
if (good.length + bad.length === 0) bad.push(`${process.argv[2]} ${only}: no such world`);
for (const line of bad.length > 0 ? bad : good) console.log(line);
console.log(bad.length > 0 ? `FAIL ${bad.length} of ${bad.length + good.length} worlds` : `ok: ${good.length} worlds, every state visited`);
if (bad.length > 0) process.exitCode = 1;
