// What `gate.mjs merge` says about branches that would break main, and that it leaves the checkout alone. Every case has a clone and an `origin` of its own.
//   slot-lock --pool cpu -- node web/check/merge-cases.mjs [--only <word>] [--show]
// What the shell can say to it, and what is left of it after a signal, is in stop-cases.mjs.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, globSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { POOLS } from '../../harness/lib/slot-lock.mjs';
import { commit, edit, env, git, makeLab, run, runCases, WEB, write } from './lab.mjs';

const PAGE = 'harness/dashboard/public';
const OLD_CORE = 'harness/test/fixtures/v1-core';
/** The repository, without most of the slow tests: two files of harness/ and the big worlds are enough here. */
const prepare = (seed) => {
  for (const name of ['.agents', 'THIRD_PARTY_NOTICES.md']) cpSync(path.join(WEB, '..', name), path.join(seed, name), { recursive: true });
  for (const file of globSync('harness/test/*.test.mjs', { cwd: seed }))
    if (!/\/(roadmap-meta|skills)\.test\.mjs$/.test(file)) rmSync(path.join(seed, file));
  edit(seed, 'web/check/worlds-run.mjs', (text) =>
    text.replace(/^const core = await/m, "if (process.argv[2] === 'SMALL') {\n  console.log('ok: not here');\n  process.exit(0);\n}\n$&"),
  );
};
const today = makeLab(prepare);
const built = path.join(today.root, 'page');
const { code: isBroken, text: why } = await run(WEB, 'node', ['scripts/build.mjs', '--out', built]);
if (isBroken) throw new Error(why);
/** Main as it will be when it has the page of web/. The old modules that the client is compared with are among the fixtures then. */
const swapped = makeLab((seed) => {
  prepare(seed);
  cpSync(path.join(seed, PAGE, 'js/core'), path.join(seed, OLD_CORE), { recursive: true });
  edit(seed, 'web/check/differential.test.mjs', (text) => text.replaceAll(`${PAGE}/js/core/`, `${OLD_CORE}/`));
  edit(seed, 'web/scripts/skip.mjs', (text) => text.replace(`'${PAGE}/js/core'`, `'${OLD_CORE}'`));
  rmSync(path.join(seed, PAGE), { recursive: true });
  cpSync(built, path.join(seed, PAGE), { recursive: true });
});

/** What may not change in a checkout: its files, stash, worktrees and HEAD. */
const stateOf = (at) =>
  [
    ['status', '--porcelain'],
    ['stash', 'list'],
    ['worktree', 'list'],
    ['rev-parse', 'HEAD'],
  ]
    .map((words) => git(at, ...words))
    .join('\n');
/** All slots of the pool `cpu` in this folder are taken until the function that this returns is called. */
async function hold(folder) {
  const words = ['harness/bin/slot-lock.mjs', '--pool', 'cpu', '--', 'sh', '-c', 'echo in; exec sleep 100'];
  const children = Array.from({ length: POOLS.cpu }, () =>
    spawn('node', words, { cwd: path.join(WEB, '..'), env: { ...env, SLOT_LOCK_DIR: folder }, stdio: ['ignore', 'pipe', 'ignore'] }),
  );
  await Promise.all(children.map(({ stdout }) => new Promise((resolve) => stdout.once('data', resolve))));
  return () => Promise.all(children.map((child) => new Promise((resolve) => child.once('close', resolve).kill())));
}

const BROKEN = "import test from 'node:test';\ntest('demo', () => {\n  throw new Error('demo is broken');\n});\n";
const DIALOG = 'web/src/ui/create-dialog.tsx';
const WORD = '이슈 만들기'; // a text of the page, so it stands in app.js too
const say = (file, text) => (at) => edit(at, file, (old) => old.replaceAll(WORD, text));
const rename = (at) => {
  for (const file of ['web/src/ui/time.ts', 'web/src/ui/App.tsx']) edit(at, file, (text) => text.replaceAll('clockText', 'clockWords'));
};
const useClock = (at) => {
  edit(at, DIALOG, (text) =>
    text
      .replace("import { Field } from './field.tsx';\n", "$&import { clockText } from './time.ts';\n")
      .replace('label={WORDS[form.at].submit}', "label={clockText('2026-01-20T08:00:00.000Z', 'UTC')}"),
  );
};
let count = 0;
const CASES = [];
/**
 * `change` is what the branch does, `before` what another branch has brought to main meanwhile, and `after` comes when the branch is committed.
 * `wanted`: the exit code, and what the text has to say.
 */
const define = (
  name,
  change,
  [code, ...wanted],
  { lab = today, before = null, after = () => {}, more = () => ({}), args = [], isBusy = false } = {},
) =>
  CASES.push([
    name,
    async () => {
      const id = `case-${(count += 1)}`;
      const own = path.join(lab.root, `${id}.git`);
      cpSync(lab.origin, own, { recursive: true });
      const at = lab.clone(id, { from: own, hasPackages: false });
      if (before) {
        const other = lab.clone(`${id}-other`, { from: own, hasPackages: false });
        before(other);
        commit(other);
        git(other, 'push', '-q', 'origin', 'main');
      }
      git(at, 'switch', '-q', '-c', 'demo');
      change(at);
      commit(at);
      after(at);
      const shell = { TMPDIR: path.join(lab.root, `${id}-tmp`), SLOT_LOCK_DIR: path.join(lab.root, `${id}-slots`), ...more(at) };
      mkdirSync(shell.TMPDIR, { recursive: true });
      const free = isBusy ? await hold(shell.SLOT_LOCK_DIR) : () => {};
      const [state, head] = [stateOf(at), git(at, 'rev-parse', 'HEAD').trim()];
      const said = await run(at, 'node', ['web/scripts/gate.mjs', 'merge', ...args], { more: shell, limit: 400 });
      await free();
      const [, log] = /^log: (.*)$/m.exec(said.text) ?? [];
      const [, again] = /^again: (.*)$/m.exec(said.text) ?? [];
      const last = said.text.split('\n').at(-1);
      const wrong = [
        ...(said.code === code ? [] : [`exit ${said.code}, not ${code}`]),
        ...wanted.filter((pattern) => !pattern.test(said.text)).map((pattern) => `not said: ${pattern}`),
        ...(last.startsWith({ 0: 'ok merge: ', 1: 'FAIL merge: ', 75: 'NO RESULT merge: ' }[code]) ? [] : ['the last line is no verdict']),
        ...(code === 0 && said.text.includes('--match-head-commit') && !last.endsWith(` ${head}`) ? ['another head'] : []),
        ...(stateOf(at) === state ? [] : ['the checkout has changed']),
        ...(log && !existsSync(path.join(at, log)) ? [`there is no ${log}`] : []),
        ...(again && again !== ['node web/scripts/gate.mjs merge', ...args].join(' ') ? [`again: ${again}`] : []),
        ...(said.text.includes(shell.TMPDIR) || /ck-gate-\d/.test(said.text) ? ['a path of the temporary folder'] : []),
        ...readdirSync(shell.TMPDIR).map((file) => `left behind: ${file}`),
      ];
      return wrong.length === 0 ? null : `${wrong.join('; ')}\n${said.text}`;
    },
  ]);
const PASSED = /^ok merge: main \w{7} \+ \w{7}\. .*gh pr merge <number> --squash --match-head-commit [0-9a-f]{40}$/m;

// ---- branches that may be merged ----
define('a good branch', (at) => edit(at, 'web/src/app.css', (text) => `${text}\n/* demo */\n`), [0, PASSED], {
  args: ['HEAD', '--wait', '300'],
});
define('a good branch, and main has the page of web/', (at) => write(at, 'demo.md', 'demo\n'), [0, PASSED], { lab: swapped });
// Going back to the old page is no page that got lost.
define(
  'the old page of harness/ comes back',
  (at) => {
    rmSync(path.join(at, PAGE), { recursive: true });
    cpSync(path.join(WEB, '..', PAGE), path.join(at, PAGE), { recursive: true });
  },
  [0, PASSED],
  { lab: swapped },
);
define(
  'a test that asks git, and a temporary folder inside of the checkout',
  (at) =>
    write(
      at,
      'web/check/demo.test.mjs',
      `import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';

test('no repository is around', () => {
  assert.equal(spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).stdout, '');
});
`,
    ),
  [0, PASSED],
  { more: (at) => ({ TMPDIR: path.join(at, 'web/.cache/tmp') }) },
);
define('everything of the branch is in main already', () => {}, [0, /^ok merge: \w{7} is already in main \w{7}$/m], {
  after: (at) => git(at, 'reset', '-q', '--hard', 'origin/main'),
});

// ---- branches that would break main ----
define(
  'main has renamed what the branch uses',
  useClock,
  [1, /^1\. web\/src\/ui\/create-dialog\.tsx:\d+ .*clockText/m, /^FAIL merge: main \w{7} \+ \w{7} do not fit together\. /m],
  { before: rename },
);
define(
  'a file was never committed',
  (at) => edit(at, DIALOG, (text) => text.replace("'../core/ids.ts'", "'./extra.ts'")),
  [1, /web\/src\/ui\/create-dialog\.tsx:\d+ .*extra\.ts/, /^not committed, so not part of this: web\/src\/ui\/extra\.ts$/m],
  { after: (at) => write(at, 'web/src/ui/extra.ts', "export { cleanTitle } from '../core/ids.ts';\n") },
);
define(
  'both sides have written the page',
  say(`${PAGE}/app.js`, 'one'),
  [
    1,
    /^FAIL merge: main \w{7} \+ \w{7}: both changed harness\/dashboard\/public\/app\.js\. .*build\.mjs --out harness\/dashboard\/public /m,
  ],
  { lab: swapped, before: say(`${PAGE}/app.js`, 'two') },
);
define('app.js is gone from the committed page', (at) => rmSync(path.join(at, PAGE, 'app.js')), [1, /public\/app\.js.*is missing/], {
  lab: swapped,
});
define(
  'the whole committed page is gone',
  (at) => rmSync(path.join(at, PAGE), { recursive: true }),
  [1, /public\/.*is missing.*\[\d+ places /],
  {
    lab: swapped,
  },
);
define('the page was not written again', say(DIALOG, 'demo'), [1, /public\/app\.js.*is not what web\/ builds/], { lab: swapped });
define('a test of harness/ fails', (at) => write(at, 'harness/test/demo.test.mjs', BROKEN), [
  1,
  /harness\/test\/demo\.test\.mjs:3 .*demo is broken/,
]);
// `git archive` would leave the test out, and then everything would pass.
define(
  'a test of harness/ fails, and it is export-ignore',
  (at) => {
    write(at, 'harness/test/demo.test.mjs', BROKEN);
    write(at, 'harness/test/.gitattributes', 'demo.test.mjs export-ignore\n');
  },
  [1, /harness\/test\/demo\.test\.mjs:3 .*demo is broken/],
);
define(
  'a skill has lost its description',
  (at) => edit(at, 'harness/skills/stacked-pr/SKILL.md', (text) => text.replace(/^description: .*\n/m, '')),
  [1, /harness\/skills\/stacked-pr\/SKILL\.md:\d+ /],
);
define(
  'the lockfile gives a package a command',
  (at) => edit(at, 'web/bun.lock', (text) => text.replace(/^( *"valibot": \[.*?, "", \{ )/m, '$1"bin": { "knip-bun": "index.js" }, ')),
  [1, /valibot/, /^FAIL merge: could NOT be checked\. bun ci has failed in the merged files$/m],
);
// Every case looks for a path of the temporary folder. These make a tool print one: the folder itself, a file in a line that is cut, and a file before
// the gate has begun.
for (const [name, words, wanted] of [
  ['the folder of the merged files', "gone: ${path.resolve('..')}", /gone: <temp>\/merged$/m],
  ['a file in a long line', "${'x'.repeat(70)} ${path.resolve('demo.ts')} ${'y'.repeat(99)}", /x{70} (?!\/).* \.\. y+$/m],
])
  define(
    `a test names ${name}`,
    (at) =>
      write(
        at,
        'web/check/demo.test.mjs',
        `import path from 'node:path';
import { test } from 'node:test';

test('demo', () => {
  throw new Error(\`${words}\`);
});
`,
      ),
    [1, /^1\. web\/check\/demo\.test\.mjs:5 /m, wanted],
  );
define('package.json is broken, and bun ci names its whole path', (at) => write(at, 'web/package.json', '{ demo\n'), [
  1,
  /^ *at web\/package\.json:1:\d+$/m,
  /^FAIL merge: could NOT be checked\. bun ci has failed in the merged files$/m,
]);
define('origin does not answer', () => {}, [1, /^FAIL merge: could NOT be checked\. git fetch /m], {
  after: (at) => git(at, 'remote', 'set-url', 'origin', '/nowhere'),
});
define(
  'no slot is free',
  (at) => write(at, 'demo.md', 'demo\n'),
  [75, /: NO RESULT, .*no cpu slot within 1 s\b.*loadavg [\d. ]+ on \d+ cores/],
  {
    args: ['--wait', '1'],
    isBusy: true,
  },
);

try {
  await runCases(CASES);
} finally {
  for (const lab of [today, swapped]) lab.remove();
}
if (readFileSync(path.join(WEB, 'check/worlds-run.mjs'), 'utf8').includes('ok: not here'))
  throw new Error('a case has changed the real files');
