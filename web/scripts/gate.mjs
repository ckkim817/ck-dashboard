// node web/scripts/gate.mjs <0|1|corpus|rules> [--only <part>,<part>] [--verbose] [--wait <seconds>] [--ci]
//   0 after every edit, 1 before a commit. corpus and rules test the tests: every planted bug, and every rule removed once.
//   2 (before the review), mutants and merge are not built yet, and say so with exit 2.
//   All but 0 wait for a slot of this machine, for --wait seconds at most. --ci takes no slot, has no limits, and leaves out what needs a browser.
// The last line is the verdict. Exit 0: passed. 1: something is wrong. 2: a wrong command. 75: no result, the computer was too busy.
import { spawn, spawnSync } from 'node:child_process';
import { subscribe } from 'node:diagnostics_channel';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { judge, readLines, readStatic, readTests, report } from './report.mjs';
import { inSlot, TOO_BUSY } from './slot.mjs';
import { sweep } from './sweep.mjs';

const WEB = realpathSync(path.join(import.meta.dirname, '..'));
const REPO = path.dirname(WEB);
const LOGS = path.join(WEB, '.cache/gate');

/**
 * tier: a number is a part of that tier and of all higher ones, a word is a gate of its own.
 * step: the parts of one step run at the same time, and a step begins when the one before has passed.
 * pool: the part takes a slot of its own. Those of tier 1 share one of `cpu`, and tier 0 takes none.
 * limit: seconds after which a part has no result. Without it LIMIT says how many, or 300 for a part with a slot of its own.
 * isNeeded: false leaves the part out.
 */
export const PARTS = {
  // First and alone: the other parts start programs out of node_modules, and this one says whether they are the right ones.
  lockfile: { tier: 0, step: 0, limit: 30, run: ['scripts/lockfile.mjs', '--offline'], read: readLines('lockfile') },
  static: { tier: 0, step: 1, limit: 30, run: ['scripts/static.mjs'], read: readStatic },
  tests: {
    tier: 1,
    step: 1,
    run: [
      'scripts/tests.mjs',
      'check/**/*.test.{ts,mjs}',
      ...['contract', 'properties', 'schemas', 'simulate'].map((name) => `check/${name}.mjs`),
    ],
    read: readTests('tests'),
  },
  'worlds-1': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '1/4'], read: readLines('worlds-1') },
  'worlds-2': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '2/4'], read: readLines('worlds-2') },
  'worlds-3': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '3/4'], read: readLines('worlds-3') },
  'worlds-4': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '4/4'], read: readLines('worlds-4') },
  types: { tier: 'corpus', step: 0, pool: 'cpu', run: ['check/type-bugs.mjs'], read: readLines('types') },
  models: { tier: 'corpus', step: 0, pool: 'cpu', run: ['check/corpus.mjs'], read: readLines('models') },
  transport: { tier: 'corpus', step: 0, pool: 'cpu', run: ['check/plant-transport.mjs'], read: readLines('transport') },
  checks: { tier: 'corpus', step: 0, pool: 'cpu', run: ['check/plant-tests.mjs'], read: readLines('checks') },
  slots: {
    tier: 'corpus',
    step: 0,
    pool: 'browser',
    isNeeded: ({ isCi }) => !isCi,
    run: ['check/plant-slot.mjs'],
    read: readLines('slots'),
  },
  rules: { tier: 'rules', step: 0, pool: 'cpu', limit: 300, run: ['scripts/static.mjs', 'loo'], read: readStatic },
};
/** Seconds that a tier should take. More than that is no failure: it is said, with the load. */
const SHOULD = { 0: 2, 1: 15 };
/** Seconds after which a part without a slot of its own has no result. */
const LIMIT = { 0: 30, 1: 240 };

const KNOWN = /^(PATH|HOME|TMPDIR|LANG|PLAYWRIGHT_BROWSERS_PATH|CK_SLOT)$/;
/** What a part gets to know of this shell. NODE_OPTIONS, BUN_OPTIONS, CK_LOCK_OFFLINE or NODE_ENV would give another answer than on the next computer. */
const envOf = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => KNOWN.test(name))),
  NO_COLOR: '1',
});
const load = () =>
  `loadavg ${loadavg()
    .map((value) => value.toFixed(2))
    .join(' ')} on ${availableParallelism()} cores`;

// ---- running parts ----
/** To a child with all of its process group, or to the child alone when it has no group of its own. */
const send = (child, signal) => {
  try {
    process.kill(-child.pid, signal);
  } catch {
    child.kill(signal);
  }
};
/** A part is a process group of its own, so that nothing of it is left when its time is over. */
const direct = (run, limit) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, run, {
      cwd: WEB,
      env: envOf(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: !process.env.CK_SLOT,
    });
    let [text, isLate] = ['', false];
    const late = () => {
      isLate = true;
      send(child, 'SIGKILL');
    };
    const timer = limit === null ? null : setTimeout(late, limit * 1000);
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (some) => (text += some));
    const end = (result) => {
      clearTimeout(timer);
      resolve(isLate ? { code: TOO_BUSY, text: `${text}\nno answer in ${limit} s; ${load()}` } : { text, ...result });
    };
    child.once('error', (error) => end({ code: null, why: `it did not start: ${error.message}` }));
    child.once('close', (code, signal) => end({ code, ...(signal ? { why: `it was killed by ${signal}` } : {}) }));
  });

/** Runs parts step by step. What comes after a failed step is not run: its answer would be about something else. */
async function collect(parts, start) {
  const out = { problems: [], raw: {}, said: {}, notRun: [], missing: [], took: {} };
  for (const names of Object.values(Object.groupBy(Object.keys(parts), (name) => parts[name].step))) {
    if (out.problems.length + out.missing.length > 0) {
      out.notRun.push(...names);
      continue;
    }
    await Promise.all(
      names.map(async (name) => {
        const began = performance.now();
        const result = await start(parts[name]);
        out.took[name] = (performance.now() - began) / 1000;
        if (result.code === TOO_BUSY) {
          const lines = result.text.trim().split('\n');
          out.missing.push({ part: name, text: lines.findLast((line) => /\bload/.test(line)) ?? lines.at(-1) });
          return;
        }
        const found = judge(name, result, parts[name].read, REPO);
        out.problems.push(...found);
        (found.length > 0 ? out.raw : out.said)[name] = result.text;
      }),
    );
  }
  return out;
}

const nothing = () => ({ problems: [], raw: {}, said: {}, notRun: [], missing: [], took: {} });
/** The parts without a pool share one slot: they run in a second gate.mjs inside of it, which answers in JSON. */
async function inOneSlot(names, wait) {
  const run = ['scripts/gate.mjs', '1', '--json', '--only', names.join(',')];
  const { code, text } = await inSlot('cpu', run[0], run.slice(1), { cwd: WEB, env: envOf(), wait });
  const answer = text.split('\n').find((line) => line.startsWith('{"problems":'));
  if (answer) return JSON.parse(answer);
  if (code === TOO_BUSY) return { ...nothing(), missing: [{ part: names.join(','), text: text.trim().split('\n').at(-1) }] };
  return { ...nothing(), raw: { gate: text }, problems: judge('gate', { code, text }, () => [], REPO) };
}
async function collected(parts, { isCi = false, wait = 600 } = {}) {
  const names = Object.keys(parts);
  const isZero = names.every((name) => parts[name].tier === 0);
  if (isCi || process.env.CK_SLOT || isZero)
    return collect(parts, ({ run, limit = LIMIT[isZero ? 0 : 1] }) => direct(run, isCi ? null : limit));
  const shared = names.filter((name) => !parts[name].pool);
  if (shared.length > 0) return inOneSlot(shared, wait);
  return collect(parts, ({ run: [file, ...args], pool, limit = 300 }) => inSlot(pool, file, args, { cwd: WEB, env: envOf(), wait, limit }));
}
/** What git says about this checkout, or nothing. Inside of a git hook the GIT_ variables point at another repository. */
const git = (...args) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return spawnSync('git', ['-C', REPO, ...args], { env, encoding: 'utf8', maxBuffer: 2 ** 28 }).stdout ?? '';
};
/** Every line that this branch has added or removed, to tell which cause is its own. An answer that git cannot give is no reason to fail. */
function changedLines() {
  const base = git('merge-base', 'origin/main', 'HEAD').trim();
  const out = new Map();
  if (!base) return out;
  let [lines, at] = [null, 0];
  const add = (text) => lines?.set(at, `${lines.get(at) ?? ''}${text}`);
  const plain = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-U0'];
  for (const line of git('diff', ...plain, base, '--', 'web').split('\n')) {
    const [, file] = /^\+\+\+ b\/(.*)$/.exec(line) ?? [];
    const [, first] = /^@@ -\S+ \+(\d+)/.exec(line) ?? [];
    if (line.startsWith('+++ ')) lines = file ? new Map() : null;
    if (file) out.set(file, lines);
    else if (first) at = Math.max(1, Number(first));
    else if (line.startsWith('+') && !line.startsWith('+++')) {
      add(line.slice(1));
      at += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) add(`${line.slice(1)}  =>  `);
  }
  for (const file of git('ls-files', '--others', '--exclude-standard', '-z', '--', 'web').split('\0').filter(Boolean)) {
    const text = existsSync(path.join(REPO, file)) ? readFileSync(path.join(REPO, file), 'utf8') : '';
    out.set(file, new Map(text.split('\n').map((line, i) => [i + 1, line])));
  }
  return out;
}

const KEEP = 20;
/** The date comes first in the name, so the order of the names is the order of time, also over midnight. The new log is never one of the old ones. */
export function writeLog(folder, tier, text, now = new Date()) {
  const name = `${now
    .toISOString()
    .replaceAll(/[-:]/g, '')
    .replace(/\.\d+Z$/, '')}-${tier}-${process.pid}.log`;
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, name), text);
  const old = readdirSync(folder).filter((file) => /^\d{8}T\d{6}-.*\.log$/.test(file) && file !== name);
  for (const file of old.toSorted().slice(0, Math.max(0, old.length - (KEEP - 1)))) rmSync(path.join(folder, file), { force: true });
  return name;
}

// ---- a gate ----
const partsOf = (tier, all, options) =>
  Object.fromEntries(
    Object.entries(all).filter(([, { tier: own, isNeeded }]) => (own === tier || own <= Number(tier)) && (isNeeded?.(options) ?? true)),
  );
/** Returns { code, text, log }. */
export async function gate(tier, { only = null, parts = PARTS, logs = LOGS, isVerbose = false, ...options } = {}) {
  const began = performance.now();
  const all = partsOf(tier, parts, options);
  const strange = (only ?? []).filter((name) => !Object.hasOwn(all, name));
  if (strange.length > 0) {
    const text = `FAIL: no part of gate ${tier} is called ${strange.map((name) => `'${name}'`).join(', ')}. Its parts: ${Object.keys(all).join(', ')}`;
    return { code: 2, text, log: '' };
  }
  const chosen = only === null ? all : Object.fromEntries(Object.entries(all).filter(([name]) => only.includes(name)));
  const { took, said, ...found } = await collected(chosen, options);
  const seconds = (performance.now() - began) / 1000;
  const isSlow = !options.isCi && only === null && seconds > (SHOULD[tier] ?? Infinity);
  const each = Object.entries(took).map(([name, time]) => `${name} ${time.toFixed(1)}`);
  const again = (names) => `node web/scripts/gate.mjs ${tier}${names === null ? '' : ` --only ${names.join(',')}`}`;
  const about = {
    tier,
    only,
    ...found,
    changed: found.problems.length > 0 ? changedLines() : new Map(),
    again,
    took: `${seconds.toFixed(1)} s (${each.join(', ')})${isSlow ? `. It should take ${SHOULD[tier]} s; ${load()}` : ''}`,
  };
  const full = report({ ...about, log: '' }).full;
  let log = '';
  if (full) {
    try {
      log = `web/.cache/gate/${writeLog(logs, tier, full)}`;
    } catch (error) {
      log = `could not be written (${error.code}). The whole text: ${again(only)} --verbose`;
    }
  }
  const { code, text } = report({ ...about, log });
  const passed = isVerbose && code === 0 ? Object.keys(chosen).map((name) => `## output of ${name}\n${said[name].trim()}\n`) : [];
  return { code, text: [...(isVerbose && full ? [full, ''] : []), ...passed, text].join('\n'), log };
}
const BUILT = ['0', '1', 'corpus', 'rules'];
/** Nobody may take a gate that does not exist yet for one that has passed. */
const LATER = ['2', 'mutants', 'merge'];
const HELP = `Use: node web/scripts/gate.mjs <${BUILT.join('|')}> [--only <part>,<part>] [--verbose] [--wait <seconds>] [--ci]`;
const FLAGS = {
  only: { type: 'string' },
  verbose: { type: 'boolean', default: false },
  wait: { type: 'string', default: '600' },
  ci: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false }, // for inOneSlot()
};
async function main(words) {
  let read;
  try {
    read = parseArgs({ args: words, options: FLAGS, allowPositionals: true });
  } catch (error) {
    return { code: 2, text: `FAIL: ${error.message.split('\n')[0]}. ${HELP}` };
  }
  const { values, positionals } = read;
  const [tier] = positionals;
  if (LATER.includes(tier)) return { code: 2, text: `FAIL: gate ${tier} is not built yet, so nothing was checked. ${HELP}` };
  if (!BUILT.includes(tier) || positionals.length > 1)
    return { code: 2, text: `FAIL: ${positionals.length === 0 ? 'which gate' : `not a gate: '${positionals.join(' ')}'`}. ${HELP}` };
  if (!/^\d+$/.test(values.wait)) return { code: 2, text: `FAIL: --wait takes whole seconds, not '${values.wait}'. ${HELP}` };
  const only = values.only?.split(',') ?? null;
  if (values.json && only) {
    const parts = Object.fromEntries(Object.entries(PARTS).filter(([name]) => only.includes(name)));
    return { code: 0, text: JSON.stringify(await collected(parts)) };
  }
  return gate(tier, { only, isVerbose: values.verbose, isCi: values.ci, wait: Number(values.wait) });
}

// ---- the end of a gate ----
/**
 * All temporary files of the gate and its parts are in one folder, and it goes when the gate ends. Only static.mjs prepares its samples somewhere else, in
 * web/.cache/. On a signal every part ends too. Nobody can do anything about SIGKILL: the part goes on until it has finished then, and the next gate
 * removes the folder.
 */
function cleanUp() {
  const temp = realpathSync(tmpdir());
  const all = () => sweep(temp, /^ck-gate-(\d+)-/);
  all();
  process.once('exit', all);
  // A gate inside of another one uses the folder of that one.
  if (!path.basename(temp).startsWith('ck-gate-')) process.env.TMPDIR = mkdtempSync(path.join(temp, `ck-gate-${process.pid}-`));

  const running = new Set();
  subscribe('child_process', ({ process: child }) => {
    running.add(child);
    child.once('close', () => running.delete(child));
  });
  let isStopping = false;
  const stop = async (code) => {
    if (isStopping) return;
    isStopping = true;
    const ended = [...running].map((child) => {
      child.removeAllListeners('close'); // Nobody hears of it, so there is no next step, no log and no verdict.
      send(child, 'SIGTERM');
      return child.exitCode ?? child.signalCode ?? new Promise((resolve) => child.once('exit', resolve));
    });
    await Promise.race([Promise.all(ended), delay(10_000)]); // what does not end by itself is killed then
    for (const child of running) send(child, 'SIGKILL');
    process.exit(code);
  };
  for (const [signal, number] of Object.entries({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 })) process.on(signal, () => stop(128 + number));
}

if (import.meta.main) {
  process.stdout.on('error', () => {}); // `gate.mjs 0 | head -5` closes the pipe early
  cleanUp();
  const { code, text } = await main(process.argv.slice(2));
  console.log(text);
  process.exitCode = code;
}
