// node web/check/mutate.mjs [--file state/page.ts ...] [--lines state/page.ts:186-200 ...] [--seconds <n>] [--workers 4] [--seed 1] [--harness <dir>] [--json <file>]: is every small change of `core`, `state` and `transport` noticed?
// The compiler sees all mutants in one run. Those that compile go to the check of their file (judges.mjs), in seeded order, until all have an answer or `--seconds` are over.
// The time on the wall ends no mutant: on a busy computer it is only slow, and calling it noticed would hide a survivor.
// One that never ends is noticed, and so is one that waits for ever or fills the memory: its own thread has worked 10 times as long as the unchanged file needs, however busy the computer is.
// One mutant that was not reached, or the unchanged file without an answer: exit 75, no result. A survivor alone is no failure: the list is for people.
// A part that V8 does not count (`must`) goes first and always, whatever the compiler and the clock say. When it throws and nobody notices, no test ran it: exit 1.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { BusyError, exitOf } from '../scripts/busy.mjs';
import { told } from '../scripts/unrun.mjs';
import { JUDGE, judges } from './judges.mjs';
const web = path.join(import.meta.dirname, '..');
const ENDLESS = { times: 10, ms: 10_000, look: 2000 };
/** More than `mb` is noticed: what survives needs up to 1,000. The thread itself may take more, because V8 can end the whole process when a thread reaches its own limit. */
const FULL = { mb: 2500, look: 250 };
const MEMORY = { maxOldGenerationSizeMb: 4096 };
if (!isMainThread) {
  // A promise that fails and that nobody waits for would end a test run, so it counts as noticed. It is told one turn later, before the next mutant comes.
  const judge = await judges(workerData);
  let lost = null;
  for (const kind of ['unhandledRejection', 'uncaughtException'])
    process.on(kind, (error) => {
      lost ??= `threw ${error?.name ?? error}, and nobody waited for it`;
    });
  parentPort.on('message', async ({ by, file, ping }) => {
    if (ping) {
      parentPort.postMessage({ pong: process.threadCpuUsage().user + process.threadCpuUsage().system });
      return;
    }
    lost = null;
    const found = await judge(by, file);
    await new Promise((done) => {
      setImmediate(() => setImmediate(done));
    });
    parentPort.postMessage(found ?? lost);
  });
  parentPort.postMessage('ready');
} else await main();

/** Every reason is one line with `WRONG`, and the verdict is always the last line. When a control has failed, no number means anything. */
function finish(reasons, { all = 0, compiler = 0, noticed = 0, survived = 0, open = 0 } = {}) {
  for (const reason of reasons) console.log(`WRONG ${reason.trim().replaceAll(/\s*\n\s*/g, ' ')}`);
  if (reasons.length > 0) process.exitCode = 1;
  console.log(
    `${process.exitCode ? 'FAIL' : 'ok'} ${all} mutants: compiler ${compiler}, noticed ${noticed}, survived ${survived}, not reached ${open}`,
  );
}
async function main() {
  const { mutantsOf, close } = await import('./mutants.mjs');
  const { values: o } = parseArgs({
    options: {
      file: { type: 'string', multiple: true },
      seconds: { type: 'string', default: 'Infinity' },
      workers: { type: 'string', default: '4' },
      seed: { type: 'string', default: '1' },
      lines: { type: 'string', multiple: true, default: [] },
      harness: { type: 'string', default: path.join(web, '../harness') },
      json: { type: 'string' },
    },
  });
  const began = performance.now();
  const isCode = (name) => /(?<!\.d)\.ts$/.test(name);
  const there = ['core', 'state', 'transport'].flatMap((folder) =>
    readdirSync(path.join(web, 'src', folder), { recursive: true })
      .map((name) => `${folder}/${name}`)
      .filter(isCode),
  );
  let lines;
  try {
    lines = told(web, o.lines);
  } catch (error) {
    finish([error.message]);
    return;
  }
  const files = o.file ?? (o.lines.length ? [...lines.keys()].filter(isCode) : there);
  if (!files.length) {
    console.log('ok 0 mutants: no file with code has changed');
    return;
  }
  // Every mutant lies beside its original in a copy of src/, as `core/ids.m-12.ts`. So no import has to be written again, whatever its quotes and its folder, and nothing is written into the project.
  const dir = mkdtempSync(path.join(tmpdir(), 'ck-mutants-'));
  const wrong = [];
  try {
    for (const file of new Set([...there, ...files])) if (!JUDGE[file]) wrong.push(`nobody checks ${file}: write it into check/judges.mjs`);
    if (wrong.length) {
      finish(wrong);
      return;
    }
    const texts = Object.fromEntries(files.map((file) => [file, readFileSync(path.join(web, 'src', file), 'utf8')]));
    const mutants = files.flatMap((file) =>
      mutantsOf(path.basename(file), texts[file], lines.get(file) ?? null).map((m) => ({ ...m, of: file, by: JUDGE[file] })),
    );
    close();
    let seed = Number(o.seed);
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (const m of mutants) m.key = random();
    mutants.sort((a, b) => a.key - b.key);
    cpSync(path.join(web, 'src'), path.join(dir, 'src'), { recursive: true });
    symlinkSync(path.join(web, 'node_modules'), path.join(dir, 'node_modules'));
    writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
    const place = (id, of, code) => {
      const file = path.join(dir, 'src', of.replace(/ts$/, `${id}.ts`));
      writeFileSync(file, code);
      return file;
    };
    mutants.forEach((m, i) => {
      m.file = place(`m-${i}`, m.of, m.code);
    });
    const controls = files.map((of, i) => ({ of, by: JUDGE[of], file: place(`m-healthy${i}`, of, texts[of]), control: true }));
    place('m-typo', files[0], `${texts[files[0]]}\nexport const wrong: number = 'text';\n`);
    // The settings are those of the project (2.2: `es2026`, no types of a browser or of Node), and never a second list that could drift away from them.
    writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        extends: path.join(web, 'tsconfig.base.json'),
        compilerOptions: { composite: false, emitDeclarationOnly: false, noEmit: true, rootDir: null, outDir: null },
        include: ['src/**/*.m-*.ts'],
      }),
    );
    const said = spawnSync(path.join(web, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.json', '--pretty', 'false'], {
      cwd: dir,
      encoding: 'utf8',
      maxBuffer: 1e9,
    })
      .stdout.split('\n')
      .filter((line) => /error TS\d+/.test(line));
    const names = said.map((line) => /\.m-(\w+)\.ts\(\d+,\d+\): error /.exec(line)?.[1] ?? null);
    const bad = new Set(names);
    // Without these three, a compiler that never ran would look like one that has nothing to say.
    const sick = names.findIndex((name) => name?.startsWith('healthy'));
    if (sick >= 0) wrong.push(`the unchanged copy does not compile: ${said[sick]}`);
    if (!bad.has('typo')) wrong.push('the planted type error was not reported');
    if (bad.has(null)) wrong.push(`a message without a mutant: ${said[names.indexOf(null)]}`);
    if (wrong.length) {
      finish(wrong);
      return;
    }
    const plants = [];
    if (files.includes('state/promises.ts')) {
      const { PLANTS, planted } = await import('./plant.mjs');
      const { PROMISES } = await import('../src/state/promises.ts');
      const { SMALL } = await import('./worlds.ts');
      const page = readFileSync(path.join(web, 'src/state/page.ts'), 'utf8');
      for (const line of readFileSync(path.join(web, 'expect.txt'), 'utf8').trim().split('\n')) {
        const [, name, rule, world] = /^(.*): ([a-z-]+) in "([a-z0-9 ]+)"(?: without the promises)?$/.exec(line);
        if (rule in PROMISES && SMALL[world])
          plants.push({
            name,
            rule,
            world,
            file: place(
              `p-${plants.length}`,
              'state/page.ts',
              planted(
                page,
                PLANTS.find(([one]) => one === name),
              ),
            ),
          });
      }
    }
    const alive = mutants.filter(({ must }, i) => must || !bad.has(String(i)));
    const compiled = performance.now() - began;
    const end = began + Number(o.seconds) * 1000;
    const by = {};
    const needs = {}; // file -> how long the check of the unchanged file works, in ms
    let at = 0;
    // The fourth control goes first in the queue: a check that rejects the unchanged file, or cannot even start, would call every mutant noticed.
    const queue = [...controls, ...alive.toSorted((a, b) => b.must - a.must)];
    const stop = (it, what, list = wrong) => {
      list.push(`the check ${it.by} does not accept the unchanged ${it.of}: ${what}`);
      at = queue.length;
    };
    const need = { harness: path.resolve(o.harness), plants };
    await Promise.all(
      Array.from(
        { length: Number(o.workers) },
        () =>
          new Promise((done, fail) => {
            let worker;
            /** What the thread is asked at the moment, or null. */
            let current = null;
            let clock;
            let scale;
            let from;
            /** Answers in a row in which the thread had nothing to do. */
            let idle = 0;
            let before = null;
            let isAsked = false;
            /** How long the thread has worked for it, in ms. A thread in a loop answers this too. */
            const worked = async () => {
              const [a, b] = [await from, await worker.cpuUsage()];
              return (b.user + b.system - a.user - a.system) / 1000;
            };
            /** `found`: what was noticed, null for nothing, and undefined when there was no answer in time. `isLost`: the thread is of no use any more. */
            const settle = async (found, isLost = false) => {
              if (current === null) return;
              const mine = current;
              current = null;
              clearInterval(clock);
              clearInterval(scale);
              if (!mine.control) {
                mine.found = found;
                if (found) {
                  const rule = found
                    .replace(/ in [\w ]+$/, '')
                    .replace(/^threw.*/, 'threw')
                    .slice(0, 60);
                  by[rule] = (by[rule] ?? 0) + 1;
                }
              } else if (found) stop(mine, found);
              else needs[mine.of] = await worked();
              if (isLost) {
                await worker.terminate();
                start(next);
              } else next();
            };
            const next = () => {
              if (at >= queue.length || (performance.now() > end && !queue[at].must && !queue[at].control)) {
                worker.terminate();
                done();
                return;
              }
              const mine = queue[at];
              at += 1;
              current = mine;
              from = worker.cpuUsage();
              idle = 0;
              before = null;
              clock = setInterval(async () => {
                if (current === mine && !isAsked) {
                  isAsked = true;
                  worker.postMessage({ ping: true });
                }
                const ms = await worked().catch(() => 0);
                if (current === mine && mine.of in needs && ms > Math.max(ENDLESS.ms, ENDLESS.times * needs[mine.of]))
                  await settle('never ends', true);
              }, ENDLESS.look);
              scale = setInterval(async () => {
                const heap = await worker.getHeapStatistics().catch(() => null);
                if (current === mine && heap !== null && heap.used_heap_size > FULL.mb * 2 ** 20) await settle('fills the memory', true);
              }, FULL.look);
              worker.postMessage(mine);
            };
            const start = (go) => {
              isAsked = false;
              worker = new Worker(new URL(import.meta.url), { workerData: need, resourceLimits: MEMORY });
              worker.on('message', (found) => {
                if (found?.pong === undefined) {
                  if (found === 'ready') go();
                  else void settle(found);
                  return;
                }
                isAsked = false;
                idle = before !== null && found.pong - before < 5000 ? idle + 1 : 0;
                before = found.pong;
                if (current !== null && idle >= 5) void settle('waits for ever', true);
              });
              worker.on('error', (error) => (error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? settle('fills the memory', true) : fail(error)));
            };
            start(next);
          }),
      ),
    );
    if (wrong.length) {
      finish(wrong);
      return;
    }
    const list = alive
      .filter(({ found }) => found === null)
      .sort((a, b) => files.indexOf(a.of) - files.indexOf(b.of) || a.line - b.line || a.column - b.column)
      .map(({ of, line, column, what }) => `${of}:${line}:${column} ${what}`);
    const table = Object.fromEntries(
      files.map((file) => {
        const mine = mutants.filter(({ of }) => of === file);
        const lives = alive.filter(({ of }) => of === file);
        return [
          file,
          {
            all: mine.length,
            compiler: mine.length - lives.length,
            by: JUDGE[file],
            noticed: lives.filter(({ found }) => found).length,
            survived: lives.filter(({ found }) => found === null).length,
            waiting: lives.filter(({ found }) => found === undefined).length,
          },
        ];
      }),
    );
    for (const [file, n] of Object.entries(table))
      console.log(
        `${file}: ${n.all} mutants: compiler ${n.compiler}, ${n.by} ${n.noticed}, survived ${n.survived}, not reached ${n.waiting}`,
      );
    console.log(
      `${(compiled / 1000).toFixed(1)} s to compile, ${((performance.now() - began) / 1000).toFixed(1)} s in all, seed ${o.seed}\n${JSON.stringify(by)}\n${list.join('\n')}`,
    );
    const unrun = alive.filter(({ must, found }) => must && found === null);
    const open = alive.filter(({ found }) => found === undefined).length;
    if (open) {
      const error = new BusyError(`${open} of ${mutants.length} mutants have no answer`);
      console.log(error.message);
      if (!unrun.length) process.exitCode = exitOf(error);
    }
    const total = Object.values(table).reduce(
      (sum, n) => ({
        all: sum.all + n.all,
        compiler: sum.compiler + n.compiler,
        noticed: sum.noticed + n.noticed,
        survived: sum.survived + n.survived,
      }),
      { all: 0, compiler: 0, noticed: 0, survived: 0 },
    );
    if (o.json) writeFileSync(o.json, JSON.stringify({ table, survived: list }, null, 1));
    finish(
      unrun.map(({ of, line, column, what }) => `no test runs this: ${of}:${line}:${column} ${what}`),
      { ...total, open },
    );
  } catch (error) {
    finish([error.message]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
