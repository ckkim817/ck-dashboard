// Which parts of Tier 2 run again when one file has changed, what a part can see in its room, and what is remembered about it.
//   slot-lock --pool cpu -- node web/check/skip-cases.mjs [--only <word>] [--show]
import { existsSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { commit, edit, git, makeLab, run, runCases, WEB, write } from './lab.mjs';

const lab = makeLab();
/** [name, (at) => what is wrong or null]. `at` is a clone of the repository that nobody else uses meanwhile. */
const CASES = [];
const define = (name, ask) => CASES.push([name, ask]);
/** The skip.mjs of that clone. Every clone has its own path, so every one is loaded for itself. */
const skipOf = (at) => import(pathToFileURL(path.join(at, 'web/scripts/skip.mjs')).href);
const told = ({ code, text }) => `exit ${code}: ${text}`;
let count = 0;
/** Runs skip.mjs with a memory of its own, or with that of an earlier run. */
const memory = () => path.join(lab.root, `store-${(count += 1)}`);
const skip = (at, store, only, ...words) =>
  run(at, 'node', ['web/scripts/skip.mjs', '.', '--verbose', '--only', only, ...words], { more: { GATE_STORE: store } });
const isRemembered = async (at, store, only, ...words) =>
  (await skip(at, store, only, ...words)).text.includes(`${only}: same input passed at `);

// ---- which parts run again ----
const ALL = ['walk', 'types', 'models', 'transport', 'checks', 'seeds', 'worlds', 'mutants', 'unrun', 'harness'];
const CLIENT = ALL.filter((name) => name !== 'harness');
const NO_TYPES = CLIENT.filter((name) => name !== 'types');
const WITH_SERVER = ['transport', 'checks', 'seeds', 'mutants', 'unrun', 'harness'];
/** [file, the parts that see it]. One that is not named here may be left out, so this list is exact in both directions. */
const FILES = {
  'web/bunfig.toml': ALL,
  'web/package.json': ALL,
  'web/bun.lock': ALL,
  'web/tsconfig.base.json': ALL,
  'web/tsconfig.core.json': ALL,
  'web/tsconfig.new.json': ALL,
  'web/scripts/lockfile.mjs': ALL,
  'web/scripts/skip.mjs': ALL,
  'harness/bin/slot-lock.mjs': ALL,
  'harness/lib/slot-lock.mjs': ALL,
  'web/src/core/ids.ts': CLIENT,
  'web/src/core/new.ts': CLIENT,
  'web/src/state/page.ts': CLIENT,
  'web/src/transport/http.ts': CLIENT,
  'web/check/worlds.ts': CLIENT,
  'web/check/new.test.ts': CLIENT,
  'web/rules/settings.json': ALL,
  'web/expect.txt': NO_TYPES,
  'web/src/ui/App.tsx': ['types'],
  'web/src/app.css': ['types'],
  'web/e2e/open.mjs': ['types'],
  'harness/lib/dag.mjs': WITH_SERVER,
  'harness/lib/new.mjs': WITH_SERVER,
  'harness/dashboard/server.mjs': WITH_SERVER,
  'harness/dashboard/public/js/core/new.mjs': WITH_SERVER,
  'harness/dashboard/public/js/app.mjs': ['harness'],
  'harness/test/new.test.mjs': ['harness'],
  'README.md': ['harness'],
};
/** What git leaves out cannot get into a commit. One of these files even names the checkout, which no input may. */
const IGNORED = {
  'web/dist/app.css': () => 'body {}',
  'web/.cache/demo.json': () => '{}',
  'harness/debug.log': () => 'demo',
  'harness/test/fixtures/live/board.json': () => '{}',
  'harness/.state/last.json': (at) => JSON.stringify({ repo: at }),
};
define('keys: one file has changed', async (at) => {
  const { PARTS, keyOf, toolsOf } = await skipOf(at);
  write(at, '.gitignore', 'node_modules/\n.cache\ndist\n*.log\nharness/test/fixtures/live\nharness/.state\n');
  const keys = (used = toolsOf()) => Object.fromEntries(ALL.map((name) => [name, keyOf(at, name, undefined, used)]));
  const before = keys();
  const since = (after) => ALL.filter((name) => after[name] !== before[name]);
  const wrong = isDeepStrictEqual(Object.keys(PARTS).toSorted(), ALL.toSorted()) ? [] : [`the parts are ${Object.keys(PARTS).join(', ')}`];
  const files = [...Object.entries(FILES), ...Object.entries(IGNORED).map(([file, textOf]) => [file, [], textOf(at)])];
  for (const [file, wanted, text] of files) {
    const real = path.join(at, file);
    const old = existsSync(real) ? readFileSync(real) : null;
    write(at, file, text ?? `${old ?? ''}\n`);
    const again = since(keys());
    if (
      !isDeepStrictEqual(
        again,
        ALL.filter((name) => wanted.includes(name)),
      )
    )
      wrong.push(`${file}: these run again: ${again.join(', ')}`);
    if (old === null) rmSync(real);
    else writeFileSync(real, old);
  }
  if (since(keys()).length > 0) wrong.push('this case has not put everything back');
  // The same version of Bun, and another build of it.
  const other = since(keys({ ...toolsOf(), bun: '1.5.0+deadbeef0' }));
  if (!isDeepStrictEqual(other, ALL)) wrong.push(`another build of bun: ${other.join(', ')}`);
  return wrong.length === 0 ? null : wrong.join('\n');
});
define('keys: a file that is gone or has another name', async (at) => {
  const { keyOf } = await skipOf(at);
  const before = keyOf(at, 'models');
  git(at, 'mv', 'web/src/core/ids.ts', 'web/src/core/a b.ts');
  const renamed = keyOf(at, 'models');
  git(at, 'reset', '-q', '--hard');
  rmSync(path.join(at, 'web/expect.txt'));
  const gone = keyOf(at, 'models');
  return new Set([before, renamed, gone]).size === 3 ? null : 'the key is the same';
});
// It would always be left out.
define('keys: no part has next to no input', async (at) => {
  const { PARTS, inputOf } = await skipOf(at);
  const few = Object.entries(PARTS).filter(([, part]) => inputOf(at, part).length < 30);
  return few.length === 0 ? null : few.map(([name]) => name).join(', ');
});
define('keys: a link in the input could lead out of it', async (at) => {
  symlinkSync('../../README.md', path.join(at, 'web/check/demo.md'));
  const said = await skip(at, memory(), 'models');
  return said.code === 1 && /^models: FAILED web\/check\/demo\.md is a link\./m.test(said.text) ? null : told(said);
});
define('the script is started through a link', async (at) => {
  const link = path.join(lab.root, 'link.mjs');
  symlinkSync(path.join(at, 'web/scripts/skip.mjs'), link);
  const said = await run(at, 'node', [link, at, '--only', 'models', '--dry'], { more: { GATE_STORE: memory() } });
  return said.code === 0 && /^models: would run\nok, /.test(said.text) ? null : told(said);
});
define('a part that nobody knows is not one that has passed', async (at) => {
  const said = await skip(at, memory(), 'models,modles');
  return said.code === 2 && /^FAIL: no part is called modles\. /.test(said.text) ? null : told(said);
});
define('no line of the client has changed', async (at) => {
  write(at, 'web/src/ui/new.ts', 'export const one = 1;\n');
  const said = await skip(at, memory(), 'unrun,mutants', '--base', 'HEAD');
  const lines = said.text.split('\n');
  const wanted = ['mutants', 'unrun'].map((name) => `${name}: no line of core, state or transport has changed`);
  return said.code === 0 && isDeepStrictEqual(lines.slice(0, -1).toSorted(), wanted) ? null : told(said);
});

// ---- the room of a part. check/corpus.mjs is the whole of `models`, so it can be another script here ----
const COPY = "import { spawnSync } from 'node:child_process';\nimport { readFileSync } from 'node:fs';\n";
const program = (
  ...words
) => `const { status, stdout, stderr } = spawnSync(${JSON.stringify(words[0])}, ${JSON.stringify(words.slice(1))}, { encoding: 'utf8' });
console.log(stdout + stderr);
if (status === 0) console.log('ok');
process.exitCode = status === 0 ? 0 : 1;
`;
/** [what reads it, a script that reads a declared file, one that reads a file or a folder that `models` does not declare, how it is named] */
const READERS = [
  [
    'node',
    "readFileSync('src/core/ids.ts'); console.log('ok');\n",
    "readFileSync('src/ui/App.tsx'); console.log('ok');\n",
    /src\/ui\/App\.tsx/,
  ],
  ['cat', program('cat', 'src/core/ids.ts'), program('cat', 'src/ui/App.tsx'), /src\/ui\/App\.tsx/],
  ['bun', program('bun', 'build', 'src/core/ids.ts'), program('bun', 'build', 'src/ui/time.ts'), /src\/ui\b/],
  [
    'tsc',
    program('node_modules/.bin/tsc', '-b', 'tsconfig.core.json'),
    program('node_modules/.bin/tsc', '--noEmit', '--ignoreConfig', 'src/ui/time.ts'),
    /src\/ui\/time\.ts/,
  ],
];
for (const [name, good, bad, wanted] of READERS)
  define(`the room: ${name} reads a file that the part does not declare`, async (at) => {
    const store = memory();
    write(at, 'web/check/corpus.mjs', COPY + good);
    const status = git(at, 'status', '--porcelain');
    const fine = await skip(at, store, 'models');
    if (fine.code !== 0 || git(at, 'status', '--porcelain') !== status) return told(fine);
    write(at, 'web/check/corpus.mjs', COPY + bad);
    const said = await skip(at, store, 'models');
    const [first] = said.text.split('\n');
    return said.code === 1 && first.startsWith('models: FAILED in ') && wanted.test(first) ? null : told(said);
  });
define('the room: no setting of the shell, no home folder and no repository', async (at) => {
  const names = "Object.keys(process.env).filter((name) => !name.startsWith('__')).sort().join()"; // macOS adds a name of its own
  const files = "readdirSync(process.env.HOME).length + readdirSync(process.env.TMPDIR).length + (existsSync('../.git') ? 1 : 0)";
  write(at, 'web/check/corpus.mjs', `import { existsSync, readdirSync } from 'node:fs';\nconsole.log('ok', ${names}, ${files});\n`);
  const said = await run(at, 'node', ['web/scripts/skip.mjs', '.', '--only', 'models'], {
    more: { GATE_STORE: memory(), NODE_OPTIONS: '--no-warnings', BUN_OPTIONS: '--silent', CK_LOCK_OFFLINE: '1', NODE_ENV: 'production' },
  });
  return said.code === 0 && / ms\. ok HOME,PATH,TMPDIR 0$/m.test(said.text) ? null : told(said);
});

// ---- what is remembered ----
define('memory: what has passed is left out, and --full leaves out nothing', async (at) => {
  const store = memory();
  write(at, 'web/check/corpus.mjs', "console.log('ok demo');\n");
  const first = await skip(at, store, 'models');
  if (first.code !== 0 || !/^models: passed in \d+ ms\. ok demo$/m.test(first.text)) return told(first);
  const [again, full] = [await skip(at, store, 'models'), await skip(at, store, 'models', '--full')];
  const isRight = again.code === 0 && /^models: same input passed at [\dT:.-]+Z \(\d+ ms then, \d+ ms to look\)\nok, /.test(again.text);
  return isRight && full.code === 0 && /^models: passed in /.test(full.text) ? null : `${told(again)}\n${told(full)}`;
});
for (const [name, script, code, wanted] of [
  ['a failure', "console.log('WRONG demo: seen');\nprocess.exitCode = 1;\n", 1, /^models: FAILED in \d+ ms: WRONG demo: seen$/m],
  [
    'exit 75',
    "console.log('NO RESULT only 1 of 9 (no result, load 9.1 on 10 cores)');\nprocess.exitCode = 75;\n",
    75,
    /^models: NO RESULT in \d+ ms: NO RESULT only 1 of 9 \(no result, load 9\.1 on 10 cores\)$/m,
  ],
])
  define(`memory: ${name} is not remembered`, async (at) => {
    const store = memory();
    write(at, 'web/check/corpus.mjs', script);
    const all = [await skip(at, store, 'models'), await skip(at, store, 'models')];
    const wrong = all.filter((said) => said.code !== code || !wanted.test(said.text));
    return wrong.length === 0 && readdirSync(store).length === 0 ? null : all.map(told).join('\n');
  });
define('memory: the input has changed while the part ran', async (at) => {
  const [store, mark] = [memory(), path.join(lab.root, `mark-${(count += 1)}`)];
  write(
    at,
    'web/check/corpus.mjs',
    `import { writeFileSync } from 'node:fs';\nwriteFileSync('${mark}', '');\nsetTimeout(() => console.log('ok'), 1500);\n`,
  );
  const running = skip(at, store, 'models');
  for (let i = 0; i < 1600 && !existsSync(mark); i += 1) await delay(25);
  edit(at, 'web/src/core/ids.ts', (text) => `${text}\n`);
  const said = await running;
  const isSaid = /^models: the input changed while it ran, so the result is not remembered$/m.test(said.text);
  return said.code === 1 && isSaid && readdirSync(store).length === 0 ? null : told(said);
});

// ---- new seeds for every commit ----
/** A check/simulate.mjs with these broken seeds, which speaks like the real one. `broken` looks at the last three digits of a seed. */
const simulation = (broken, more) => `const [from, count] = process.argv.slice(2).map(Number);
const seeds = Array.from({ length: count }, (_, i) => from + i);
const broken = seeds.filter((seed) => (${broken})(seed % 1000));
console.log('asked:', process.argv.slice(2).join(' '));
for (const seed of broken) console.log(\`seed \${seed}: demo rule \${seed} at 900 ms\`);
${more}
process.exitCode ||= broken.length > 0 ? 1 : 0;
console.log(\`\${process.exitCode ? 'FAIL' : 'ok'} seeds \${from} to \${from + count - 1}: \${broken.length} broken\`);
`;
/** Two commits, with these broken seeds in the base and now. Null: the base has no such test. Returns the first of them. */
const history = (at, old, now, more = '') => {
  const file = 'web/check/simulate.mjs';
  if (old === null) rmSync(path.join(at, file));
  else write(at, file, simulation(old, ''));
  commit(at, 'base');
  const base = git(at, 'rev-parse', 'HEAD').trim();
  write(at, file, simulation(now, more));
  commit(at, 'head');
  return base;
};
const firstOf = (at) => 121 + Number.parseInt(git(at, 'rev-parse', 'HEAD').slice(0, 7), 16);
/** One or two of any 120 seeds in a row. */
const FEW = '(n) => n % 100 === 50';
const inTurn = (ask) => async (at) => {
  try {
    return await ask(at);
  } finally {
    git(at, 'reset', '-q', '--hard', 'origin/main');
  }
};
define(
  'seeds: every commit has others, and none of them belongs to Tier 1',
  inTurn(async (at) => {
    const seen = [];
    for (let i = 0; i < 2; i += 1) {
      const base = history(at, '() => false', `() => ${i} > 1`);
      const said = await skip(at, memory(), 'seeds', '--base', base);
      const [, first] = /^ {2}asked: (\d+) 120 --ms 5000$/m.exec(said.text) ?? [];
      if (said.code !== 0 || Number(first) !== firstOf(at) || firstOf(at) < 121) return told(said);
      seen.push(first);
    }
    return seen[0] !== seen[1] ? null : `twice ${seen[0]}`;
  }),
);
define(
  'seeds: broken here and not in the base',
  inTurn(async (at) => {
    const base = history(at, '() => false', FEW);
    const said = await skip(at, memory(), 'seeds', '--base', base);
    const wanted =
      /^seeds: FAILED in \d+ ms: seed (\d+): demo rule \1 at 900 ms(, and 1 more)?\. Run it again: node web\/check\/simulate\.mjs \1 1$/m;
    return said.code === 1 && wanted.test(said.text) ? null : told(said);
  }),
);
define(
  'seeds: broken in the base too, so it stops nobody and is asked again',
  inTurn(async (at) => {
    const [base, store] = [history(at, FEW, `${FEW} && true`), memory()];
    const wanted = /^seeds: seed (\d+) fails in the base too: demo rule \1 at 900 ms$/m;
    for (const said of [await skip(at, store, 'seeds', '--base', base), await skip(at, store, 'seeds', '--base', base)])
      if (said.code !== 0 || !wanted.test(said.text) || !/^seeds: passed in /m.test(said.text)) return told(said);
    return readdirSync(store).length === 0 ? null : 'it is remembered';
  }),
);
define(
  'seeds: one is broken in the base too, and one only here',
  inTurn(async (at) => {
    const base = history(at, '(n) => n % 60 === 50', '(n) => n % 60 === 50 || n % 60 === 51');
    const said = await skip(at, memory(), 'seeds', '--base', base);
    const [, first] = /^seeds: FAILED in \d+ ms: seed (\d+): /m.exec(said.text) ?? [];
    return said.code === 1 && (Number(first) % 1000) % 60 === 51 ? null : told(said);
  }),
);
define(
  'seeds: an accident that never happened is always a failure',
  inTurn(async (at) => {
    const base = history(at, FEW, `${FEW} && true`, "console.log('never happened: demo');\nprocess.exitCode = 1;");
    const said = await skip(at, memory(), 'seeds', '--base', base);
    return said.code === 1 && /^seeds: FAILED in \d+ ms: never happened: demo$/m.test(said.text) ? null : told(said);
  }),
);
define(
  'seeds: the base has no such test yet',
  inTurn(async (at) => {
    const base = history(at, null, FEW);
    const said = await skip(at, memory(), 'seeds', '--base', base);
    return said.code === 1 && /^seeds: FAILED in \d+ ms: seed \d+: demo rule/m.test(said.text) ? null : told(said);
  }),
);
const simulate = (...words) => run(WEB, 'node', ['check/simulate.mjs', ...words]);
define('seeds: the real test counts as told, goes on for --ms, and has no result without time', async () => {
  const [three, more, open] = [
    await simulate('500', '3'),
    await simulate('500', '1', '--ms', '3000'), // ten times what one seed takes
    await simulate('500', '120', '--ms', '1'),
  ];
  const last = Number(/\nok seeds 500 to (\d+): 0 broken$/.exec(more.text)?.[1]);
  const isRight = three.code === 0 && three.text.endsWith('\nok seeds 500 to 502: 0 broken') && more.code === 0 && last > 500;
  const isOpen =
    open.code === 75 &&
    /^NO RESULT only \d+ of 120 seeds in \d+ ms of its own work \(no result, load [\d.]+ on \d+ cores\)$/m.test(open.text);
  return isRight && isOpen ? null : [three, more, open].map(told).join('\n');
});

// ---- all parts together share the lanes ----
define('lanes: never more processes than there are lanes, and the walks that measure time begin first', async (at) => {
  const file = path.join(lab.root, `times-${(count += 1)}`);
  const does = (name) => `import { appendFileSync } from 'node:fs';
const say = (what) => appendFileSync('${file}', \`${name} \${what} \${process.argv.slice(2).join(' ')}\\n\`);
say('begins');
await new Promise((resolve) => setTimeout(resolve, 200));
say('ends');
console.log('ok');
`;
  for (const name of ['walk', 'corpus', 'plant-tests', 'plant-transport', 'worlds-run']) write(at, `web/check/${name}.mjs`, does(name));
  const said = await skip(at, memory(), 'worlds,checks,transport,models,walk');
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  let [open, most] = [0, 0];
  for (const line of lines) most = Math.max(most, (open += line.includes(' begins ') ? 1 : -1));
  const { LARGE } = await import('./worlds.ts');
  const begins = 'worlds-run begins LARGE ';
  const worlds = lines.filter((line) => line.startsWith(begins)).map((line) => line.slice(begins.length)); // their names have blanks
  const isWhole = isDeepStrictEqual(worlds.toSorted(), Object.keys(LARGE).toSorted()) && worlds.length === 22;
  const walks = lines.slice(0, 2).every((line) => /^walk begins --ms 6000 --seed [12]$/.test(line));
  const LANES = Math.max(2, availableParallelism() - 4);
  return said.code === 0 && most > 1 && most <= LANES && isWhole && walks
    ? null
    : `${most} at a time, ${worlds.length} worlds\n${lines.slice(0, 4).join('\n')}\n${told(said)}`;
});

await runCases(CASES, { placeOf: (i) => lab.clone(`lane${i}`), after: lab.reset });
lab.remove();
