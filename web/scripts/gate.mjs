// node web/scripts/gate.mjs <0|1|2|merge|corpus|rules|mutants> [--only <part>,<part>] [--verbose] [--wait <seconds>]
//   0 after every edit, 1 before a commit, 2 before the review, merge [<commit>] right before the merge: it checks what main will be (merge.mjs).
//   corpus and rules test the tests: every planted bug, and every rule removed once. mutants changes every line of the client and lists what nobody notices.
//   2 leaves out what has passed with the same input (skip.mjs), and --full leaves out nothing. It compares with --base <commit>, or with where the branch began.
//   All but 0 wait for a slot of this machine, for --wait seconds at most. --ci (0, 1, corpus, rules) takes no slot, has no limits, and opens no browser.
// The last line is the verdict. Exit 0: passed. 1: something is wrong. 2: a wrong command. 75: no result, the computer was too busy.
import { spawn, spawnSync } from 'node:child_process';
import { subscribe } from 'node:diagnostics_channel';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, loadavg, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { judge, readLines, readMutants, readSkills, readSkipped, readStatic, readTests, report } from './report.mjs';
import { TESTS } from './skip.mjs';
import { inSlot, TOO_BUSY } from './slot.mjs';
import { sweep } from './sweep.mjs';

const WEB = realpathSync(path.join(import.meta.dirname, '..'));
const REPO = path.dirname(WEB);
const LOGS = path.join(WEB, '.cache/gate');
const PAGE = path.join(REPO, 'harness/dashboard/public');
const isPageThere = ({ isSwapped = false } = {}) => {
  const has = (file) => existsSync(path.join(PAGE, file));
  return (
    ['app.js', 'faults.js', 'third-party-notices.txt'].some(has) ||
    (has('index.html') && readFileSync(path.join(PAGE, 'index.html'), 'utf8').includes('src="/app.js"')) ||
    (isSwapped && !has('js/app.mjs'))
  );
};
const SKILLS = '../harness/bin/skills-ctl.mjs';
const SETTINGS = [
  'web/bunfig.toml',
  'web/knip.json',
  'web/package.json',
  'web/rules',
  'web/scripts/static.mjs',
  ':(glob)web/tsconfig*.json',
];
/** In `run`: here comes the commit that this branch is compared with. */
const BASE = 'the base';
const skip = (...args) => ['scripts/skip.mjs', '..', '--verbose', '--base', BASE, '--only', ...args];
/** The lines with this pattern, `most` at the most and then how many more there are. */
const told = (pattern, most) => (text) => {
  const lines = text.split('\n').filter((line) => pattern.test(line));
  return lines.length <= most ? lines : [...lines.slice(0, most), `... and ${lines.length - most} more`];
};
/** What is only news for people, whatever the result is: a picture that has changed, or a base that has none. */
const PICTURES = /^(changed|same) /;
/** Why a part was left out, a seed that fails in the base too, and a test that has passed only at the second try. */
const SKIPPED = told(/^\w+: (same input passed at |no line of |seed \d)|^ +ok .*, \d+ only at the second try: /, 20);
/** A test of the gate itself. It runs when the branch changes that test, or one of the files that it is about. */
const cases = (name, files, { folder = 'check', ...more } = {}) => {
  const file = `${folder}/${name}-cases.mjs`;
  const watched = [file, 'check/lab.mjs', ...files].map((one) => `web/${one}`);
  const isNeeded = ({ base }) => hasChanged(watched, base);
  return { tier: 2, step: 4, pool: 'cpu', isNeeded, run: [file], read: readLines(`${name}-cases`), ...more };
};

/**
 * tier: a number is a part of that tier and of all higher ones, a word is a gate of its own.
 * step: the parts of one step run at the same time, and a step begins when the one before has passed.
 * pool: the part takes a slot of its own. Those of tier 1 share one of `cpu`, and tier 0 takes none.
 * limit: seconds after which a part has no result. Without it LIMIT says how many, or 300 for a part with a slot of its own.
 * isNeeded: false leaves the part out. isMerge: the part belongs to the gate of the merged files too (merge.mjs).
 * tells: the lines of its output that somebody has to see also when it has passed.
 */
export const PARTS = {
  // First and alone: the other parts start programs out of node_modules, and this one says whether they are the right ones.
  lockfile: { tier: 0, step: 0, limit: 30, run: ['scripts/lockfile.mjs', '--offline'], read: readLines('lockfile') },
  static: { tier: 0, step: 1, limit: 30, run: ['scripts/static.mjs'], read: readStatic },
  tests: {
    tier: 1,
    step: 1,
    run: TESTS,
    read: readTests('tests'),
  },
  'worlds-1': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '1/4'], read: readLines('worlds-1') },
  'worlds-2': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '2/4'], read: readLines('worlds-2') },
  'worlds-3': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '3/4'], read: readLines('worlds-3') },
  'worlds-4': { tier: 1, step: 1, run: ['check/worlds-run.mjs', 'SMALL', '4/4'], read: readLines('worlds-4') },
  registry: { tier: 2, step: 2, isMerge: true, run: ['scripts/lockfile.mjs'], read: readLines('registry') },
  compiler: { tier: 2, step: 2, run: ['check/type-bugs.mjs', '--submitted'], read: readLines('compiler') },
  build: { tier: 2, step: 2, isMerge: true, run: ['scripts/build.mjs'], read: readLines('build') },
  committed: {
    tier: 2,
    step: 2,
    isMerge: true,
    isNeeded: isPageThere,
    run: ['scripts/build.mjs', '--check', '../harness/dashboard/public'],
    read: readLines('committed'),
  },
  skills: { tier: 2, step: 2, isMerge: true, run: [SKILLS, 'check'], read: readSkills('harness/skills') },
  agents: { tier: 2, step: 2, isMerge: true, run: [SKILLS, 'check', '--dir', '../.agents/skills'], read: readSkills('.agents/skills') },
  samples: { tier: 2, step: 2, run: ['scripts/static.mjs', 'base', '--base', BASE], read: readStatic },
  page: {
    tier: 2,
    step: 3,
    pool: 'browser',
    run: ['e2e/run.mjs', '--base', BASE],
    read: readLines('page', PICTURES),
    tells: told(PICTURES, 20),
  },
  client: {
    tier: 2,
    step: 3,
    pool: 'cpu',
    limit: 600,
    run: skip('walk,types,models,transport,checks,worlds,seeds,unrun'),
    read: readSkipped,
    tells: SKIPPED,
  },
  harness: { tier: 2, step: 3, pool: 'cpu', isMerge: true, run: skip('harness'), read: readSkipped, tells: SKIPPED },
  // What takes longest begins first.
  changed: { tier: 2, step: 4, pool: 'cpu', limit: 960, run: skip('mutants'), read: readSkipped, tells: SKIPPED },
  'gate-cases': cases('gate', ['scripts/gate.mjs', 'scripts/report.mjs', 'e2e/run.mjs']),
  'merge-cases': cases('merge', ['scripts/merge.mjs', 'scripts/gate.mjs'], { limit: 600 }),
  settings: {
    tier: 2,
    step: 4,
    pool: 'cpu',
    isNeeded: ({ base }) => hasChanged(SETTINGS, base),
    run: ['scripts/static.mjs', 'loo'],
    read: readStatic,
  },
  'build-cases': cases('build', ['scripts/build.mjs']),
  'skip-cases': cases('skip', ['scripts/skip.mjs', 'scripts/unrun.mjs']),
  'base-cases': cases('base', ['scripts/base.mjs', 'scripts/static.mjs', 'e2e/looks.mjs']),
  'lockfile-cases': cases('lockfile', ['scripts/lockfile.mjs']),
  'stop-cases': cases(
    'stop',
    ['gate', 'merge', 'slot', 'part', 'lockfile'].map((name) => `scripts/${name}.mjs`),
  ),
  'explorer-cases': cases('explorer', ['check/explore.ts']),
  'slot-cases': cases('slot', ['scripts/slot.mjs', 'scripts/part.mjs', 'scripts/shell.mjs'], { pool: 'browser' }),
  'probe-cases': cases('probe', ['e2e/probes.mjs', 'e2e/probe-pages.mjs', 'scripts/shell.mjs', 'bun.lock'], {
    folder: 'e2e',
    pool: 'browser',
  }),
  speed: { tier: 2, step: 5, pool: 'browser', run: ['e2e/speed.mjs'], read: readLines('speed') },
  mutants: {
    tier: 'mutants',
    step: 0,
    pool: 'heavy',
    limit: 1800,
    run: ['check/mutate.mjs'],
    read: readMutants,
    tells: told(/./, Infinity),
  },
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
const SHOULD = { 0: 2, 1: 15, 2: 150 };
/** Seconds after which a part without a slot of its own has no result. */
const LIMIT = { 0: 30, 1: 240 };

const KNOWN = /^(PATH|HOME|TMPDIR|LANG|PLAYWRIGHT_BROWSERS_PATH|GIT_CEILING_DIRECTORIES|CK_SLOT)$/;
/** What a part gets to know of this shell. NODE_OPTIONS, BUN_OPTIONS, CK_LOCK_OFFLINE or NODE_ENV would give another answer than on the next computer. */
const envOf = ({ isGate = false } = {}) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => KNOWN.test(name) || (isGate && name.startsWith('SLOT_LOCK_')))),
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
  const out = nothing();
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
          out.missing.push({ part: name, text: whyOpen(result.text) });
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

/** Why a part has no result: the line of skip.mjs that says it, or else the last one that names the load. A planted bug may have `load` in its name. */
const whyOpen = (text) => {
  const lines = text.trim().split('\n');
  return lines.find((line) => /^\w+: NO RESULT/.test(line)) ?? lines.findLast((line) => /\bload/.test(line)) ?? lines.at(-1);
};
const nothing = () => ({ problems: [], raw: {}, said: {}, notRun: [], missing: [], took: {} });
/** The parts without a pool share one slot: they run in a second gate.mjs inside of it, which answers in JSON. */
async function inOneSlot(names, wait, base) {
  const run = ['scripts/gate.mjs', '1', '--json', '--only', names.join(','), ...(base ? ['--base', base] : [])];
  const { code, text } = await inSlot('cpu', run[0], run.slice(1), { cwd: WEB, env: envOf(), wait });
  const answer = text.split('\n').find((line) => line.startsWith('{"problems":'));
  if (answer) return JSON.parse(answer);
  if (code === TOO_BUSY) return { ...nothing(), missing: [{ part: names.join(','), text: whyOpen(text) }] };
  return { ...nothing(), raw: { gate: text }, problems: judge('gate', { code, text }, () => [], REPO) };
}
async function collected(parts, { isCi = false, wait = 600, base = null, isFull = false } = {}) {
  const names = Object.keys(parts);
  const isZero = names.every((name) => parts[name].tier === 0);
  const wordsOf = (run) => [
    ...run.map((word) => (word === BASE ? base : word)).filter((word) => base !== null || (word !== null && word !== '--base')),
    ...(isFull && run[0] === 'scripts/skip.mjs' ? ['--full'] : []),
  ];
  if (isCi || process.env.CK_SLOT || isZero)
    return collect(parts, ({ run, limit = LIMIT[isZero ? 0 : 1] }) => direct(wordsOf(run), isCi ? null : limit));
  const shared = names.filter((name) => !parts[name].pool);
  const first = shared.length > 0 ? await inOneSlot(shared, wait, base) : nothing();
  const rest = Object.fromEntries(Object.entries(parts).filter(([, part]) => part.pool));
  if (first.problems.length + first.missing.length > 0) return { ...first, notRun: [...first.notRun, ...Object.keys(rest)] };
  const then = await collect(rest, ({ run, pool, limit = 300 }) => {
    const [file, ...args] = wordsOf(run);
    return inSlot(pool, file, args, { cwd: WEB, env: envOf(), wait, limit });
  });
  return { ...then, said: { ...first.said, ...then.said }, took: { ...first.took, ...then.took } };
}
/** What git says about this checkout, or nothing. Inside of a git hook the GIT_ variables point at another repository. */
const askGit = (...args) => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^GIT_(?!CEILING_)/.test(name)));
  return spawnSync('git', ['-C', REPO, ...args], { env, encoding: 'utf8', maxBuffer: 2 ** 28 });
};
const git = (...args) => askGit(...args).stdout ?? '';
/** Does this branch or the work tree change one of these paths? When git cannot say it, the answer is yes. */
function hasChanged(paths, base) {
  const questions = [
    ['diff', '--name-only', base, '--', ...paths],
    ['ls-files', '--others', '--exclude-standard', '--', ...paths],
  ];
  return (
    !base ||
    questions.some((words) => {
      const { status, stdout } = askGit(...words);
      return status !== 0 || stdout !== '';
    })
  );
}
/** Every line that this branch has added or removed, to tell which cause is its own. An answer that git cannot give is no reason to fail. */
function changedLines(base = git('merge-base', 'origin/main', 'HEAD').trim()) {
  const out = new Map();
  if (!base) return out;
  let [lines, at] = [null, 0];
  const add = (text) => lines?.set(at, `${lines.get(at) ?? ''}${text}`);
  const plain = ['--no-ext-diff', '--no-textconv', '--no-renames', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-U0'];
  for (const line of git('diff', ...plain, base, '--', 'web').split('\n')) {
    const [, file] = /^\+\+\+ b\/(.*?)\t?$/.exec(line) ?? []; // git puts a tab behind a name with a blank in it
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
const partsOf = (tier, all, options) => {
  const isIn = ({ tier: own, isMerge = false }) => (tier === 'merged' ? isMerge || own <= 1 : own === tier || own <= Number(tier));
  return Object.fromEntries(Object.entries(all).filter(([, part]) => isIn(part) && (part.isNeeded?.(options) ?? true)));
};
/** Returns { code, text, log }. `flags` are the options of this command, for the line that says how to repeat it. */
export async function gate(tier, { only = null, parts = PARTS, logs = LOGS, isVerbose = false, flags = '', ...options } = {}) {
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
  const again = (names) => `node web/scripts/gate.mjs ${tier}${names === null ? '' : ` --only ${names.join(',')}`}${flags}`;
  const about = {
    tier,
    only,
    ...found,
    changed: found.problems.length > 0 ? changedLines(options.base ?? undefined) : new Map(),
    again,
    took: `${seconds.toFixed(1)} s (${each.join(', ')})${isSlow ? `. It should take ${SHOULD[tier]} s; ${load()}` : ''}`,
  };
  const full = report({ ...about, log: '' }).full;
  let log = '';
  if (full) {
    try {
      log = `web/.cache/gate/${writeLog(logs, tier, full)}`;
    } catch (error) {
      log = `could not be written (${error.code}). The whole text: ${again(only)}${isVerbose ? '' : ' --verbose'}`;
    }
  }
  const { code, text } = report({ ...about, log });
  const passed = isVerbose && code === 0 ? Object.keys(chosen).map((name) => `## output of ${name}\n${said[name].trim()}\n`) : [];
  if (!isVerbose && code === 0) for (const [name, { tells }] of Object.entries(chosen)) passed.push(...(tells?.(said[name]) ?? []));
  return { code, text: [...(isVerbose && full ? [full, ''] : []), ...passed, text].join('\n'), log };
}
const [LIGHT, TIERS] = [
  ['0', '1', 'corpus', 'rules'],
  ['0', '1', '2', 'corpus', 'rules', 'mutants'],
];
const HELP = `Use: node web/scripts/gate.mjs <${TIERS.join('|')}> [--only <part>,<part>] [--verbose] [--wait <seconds>], 2 also with [--full] [--base <commit>], ${LIGHT.join(', ')} also with [--ci], or: merge [<commit>] [--wait <seconds>]`;
/** Every option and the gates that take it. `merged`, --swapped and --json are only for our own scripts: merge.mjs and inOneSlot(). */
const FLAGS = {
  only: { type: 'string', for: [...TIERS, 'merged'] },
  verbose: { type: 'boolean', for: [...TIERS, 'merged'] },
  wait: { type: 'string', for: [...TIERS, 'merged', 'merge'] },
  ci: { type: 'boolean', for: LIGHT },
  full: { type: 'boolean', for: ['2'] },
  base: { type: 'string', for: ['2'] },
  swapped: { type: 'boolean', for: ['merged'] },
  json: { type: 'boolean', for: ['1'] },
};
/** The whole id of the commit to compare with, or an empty text. */
const commitOf = (name) => {
  const from = name ?? git('merge-base', 'origin/main', 'HEAD').trim();
  return from && git('rev-parse', '--verify', '--quiet', '--end-of-options', `${from}^{commit}`).trim();
};
async function main(words) {
  const no = (why) => ({ code: 2, text: `FAIL: ${why}. ${HELP}` });
  let read;
  try {
    read = parseArgs({ args: words, options: FLAGS, allowPositionals: true });
  } catch (error) {
    return no(error.message.split('\n')[0]);
  }
  const { values, positionals } = read;
  const [tier, commit] = positionals;
  if (tier === undefined) return no('which gate');
  if (![...TIERS, 'merge', 'merged'].includes(tier) || positionals.length > (tier === 'merge' ? 2 : 1))
    return no(`not a gate: '${positionals.join(' ')}'`);
  const strange = Object.keys(values).find((name) => !FLAGS[name].for.includes(tier) && !(name === 'base' && values.json));
  if (strange) return no(`gate ${tier} takes no --${strange}`);
  if (!/^\d+$/.test(values.wait ?? '0')) return no(`--wait takes whole seconds, not '${values.wait}'`);
  const wait = Number(values.wait ?? 600);
  const given = Object.entries(values).filter(([name]) => name !== 'only');
  const flags = given.map(([name, value]) => ` --${name}${value === true ? '' : ` ${value}`}`).join('');
  if (tier === 'merge') return (await import('./merge.mjs')).merge(commit, { wait, flags, env: envOf({ isGate: true }) });
  const base = tier === '2' || values.base !== undefined ? commitOf(values.base) : null;
  if (base === '')
    return no(
      values.base === undefined
        ? 'origin/main is not there, or has no commit in common with HEAD. Fetch it, or say what to compare with: --base <commit>'
        : `no commit is called '${values.base}'`,
    );
  const only = values.only?.split(',') ?? null;
  if (values.json && only) {
    const parts = Object.fromEntries(Object.entries(PARTS).filter(([name]) => only.includes(name)));
    return { code: 0, text: JSON.stringify(await collected(parts, { base })) };
  }
  return gate(tier, {
    only,
    flags,
    isVerbose: values.verbose,
    isCi: values.ci,
    isFull: values.full,
    isSwapped: values.swapped,
    base,
    wait,
  });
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
