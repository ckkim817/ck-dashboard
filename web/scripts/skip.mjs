// node scripts/skip.mjs <repo> [--full] [--dry] [--verbose] [--only a,b] [--base <commit>]: the parts of Tier 2 whose result depends on files only.
// A part is left out when exactly the same input has passed on this machine before. Every part runs in its own room: a copy that holds its declared files,
// packages that are installed from the lockfile, an empty home folder and three environment variables. So what a part did not declare is not there, for Node and for
// every program that it starts. `node --permission` cannot promise that: tsc, bun and cat read whatever they like.
// What has passed is written down in ~/Library/Caches/ck-dashboard-gate/, or in $GATE_STORE. It holds no result of a failure.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  constants,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { BUSY } from './busy.mjs';
import { base as baseOf } from './base.mjs';
import { linesOf } from './unrun.mjs';

/** The client without its screen, and what tests it. One list for all parts that look at it: a file too many costs a run, a file too few hides a bug. */
const CLIENT = ['web/src/core', 'web/src/state', 'web/src/transport', 'web/check', 'web/rules', 'web/expect.txt'];
/** The real server and engine, for the parts that compare the client with them. */
const SERVER = [
  'harness/package.json',
  'harness/lib',
  'harness/test-support',
  'harness/test/fixtures',
  ...['cache', 'demo-snapshot', 'http', 'server'].map((name) => `harness/dashboard/${name}.mjs`),
  'harness/dashboard/public/js/core', // the old page, whose numbers and cycles the new one has to repeat
];
/** Input of every part: the gate itself with the lock that starts it, the packages with the scanner that bunfig.toml names, and the compiler options with all that they extend. */
const COMMON = [
  'web/package.json',
  'web/bun.lock',
  'web/bunfig.toml',
  'web/scripts',
  'harness/bin/slot-lock.mjs',
  'harness/lib/slot-lock.mjs',
  'web/rules/library.d.ts',
  /^web\/tsconfig[^/]*\.json$/,
];
/** In a command: here come the changed lines of core, state and transport, as `--lines state/page.ts:200-212`. A room has no .git, so git is asked outside, and the answer is a part of the key. */
const LINES = 'the changed lines';
/** In a command: one command for every world of the set that is named before it. The names are read from web/check/worlds.ts, so no list here can miss one or name one that is gone. */
const WORLD = 'each world';
/** The tests of Tier 1. gate.mjs takes them from here, so there is one list. */
export const TESTS = [
  'scripts/tests.mjs',
  'check/**/*.test.{ts,mjs}',
  ...['contract', 'properties', 'schemas', 'simulate'].map((name) => `check/${name}.mjs`),
];
const TIER1 = [TESTS, ['check/corpus.mjs']];
/** Only when those have left something: 60 seconds of work of a processor that hardly ever find anything more. */
const MORE = [['check/worlds-run.mjs', 'SMALL', WORLD]];
/** In a command: the first seed, from the hash of the commit. It is no part of the key: another commit with the same input needs no other seeds. */
const SEED = 'a seed of this commit';
export const PARTS = {
  /** A walk may work three times as long as `--ms` for its 200,000 steps. That is enough on the slow cores of a busy computer too. */
  walk: { reads: CLIENT, runs: [1, 2].map((seed) => ['check/walk.mjs', '--ms', '6000', '--seed', String(seed)]) },
  types: { reads: ['web/src', 'web/check', 'web/e2e', 'web/rules'], runs: [['check/type-bugs.mjs']] },
  models: { reads: CLIENT, runs: [['check/corpus.mjs']] },
  transport: { reads: [...CLIENT, ...SERVER], runs: [['check/plant-transport.mjs']] },
  checks: { reads: [...CLIENT, ...SERVER], runs: [['check/plant-tests.mjs']] },
  seeds: {
    reads: [...CLIENT, ...SERVER],
    runs: [['check/simulate.mjs', SEED, '120', '--ms', '5000']],
    again: ['check/simulate.mjs', SEED, '1'],
  },
  worlds: { reads: CLIENT, runs: [['check/worlds-run.mjs', 'LARGE', WORLD]] },
  /** Every mutant of the changed lines, however many. The time is only for a computer that is much too busy: then there is no result. */
  mutants: { reads: [...CLIENT, ...SERVER], runs: [['check/mutate.mjs', '--seconds', '900', LINES]] },
  /** Tier 1 once more, with the block counts of V8, and then the question which changed part none of it has run. */
  unrun: { reads: [...CLIENT, ...SERVER], runs: TIER1, more: MORE, then: ['scripts/unrun.mjs', '--cov', '../../cov', LINES] },
  // Everything except what no test of harness/ needs. An exception that is wrong is an error, because the file is missing in the room.
  harness: {
    but: ['web/src', 'web/check', 'web/e2e', 'web/expect.txt', 'web/index.html', 'web/favicon.svg', 'web/licenses'],
    cwd: 'harness',
    // `node --test`, with every failure as a line that the gate can read. Thirteen of these tests have a limit in milliseconds.
    runs: [['../web/scripts/tests.mjs', '--again']],
  },
};
const NEVER = new Set(['node_modules', '.git', '.cache', 'dist', '.DS_Store']);
/** What git leaves out: logs, the state of a running server, recorded private data. It cannot get into a commit, so it is no input of any part, and no room holds it.
 *  The files that merge.mjs has put together lie in no repository. They come out of commits, so there is nothing to leave out. */
const ignoredIn = (root) => {
  const args = ['-C', root, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory'];
  const { status, stdout } = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 2 ** 26 });
  const names = status === 0 ? stdout.split('\0').filter(Boolean) : []; // an empty name would be the whole repository
  return new Set(names.map((name) => name.replace(/\/$/, '')));
};

/** [[path, hash or link]] of everything that a part declares. */
export function inputOf(root, { reads = [], but = null }) {
  const out = new Map();
  const ignored = ignoredIn(root);
  const walk = (rel, all) => {
    if (but?.includes(rel) || ignored.has(rel)) return;
    const at = path.join(root, rel);
    const stat = lstatSync(at, { throwIfNoEntry: false });
    if (!stat) {
      out.set(rel, 'missing');
      return;
    }
    if (stat.isSymbolicLink()) {
      const to = readlinkSync(at);
      const real = path.relative(root, path.resolve(path.dirname(at), to));
      if (!all || path.isAbsolute(to) || real.startsWith('..'))
        throw new Error(`${rel} is a link. It could lead out of the declared input`);
      out.set(rel, `link ${to}`);
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(at).sort()) if (!NEVER.has(name)) walk(rel ? `${rel}/${name}` : name, all);
      return;
    }
    const bytes = readFileSync(at);
    if (bytes.includes(root)) throw new Error(`${rel} names this checkout by its full path, so a part could leave its room`);
    out.set(rel, createHash('sha256').update(bytes).digest('hex'));
  };
  if (but) walk('', true);
  const top = readdirSync(path.join(root, 'web'), { withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map(({ name }) => `web/${name}`);
  for (const rel of [...reads, ...COMMON.flatMap((it) => (typeof it === 'string' ? [it] : top.filter((name) => it.test(name))))])
    walk(rel, false);
  return [...out].sort(([a], [b]) => (a < b ? -1 : 1));
}
const said = (program, ...args) => {
  try {
    return execFileSync(program, args, { encoding: 'utf8' }).trim();
  } catch {
    return 'missing';
  }
};
/** The programs that a part may start. Add one here when a part needs it, such as `z3: ['--version']`. */
const PROGRAMS = { bun: ['--revision'], git: ['--version'] };
let tools = null;
export const toolsOf = () =>
  (tools ??= {
    node: process.version,
    ...Object.fromEntries(Object.entries(PROGRAMS).map(([name, args]) => [name, said(name, ...args)])),
    os: `${process.platform} ${process.arch} ${os.release()}`,
    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
/** The commands of a part, with the changed lines in their place, and with the worlds when `sets` holds them. The key needs no names of worlds: check/worlds.ts is in it. */
const commandsOf = ({ runs, more = [], then = null }, lines, sets = null) =>
  [...runs, ...more, ...(then ? [then] : [])]
    .flatMap((args) =>
      sets?.worlds && args.includes(WORLD) ? Object.keys(sets.worlds[args[1]]).map((name) => args.with(args.indexOf(WORLD), name)) : [args],
    )
    .map((args) =>
      args.flatMap((arg) => (arg === LINES ? lines.flatMap((one) => ['--lines', one]) : [arg === SEED && sets ? sets.seed : arg])),
    );
const asksForLines = ({ runs, then = [] }) => [...runs, then].some((args) => args.includes(LINES));
export function keyOf(root, name, input = inputOf(root, PARTS[name]), used = toolsOf(), lines = []) {
  const { cwd = 'web' } = PARTS[name];
  const hash = createHash('sha256');
  hash.update(JSON.stringify([name, cwd, commandsOf(PARTS[name], lines), used]));
  for (const [rel, sum] of input) hash.update(`${rel}\0${sum}\n`);
  return hash.digest('hex');
}

/** Copies the declared files into a folder, and nothing else. */
function lay(root, input, to) {
  for (const [rel, sum] of input) {
    if (sum === 'missing') continue;
    const file = path.join(to, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    if (sum.startsWith('link ')) symlinkSync(sum.slice(5), file);
    else copyFileSync(path.join(root, rel), file, constants.COPYFILE_FICLONE);
  }
}
/** One folder for the packages of this run. They come from the lockfile, not from the checkout, where an old install may still lie.
 *  bunfig.toml names web/scripts/lockfile.mjs as the scanner, by a relative path, and it reads bun.lock beside its folder. So here lies every file that all parts declare, where it lies in web/. */
async function install(root, home) {
  const at = path.join(home, 'packages');
  lay(root, inputOf(root, {}), at);
  const web = path.join(at, 'web');
  const { code, text } = await start('bun', ['ci', '--offline'], {
    cwd: web,
    // Nothing new can come in: the scanner reads the lockfile as always, and refuses what only the registry could answer (lockfile.mjs).
    env: { PATH: process.env.PATH, HOME: os.homedir(), TMPDIR: home, CK_LOCK_OFFLINE: '1' },
  });
  if (code)
    throw new Error(
      `bun ci --offline: ${text
        .trim()
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !/^bun (ci|install) v/.test(line))
        .join(' | ')
        .slice(0, 330)}`,
    );
  return path.join(web, 'node_modules');
}
/** So many processes at a time for all parts together: the browser and harness/ run beside them. */
const LANES = Math.max(2, os.availableParallelism() - 4);
let free = LANES;
const waiting = [];
async function lane(work) {
  if (free > 0) free -= 1;
  else await new Promise((go) => waiting.push(go));
  try {
    return await work();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else free += 1;
  }
}
async function inLanes(list, work) {
  const out = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: list.length }, async () => {
      while (next < list.length) {
        const i = next;
        next += 1;
        out[i] = await lane(() => work(list[i]));
      }
    }),
  );
  return out;
}
/** Seeds beyond those of Tier 1, and others for every commit. */
const seedOf = (root) => {
  const head = said('git', '-C', root, 'rev-parse', '--verify', 'HEAD');
  return String(121 + (Number.parseInt(head.slice(0, 7), 16) || 0));
};
const start = (program, args, options) =>
  new Promise((done, fail) => {
    const child = spawn(program, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (some) => (text += some));
    child.once('error', fail);
    child.once('close', (code) => done({ code, text }));
  });

/** The seeds that this output calls broken, run once more with the files and the packages of the base: what is broken there too, and what only this branch breaks. */
async function compared(name, text, home, baseRoot) {
  const part = PARTS[name];
  const broken = [...text.matchAll(/^seed (\d+): (.*)$/gm)].map(([, seed, rule]) => ({ seed, rule }));
  let [base, why] = [null, ''];
  try {
    base = broken.length > 0 ? (baseRoot?.() ?? null) : null;
  } catch (error) {
    why = ` (and nobody knows about the base: ${error.message.split('\n')[0]})`;
  }
  // A base that has no such test yet has nothing to say.
  if (base === null || !existsSync(path.join(base, 'web', part.again[0]))) return { known: [], own: broken, why };
  const old = path.join(home, `${name}-base`);
  const env = { PATH: process.env.PATH, HOME: path.join(old, 'home'), TMPDIR: path.join(old, 'tmp') };
  for (const folder of [env.HOME, env.TMPDIR]) mkdirSync(folder, { recursive: true });
  lay(base, inputOf(base, part), path.join(old, 'repo'));
  symlinkSync(await install(base, env.TMPDIR), path.join(old, 'repo/web/node_modules'));
  const all = await inLanes(broken, async ({ seed, rule }) => {
    const args = part.again.map((arg) => (arg === SEED ? seed : arg));
    const { code, text: answer } = await start(process.execPath, args, { cwd: path.join(old, 'repo/web'), env });
    return { seed, rule, before: code === 1 ? /^seed \d+: (.*)$/m.exec(answer)?.[1] : undefined };
  });
  return { known: all.filter(({ before }) => before), own: all.filter(({ before }) => !before), why };
}
/** Why a part has failed or has no result, in one line. The lines that name a missing file or a broken rule come first, then those that only say that something failed, then whatever came last. */
function reasonOf({ code, text }) {
  const lines = text
    .trim()
    .split('\n')
    .map((line) => line.trim());
  const some = (pattern) => lines.filter((line) => pattern.test(line));
  const tests = some(/^\{"test":/).map((line) => JSON.parse(line)); // tests.mjs
  const wrong = some(/^WRONG /);
  const named = [
    ...some(/\[ERR_|ENOENT|No such file|fatal:|VIOLATION|WRONG|error TS\d|^no test (runs|loads) this|^never happened/),
    ...some(/^(uncaught )?\w*error\b.*:|^✖/i),
    ...some(/error/i),
  ];
  const found =
    tests.length > 0
      ? tests.map(({ test, error }) => `${test}: ${error.message.split('\n')[0]}`)
      : code === BUSY
        ? some(/\(no result, load /)
        : wrong.length > 0
          ? wrong
          : named;
  const reasons = [...new Set(found)];
  const more = reasons.length > 2 ? [`and ${reasons.length - 2} more`] : [];
  return (reasons.length > 0 ? [...reasons.slice(0, 2), ...more] : lines.slice(-1)).join(' | ') || `exit ${code}`;
}

/** Runs one part in a room of its own. Returns { last, whole, known } when it has passed and { error, whole, busy } when it has not. */
export async function run(root, home, name, input, modules, lines = [], { seed = '1', baseRoot = null } = {}) {
  const part = PARTS[name];
  const room = path.join(home, name);
  for (const extra of ['home', 'tmp']) mkdirSync(path.join(room, extra), { recursive: true });
  lay(root, input, path.join(room, 'repo'));
  if (part.reads) symlinkSync(modules, path.join(room, 'repo/web/node_modules')); // harness/ has no packages, so its room has none
  const env = { PATH: process.env.PATH, HOME: path.join(room, 'home'), TMPDIR: path.join(room, 'tmp') };
  const sets = {
    seed,
    worlds: [...part.runs, ...(part.more ?? [])].flat().includes(WORLD)
      ? await import(pathToFileURL(path.join(room, 'repo/web/check/worlds.ts')).href)
      : null,
  };
  const commands = commandsOf(part, lines, sets);
  const last = part.then ? commands.pop() : null;
  const go = (args, more = {}) =>
    start(process.execPath, args, { cwd: path.join(room, 'repo', part.cwd ?? 'web'), env: { ...env, ...more } });
  const covered = (list) => inLanes(list, (args) => go(args, last ? { NODE_V8_COVERAGE: path.join(room, 'cov') } : {}));
  const isFine = (list) => list.every(({ code }) => code === 0);
  let outs = await covered(part.more ? commands.slice(0, part.runs.length) : commands);
  if (last && isFine(outs)) {
    let end = await go(last);
    if (end.code === 1 && part.more) {
      outs = await covered(commands.slice(part.runs.length));
      if (isFine(outs)) end = await go(last);
    }
    if (isFine(outs)) outs = [end];
  }
  // A failure counts more than a missing result.
  const bad = outs.find(({ code }) => code !== 0 && code !== BUSY) ?? outs.find(({ code }) => code === BUSY);
  if (bad) {
    // With the paths of the checkout: the room is gone when somebody reads this.
    const whole = bad.text.trimEnd().replaceAll(path.join(room, 'repo'), root);
    let reason = reasonOf(bad);
    if (part.again && bad.code === 1) {
      const { known, own, why } = await compared(name, bad.text, home, baseRoot);
      if (known.length > 0 && own.length === 0 && !/^never happened/m.test(bad.text))
        return { last: 'Nothing here is new', whole, known: known.map((one) => `seed ${one.seed} fails in the base too: ${one.rule}`) };
      const [first] = own;
      if (first)
        reason = `seed ${first.seed}: ${first.rule}${own.length > 1 ? `, and ${own.length - 1} more` : ''}${why}. Run it again: node web/${part.again.map((arg) => (arg === SEED ? first.seed : arg)).join(' ')}`;
    }
    const short = reason.replaceAll(`${path.join(room, 'repo')}/`, '').replaceAll(room, '<room>');
    return { busy: bad.code === BUSY, whole, error: short.slice(0, 330) };
  }
  return {
    whole: outs.map(({ text }) => text.trimEnd()).join('\n'),
    last: `${outs.length > 1 ? `${outs.length} runs, the first: ` : ''}${outs[0].text.trim().split('\n').at(-1).slice(0, 110)}`,
  };
}

/** true: every part has passed. null: none has failed, but one had too little time and has no result (busy.mjs). Neither a failure nor a missing result is remembered. */
export async function gate(
  root,
  {
    full = false,
    dry = false,
    verbose = false,
    only = null,
    base = null,
    baseRoot = null, // asked only when a seed is broken
    lines = null,
    store = path.join(os.homedir(), 'Library/Caches/ck-dashboard-gate'),
    log = console.log,
  } = {},
) {
  root = realpathSync(root);
  mkdirSync(store, { recursive: true });
  const home = mkdtempSync(path.join(realpathSync(os.tmpdir()), 'ck-room-'));
  let failed = false;
  let open = false;
  let modules = null;
  let told = lines;
  const changed = () => (told ??= linesOf(path.join(root, 'web'), base)); // asked once, and only when a part needs it
  const known = (key) => {
    try {
      return JSON.parse(readFileSync(path.join(store, `${key}.json`), 'utf8'));
    } catch {
      return null;
    }
  };
  try {
    await Promise.all(
      Object.keys(PARTS)
        .filter((name) => !only || only.includes(name))
        .map(async (name) => {
          const began = performance.now();
          const ms = () => Math.round(performance.now() - began);
          try {
            const mine = asksForLines(PARTS[name]) ? changed() : null;
            if (mine?.length === 0) {
              log(`${name}: no line of core, state or transport has changed`);
              return;
            }
            const input = inputOf(root, PARTS[name]);
            const key = keyOf(root, name, input, toolsOf(), mine ?? []);
            const before = full ? null : known(key);
            if (before) {
              log(`${name}: same input passed at ${before.at} (${before.ms} ms then, ${ms()} ms to look)`);
              return;
            }
            if (dry) {
              log(`${name}: would run`);
              return;
            }
            if (PARTS[name].reads) modules ??= install(root, home);
            const {
              error,
              busy,
              last,
              whole,
              known: old,
            } = await run(root, home, name, input, await modules, mine ?? [], { seed: seedOf(root), baseRoot });
            if (error) {
              if (busy) open = true;
              else failed = true;
              log(`${name}: ${busy ? 'NO RESULT' : 'FAILED'} in ${ms()} ms: ${error}`);
              if (verbose) log(whole.replaceAll(/^(?=.)/gm, '  '));
              return;
            }
            log(`${name}: passed in ${ms()} ms. ${last}`);
            if (verbose) log(whole.replaceAll(/^(?=.)/gm, '  '));
            if (old) {
              for (const line of old) log(`${name}: ${line}`);
              return;
            }
            if (keyOf(root, name, undefined, toolsOf(), mine ?? []) !== key) {
              failed = true;
              log(`${name}: the input changed while it ran, so the result is not remembered`);
              return;
            }
            const file = path.join(store, `${key}.json`);
            writeFileSync(`${file}.${process.pid}`, JSON.stringify({ name, at: new Date().toISOString(), ms: ms() }));
            renameSync(`${file}.${process.pid}`, file);
          } catch (error) {
            failed = true;
            log(`${name}: FAILED ${error.message}`);
          }
        }),
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
  return failed ? false : open ? null : true;
}
if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      full: { type: 'boolean' },
      dry: { type: 'boolean' },
      verbose: { type: 'boolean' },
      only: { type: 'string' },
      base: { type: 'string' },
    },
  });
  const only = values.only?.split(',') ?? null;
  // A part that nobody knows would count as passed.
  const strange = (only ?? []).filter((name) => !Object.hasOwn(PARTS, name));
  if (strange.length > 0) {
    console.log(`FAIL: no part is called ${strange.join(', ')}. The parts: ${Object.keys(PARTS).join(', ')}`);
    process.exit(2);
  }
  const { base = null } = values;
  const began = performance.now();
  const ok = await gate(positionals[0], {
    ...values,
    only,
    base,
    baseRoot: base && (() => baseOf(base)),
    ...(process.env.GATE_STORE ? { store: process.env.GATE_STORE } : {}),
  });
  console.log(`${ok ? 'ok' : ok === null ? 'NO RESULT' : 'FAIL'}, ${Math.round(performance.now() - began)} ms`);
  process.exitCode = ok ? 0 : ok === null ? BUSY : 1;
}
