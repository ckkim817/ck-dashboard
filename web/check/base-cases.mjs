// What scripts/base.mjs builds out of a commit, what it refuses, and what it leaves behind, and the samples of that commit with the settings of now.
//   slot-lock --pool cpu -- node web/check/base-cases.mjs [--only <word>] [--show]
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { commit, edit, git, makeLab, run, runCases, WEB, write } from './lab.mjs';
import { serve, shelf } from './registry.mjs';

const lab = makeLab();
/** [name, (at) => what is wrong or null]. `at` is a clone of the whole repository that nobody else uses meanwhile. */
const CASES = [];
const define = (name, ask) => CASES.push([name, ask]);

// ---- small repositories, whose web/ builds without a package ----
const source = (file) => readFileSync(path.join(WEB, file), 'utf8');
/** Writes down what it can see of its files and of the shell. */
const BUILD = `import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
const [, , , out] = process.argv;
const names = Object.keys(process.env).filter((name) => /^(GIT|BUN|NODE|CK)_/.test(name));
mkdirSync(out, { recursive: true });
writeFileSync(\`\${out}/index.html\`, JSON.stringify([readdirSync('../harness/lib').sort(), names]));
`;
const PAGE = '[["dag.mjs","version.mjs"],[]]';
const FILES = {
  '.gitignore': '.cache\nnode_modules\n',
  'README.md': 'demo\n',
  'harness/lib/dag.mjs': 'export const dag = 1;\n',
  'harness/lib/version.mjs': "export const version = '$Format:%H$';\n",
  'harness/한글 이름.txt': 'demo\n',
};
const WITH_WEB = {
  'web/package.json': '{ "name": "web", "private": true }\n',
  'web/demo.txt': '$Format:%H$ $Id$\n',
  'web/scripts/build.mjs': BUILD,
  'web/scripts/base.mjs': source('scripts/base.mjs'),
  'web/scripts/busy.mjs': source('scripts/busy.mjs'),
};
let count = 0;
/** A repository with one commit, which is origin/main too. */
const repo = async (files = {}, { hasWeb = true } = {}) => {
  const at = path.join(lab.root, `small-${(count += 1)}`);
  mkdirSync(at);
  git(at, 'init', '-q', '-b', 'main');
  for (const [file, text] of Object.entries({ ...FILES, ...(hasWeb ? WITH_WEB : {}), ...files })) write(at, file, text);
  symlinkSync('lib/dag.mjs', path.join(at, 'harness/link.mjs'));
  if (hasWeb) await run(path.join(at, 'web'), 'bun', ['install', '--lockfile-only']);
  commit(at, 'base');
  git(at, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return at;
};
const base = (at, args = [], more = {}) => run(at, 'node', ['web/scripts/base.mjs', ...args], { more });
const storeOf = (at) => path.join(at, 'web/.cache/base');
const kept = (at) => readdirSync(storeOf(at)).toSorted();
const pageOf = (folder) => readFileSync(path.join(folder, 'page/index.html'), 'utf8');
const isBuilt = ({ code, text }) => code === 0 && pageOf(text) === PAGE;
const told = ({ code, text }) => `exit ${code}: ${text}`;

define('a commit with a link and a Korean name', async () => {
  const at = await repo();
  const before = [git(at, 'status', '--porcelain'), git(at, 'stash', 'list'), git(at, 'worktree', 'list')];
  const said = await base(at);
  if (!isBuilt(said)) return told(said);
  const wrong = [
    ...['harness/link.mjs', 'harness/한글 이름.txt', 'web/scripts/build.mjs'].filter((file) => !existsSync(path.join(said.text, file))),
    ...(existsSync(path.join(said.text, 'web/node_modules')) ? ['node_modules is still there'] : []),
    ...(kept(at).length === 1 ? [] : [`in the store: ${kept(at).join(', ')}`]),
    ...(isDeepStrictEqual(before, [git(at, 'status', '--porcelain'), git(at, 'stash', 'list'), git(at, 'worktree', 'list')])
      ? []
      : ['the checkout']),
  ];
  return wrong.length === 0 ? null : wrong.join(', ');
});
// `git archive` leaves these files out or rewrites them, and says nothing.
for (const [name, files, wanted] of [
  [
    'export-ignore in harness/',
    { '.gitattributes': 'harness/lib/dag.mjs export-ignore\n' },
    /harness\/lib\/dag\.mjs is missing\..*export-ignore: set/,
  ],
  [
    'export-subst in harness/',
    { '.gitattributes': 'harness/lib/version.mjs export-subst\n' },
    /harness\/lib\/version\.mjs has other bytes\..*export-subst: set/,
  ],
  ['export-ignore in web/', { '.gitattributes': 'web/demo.txt export-ignore\n' }, /web\/demo\.txt is missing\..*export-ignore: set/],
  ['export-subst in web/', { '.gitattributes': 'web/demo.txt export-subst\n' }, /web\/demo\.txt has other bytes\..*export-subst: set/],
  ['a pattern for all files', { '.gitattributes': '*.mjs export-ignore\n' }, /is missing \(and \d+ more\)/],
  ['a .gitattributes inside of harness/lib', { 'harness/lib/.gitattributes': '*.mjs export-ignore\n' }, /is missing \(and 1 more\)/],
  ['a whole folder', { '.gitattributes': 'harness/lib export-ignore\n' }, /dag\.mjs is missing.*export-ignore: set/],
  ['eol=crlf', { '.gitattributes': 'harness/** text eol=crlf\n' }, /has other bytes.*eol: crlf/],
  ['ident', { '.gitattributes': 'web/demo.txt ident\n' }, /web\/demo\.txt has other bytes.*ident: set/],
])
  define(`attributes: ${name}`, async () => {
    const said = await base(await repo(files));
    return said.code === 1 && /^FAIL: git archive did not give the files of [0-9a-f]{12}: /.test(said.text) && wanted.test(said.text)
      ? null
      : told(said);
  });
define('attributes: .git/info/attributes', async () => {
  const at = await repo();
  write(at, '.git/info/attributes', 'harness/lib/dag.mjs export-ignore\n');
  const said = await base(at);
  return said.code === 1 && /dag\.mjs is missing/.test(said.text) ? null : told(said);
});
// Only the commit counts. The branch and the work tree may have other attributes.
define('attributes: the branch has removed what the base has', async () => {
  const at = await repo({ '.gitattributes': 'harness/lib/dag.mjs export-ignore\n' });
  rmSync(path.join(at, '.gitattributes'));
  commit(at);
  const said = await base(at);
  return said.code === 1 && /dag\.mjs is missing/.test(said.text) ? null : told(said);
});
define('attributes: only the work tree has some', async () => {
  const at = await repo();
  write(at, '.gitattributes', 'harness/lib/dag.mjs export-ignore\n');
  const said = await base(at);
  return isBuilt(said) ? null : told(said);
});
define('no commit has this name', async () => {
  const said = await base(await repo(), ['nothing']);
  return said.code === 1 && said.text === 'FAIL: no commit is called nothing' ? null : told(said);
});
define('the base has no web/', async () => {
  const at = await repo({}, { hasWeb: false });
  for (const file of ['base', 'busy']) write(at, `web/scripts/${file}.mjs`, source(`scripts/${file}.mjs`));
  const said = await base(at);
  return said.code === 0 && /^this commit has no web\//.test(said.text) ? null : told(said);
});
define('what the shell says about git, bun and node plays no part', async () => {
  const at = await repo();
  const other = path.join(lab.root, 'other.toml');
  writeFileSync(other, '[install]\nregistry = "http://127.0.0.1:9/"\nfrozenLockfile = false\n');
  const more = { GIT_DIR: '/nowhere', GIT_WORK_TREE: '/nowhere', GIT_INDEX_FILE: '/nowhere/index', BUN_OPTIONS: `--config=${other}` };
  const said = await base(at, [], {
    ...more,
    BUN_CONFIG_REGISTRY: 'http://127.0.0.1:9/',
    NODE_ENV: 'production',
    CK_LOCK_CACHE: '/nowhere',
  });
  return isBuilt(said) ? null : told(said);
});
for (const [name, spoil] of [
  ['a changed file', (page) => writeFileSync(path.join(page, 'index.html'), 'spoiled')],
  ['a file too few', (page) => rmSync(path.join(page, 'index.html'))],
  ['a file too many', (page) => writeFileSync(path.join(page, 'more.html'), 'demo')],
])
  define(`the kept page has ${name}, so it is built again`, async () => {
    const at = await repo();
    const { text } = await base(at);
    spoil(path.join(text, 'page'));
    const said = await base(at);
    return isBuilt(said) && readdirSync(path.join(said.text, 'page')).length === 1 ? null : told(said);
  });
define('a kept page is not built again', async () => {
  const at = await repo();
  const { text } = await base(at);
  const mark = path.join(text, 'mark'); // outside of page/, so it changes no hash
  writeFileSync(mark, '');
  const said = await base(at);
  return isBuilt(said) && existsSync(mark) ? null : told(said);
});
define('what a killed run has left goes, and what a living one uses stays', async () => {
  const at = await repo();
  // Pid 99999999 cannot exist, and this test is alive.
  const [gone, stays] = [99_999_999, process.pid].map((pid) => path.join(storeOf(at), `.tmp-${pid}-demo`));
  for (const folder of [gone, stays]) mkdirSync(folder, { recursive: true });
  const said = await base(at);
  return isBuilt(said) && !existsSync(gone) && existsSync(stays) ? null : `${told(said)}\n${kept(at).join(', ')}`;
});
define('the three that were used last stay', async () => {
  const at = await repo();
  const names = [];
  const build = async (ref) => names.push(path.basename((await base(at, [ref])).text));
  await build('HEAD');
  for (let i = 0; i < 2; i += 1) {
    write(at, 'harness/more.txt', `${i}`);
    commit(at);
    await build('HEAD');
  }
  await build('HEAD~2'); // the oldest one once more, so now the second one is the oldest
  write(at, 'harness/more.txt', 'last');
  commit(at);
  await build('HEAD');
  const wanted = [names[0], names[2], names[4]].toSorted();
  return isDeepStrictEqual(kept(at), wanted) ? null : `${kept(at).join(', ')}, not ${wanted.join(', ')}`;
});
define('when base() is back, no process and no temporary folder is left', async () => {
  const at = await repo();
  const script = `import { spawnSync } from 'node:child_process';
import { base } from './web/scripts/base.mjs';
const folder = base();
const rows = spawnSync('/bin/ps', ['-A', '-ww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 2 ** 28 }).stdout.split('\\n');
const mine = rows.map((row) => row.trim().split(/\\s+/)).filter(([, parent, ...words]) => parent === String(process.pid) || words.join(' ').includes(\`\${process.cwd()}/web/.cache/\`));
console.log(JSON.stringify([folder, mine.map(([, , ...words]) => words.join(' ')).filter((command) => !command.startsWith('/bin/ps'))]));`;
  const { code, text } = await run(at, 'node', ['--input-type=module', '-e', script]);
  if (code !== 0) return `exit ${code}: ${text}`;
  const [folder, left] = JSON.parse(text);
  const temporary = readdirSync(storeOf(at)).filter((name) => name.startsWith('.tmp-'));
  return pageOf(folder) === PAGE && left.length + temporary.length === 0 ? null : `left: ${[...left, ...temporary].join(' | ')}`;
});
define('a build without an end has no result', async () => {
  const at = await repo({ 'web/scripts/build.mjs': 'setTimeout(() => {}, 30_000);\n' });
  edit(at, 'web/scripts/base.mjs', (text) => text.replace(/^const LIMIT = \d+;/m, 'const LIMIT = 1;'));
  const said = await base(at);
  const isSaid = /^NO RESULT: the base is not built, no answer in 1 s: .*\(no result, load [\d.]+ on \d+ cores\)$/.test(said.text);
  return said.code === 75 && isSaid && kept(at).length === 0 ? null : told(said);
});
define('a build that fails says why, and nothing of it is kept', async () => {
  const at = await repo({ 'web/scripts/build.mjs': "console.log('demo is broken');\nprocess.exitCode = 1;\n" });
  const said = await base(at);
  return said.code === 1 && /^FAIL: the base cannot be built: .*\ndemo is broken$/.test(said.text) && kept(at).length === 0
    ? null
    : told(said);
});
define('a package that this computer does not have yet: only --online gets it', async () => {
  const registry = await serve(shelf([{ name: 'demo-a', version: '1.0.0', days: 400 }]));
  try {
    const bunfig = `[install]\nregistry = "${registry.url}/"\n\n[install.cache]\ndir = "${path.join(lab.root, 'empty-cache')}"\n`;
    const at = await repo({
      'web/bunfig.toml': bunfig,
      'web/package.json': '{ "name": "web", "private": true, "dependencies": { "demo-a": "1.0.0" } }\n',
    });
    rmSync(path.join(lab.root, 'empty-cache'), { recursive: true, force: true });
    const sha = git(at, 'rev-parse', 'HEAD').trim();
    const without = await base(at, [sha]);
    if (without.code !== 1 || !without.text.endsWith(`With a network, once: node web/scripts/base.mjs ${sha} --online`))
      return told(without);
    const said = await base(at, [sha, '--online']);
    return isBuilt(said) ? null : told(said);
  } finally {
    await registry.close();
  }
});

// ---- the samples of the base with the settings of now ----
const SLOTS = { SLOT_LOCK_DIR: path.join(lab.root, 'slots') };
const samples = (at, ref = 'origin/main', more = {}) =>
  run(path.join(at, 'web'), 'node', ['scripts/static.mjs', 'base', '--base', git(at, 'rev-parse', ref).trim()], { more });
/** Takes away the rule against .html(text), which one sample line is about. */
const weaken = (at) => edit(at, 'web/bunfig.toml', (text) => text.replaceAll(/^.*callee\.property\.name='html'\]\[arguments.*\n/gm, ''));
const NAMES = 'web/rules/samples/src/ui/names.tsx';
const gate = (at, ...args) => run(at, 'node', ['web/scripts/gate.mjs', ...args], { more: SLOTS });
define('samples: nothing has changed', async (at) => {
  const { code, text } = await samples(at);
  return code === 0 && /^ok: \d{3,} reports of [0-9a-f]{7} are still there, /.test(text) ? null : `exit ${code}: ${text}`;
});
define('samples: a rule and its sample are gone, and only the base knows it', async (at) => {
  const line =
    readFileSync(path.join(at, NAMES), 'utf8')
      .split('\n')
      .findIndex((one) => one.includes('.html(')) + 1;
  weaken(at);
  edit(at, NAMES, (text) => text.replace(/^.*\.html\(.*\n/m, ''));
  const [zero, two] = [await gate(at, '0'), await gate(at, '2', '--only', 'samples')];
  const wanted = new RegExp(
    `^1\\. ${RegExp.escape(`${NAMES}:${line}`)}  .*no-restricted-syntax was reported in [0-9a-f]{7}, and nobody notices it now`,
  );
  return zero.code === 0 && two.code === 1 && wanted.test(two.text) && /: 1 cause\./.test(two.text)
    ? null
    : `${zero.code} ${zero.text}\n${two.code} ${two.text}`;
});
define('samples: the line stays, and now it is called good code', async (at) => {
  weaken(at);
  edit(at, NAMES, (text) => text.replace(/^(.*\.html\(.*?)\s*(\{\/\*|\/\/) expect: no-restricted-syntax.*$/m, '$1'));
  const { code, text } = await samples(at);
  return code === 0 ? null : `exit ${code}: ${text}`;
});
define('samples: a whole file is gone, and its rules are still there', async (at) => {
  rmSync(path.join(at, NAMES));
  const { code, text } = await samples(at);
  return code === 0 ? null : `exit ${code}: ${text}`;
});
define('samples: the base has no web/', async (at) => {
  const empty = git(at, 'hash-object', '-t', 'tree', '-w', '/dev/null').trim();
  const { code, text } = await samples(at, git(at, 'commit-tree', empty, '-m', 'empty').trim());
  return code === 0 && /^ok: [0-9a-f]{7} has no web\/, so it has no samples, /.test(text) ? null : `exit ${code}: ${text}`;
});
/** Every file with its size and the time of its last change. */
const listOf = (folder) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => path.join(parentPath, name))
    .map((file) => `${file} ${statSync(file).size} ${statSync(file).mtimeMs}`)
    .toSorted();
define('samples: the copy of Tier 0 stays as it is, and no temporary file is left, also after a failure', async (at) => {
  const cache = path.join(at, 'web/.cache');
  await gate(at, '0');
  const mine = () => listOf(cache).filter((line) => line.startsWith(path.join(cache, 'samples-')));
  const before = mine();
  const TMPDIR = path.join(lab.root, `tmp-${(count += 1)}`);
  mkdirSync(TMPDIR);
  const fine = await samples(at, 'origin/main', { TMPDIR });
  edit(at, 'web/bun.lock', (text) => text.replace(/sha512-/, 'sha512-A')); // so its packages cannot be installed
  const bad = await samples(at, 'origin/main', { TMPDIR });
  const left = readdirSync(TMPDIR);
  const isKept = before.length > 100 && isDeepStrictEqual(before, mine());
  return fine.code === 0 && bad.code === 1 && isKept && left.length === 0
    ? null
    : `${fine.code} ${bad.code} ${bad.text}, kept: ${isKept}, left: ${left.join(', ')}`;
});
for (const [name, words] of [
  ['no commit', () => []],
  ['--base without a commit', () => ['--base']],
  ['an empty commit', () => ['--base', '']],
  ['a commit without --base', (sha) => [sha]],
  ['one word too many', (sha) => ['--base', sha, 'more']],
])
  define(`samples: ${name} is a wrong command, not a failed check`, async (at) => {
    const sha = git(at, 'rev-parse', 'HEAD').trim();
    const { code, text } = await run(path.join(at, 'web'), 'node', ['scripts/static.mjs', 'base', ...words(sha)]);
    return code === 2 && /^FAIL: .*node scripts\/static\.mjs base --base <commit>$/.test(text) ? null : `exit ${code}: ${text}`;
  });
define('looks.mjs says that there is no such commit, and opens no browser', async (at) => {
  const { code, text } = await run(at, 'node', ['web/e2e/looks.mjs', '--base', 'nothing']);
  return code === 1 && text === 'WRONG no commit is called nothing' ? null : `exit ${code}: ${text}`;
});

await runCases(CASES, { placeOf: (i) => lab.clone(`lane${i}`), after: lab.reset });
lab.remove();
