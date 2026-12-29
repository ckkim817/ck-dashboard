import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs, {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { main } from '../bin/skills-ctl.mjs';
import { BANNED_PUNCT, GUARDS, VENDOR, applySync, checkSkills, locate, planSync } from '../lib/skills.mjs';

const HARNESS = path.join(import.meta.dirname, '..');
const REPO = path.join(HARNESS, '..');
const SKILLS = path.join(HARNESS, 'skills');
const CLI = path.join(HARNESS, 'bin', 'skills-ctl.mjs');
const NAMES = ['author-verify-skill', 'evidence-review', 'stacked-pr', 'worker-rules'];
const EM_DASH = '\u2014';

// ---------------------------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------------------------

function tempDir(t) {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'skills-ctl-test-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function writeTree(root, files) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

const DESCRIPTION = 'A short skill that exists only for tests. Use when a test needs a valid skill to install.';
const skillText = (name, body = 'Do it.\n', description = DESCRIPTION) => (
  `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---\n\n${body}`);

/** A skills root with the given `name: body` pairs. */
const skillsRoot = (t, bodies, extra = {}) => writeTree(tempDir(t), {
  ...Object.fromEntries(Object.entries(bodies).map(([name, body]) => [`${name}/SKILL.md`, skillText(name, body)])), ...extra,
});

function homeDir(t, configs = ['.claude', '.gemini/config']) {
  const home = tempDir(t);
  for (const config of configs) mkdirSync(path.join(home, config), { recursive: true });
  return home;
}

function run(argv, deps = {}) {
  const chunks = { stdout: '', stderr: '' };
  const stream = (name) => ({ write: (chunk) => { chunks[name] += chunk; } });
  const env = { PATH: process.env.PATH };
  const code = main([...argv, '--json'], { env, stdout: stream('stdout'), stderr: stream('stderr'), ...deps });
  const { result, error } = JSON.parse(chunks.stdout);
  return { code, result, error, stderr: chunks.stderr, report: result ?? error.data };
}

const sync = (dir, home, ...flags) => run(['sync', '--dir', dir, '--home', home, ...flags]);

/** Everything below a folder: kind, link target or content, permission, and on request the modification time. */
function snapshot(root, { times = false, skip = () => false } = {}) {
  const entries = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const file = path.join(entry.parentPath, entry.name);
    const relative = path.relative(root, file);
    if (skip(relative)) continue;
    const stat = lstatSync(file);
    const kind = entry.isDirectory() ? 'folder' : entry.isSymbolicLink() ? `-> ${readlinkSync(file)}` : readFileSync(file, 'base64');
    entries[relative] = [kind, stat.mode, ...(times ? [stat.mtimeMs] : [])];
  }
  return entries;
}

const actionsOf = ({ skills, links }) => ({
  ...Object.fromEntries(skills.map(({ name, action }) => [name, action])),
  ...Object.fromEntries(links.map(({ agent, name, action }) => [`${agent}/${name}`, action])),
});

function brokenLinks(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isSymbolicLink() && !existsSync(path.join(entry.parentPath, entry.name)))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.includes('.skills-ctl-backups'));
}

const problemsOf = (root, options) => checkSkills({ dir: root, ...options }).problems.map(({ code, file, line }) => `${code} ${file}:${line}`);

function git(dir, ...args) {
  const env = {
    PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com',
  };
  const result = spawnSync('git', args, { cwd: dir, env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

// ---------------------------------------------------------------------------------------------
// check
// ---------------------------------------------------------------------------------------------

test('the skills of this repository pass the check', () => {
  const { code, result } = run(['check']);
  assert.equal(code, 0);
  assert.deepEqual(result.skills.map((skill) => skill.name).filter((name) => NAMES.includes(name)), NAMES);
  for (const skill of result.skills.filter(({ name }) => NAMES.includes(name))) assert.ok(skill.descriptionLength <= 200, skill.name);
  assert.equal(result.totalDescriptionLength, result.skills.reduce((sum, skill) => sum + skill.descriptionLength, 0));
});

test('the third-party notice names the source, version, licence and skills', () => {
  const notice = readFileSync(path.join(REPO, 'THIRD_PARTY_NOTICES.md'), 'utf8');
  const flat = notice.replace(/\s+/g, ' ');
  for (const part of [
    'https://github.com/cursor/plugins', '0.15.51', 'Copyright (c) 2026 Lauren Tan', ...NAMES,
    'Permission is hereby granted, free of charge, to any person obtaining a copy',
    'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.',
    'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND',
    'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.',
  ]) assert.ok(flat.includes(part), part);
});

test('every kind of problem is reported with its file and line', async (t) => {
  const words = (count) => 'x'.repeat(count);
  const cases = {
    'frontmatter: no frontmatter': [{ 'a/SKILL.md': 'text\n' }, ['frontmatter a/SKILL.md:1']],
    'frontmatter: third key': [{ 'a/SKILL.md': skillText('a').replace('\n---\n', '\nmodel: x\n---\n') }, ['frontmatter a/SKILL.md:4']],
    'frontmatter: other name': [{ 'a/SKILL.md': skillText('b') }, ['frontmatter a/SKILL.md:2']],
    'frontmatter: bad folder name': [{ 'A_b/SKILL.md': skillText('A_b') }, ['frontmatter A_b/SKILL.md:2']],
    'frontmatter: unquoted description': [
      { 'a/SKILL.md': `---\nname: a\ndescription: ${DESCRIPTION}\n---\n` }, ['frontmatter a/SKILL.md:3'],
    ],
    'frontmatter: short, without "Use when"': [
      { 'a/SKILL.md': skillText('a', '', 'Too short') }, ['frontmatter a/SKILL.md:3', 'frontmatter a/SKILL.md:3'],
    ],
    'frontmatter: SKILL.md missing': [{ 'a/other.md': 'text\n' }, ['frontmatter a/SKILL.md:1']],
    'budget: description': [{ 'a/SKILL.md': skillText('a', '', `Use when ${words(272)}`) }, ['budget a/SKILL.md:3']],
    'budget: lines': [{ 'a/SKILL.md': skillText('a', 'x\n'.repeat(96)) }, ['budget a/SKILL.md:101']],
    'budget: bytes': [{ 'a/SKILL.md': skillText('a', words(6000)) }, ['budget a/SKILL.md:1']],
    'budget: worker-rules is smaller': [{ 'worker-rules/SKILL.md': skillText('worker-rules', 'x\n'.repeat(46)) }, ['budget worker-rules/SKILL.md:51']],
    'budget: worker-rules bytes': [{ 'worker-rules/SKILL.md': skillText('worker-rules', words(4700)) }, ['budget worker-rules/SKILL.md:1']],
    'budget: all descriptions': [
      Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map((name) => [`${name}/SKILL.md`, skillText(name, '', `Use when ${words(251)}`)])),
      ['budget .:1'],
    ],
    'broken_link: missing, outside, reference style': [
      { 'a/SKILL.md': skillText('a', '[x](missing.md)\n[y](../b/SKILL.md)\n\n[z]: gone.md\n'), 'b/SKILL.md': skillText('b') },
      ['broken_link a/SKILL.md:6', 'broken_link a/SKILL.md:7', 'broken_link a/SKILL.md:9'],
    ],
    unknown_skill: [{ 'a/SKILL.md': skillText('a', 'Load the `b` skill.\nLoad the\n`c` skill.\n') }, ['unknown_skill a/SKILL.md:6', 'unknown_skill a/SKILL.md:7']],
    vendor_term: [{ 'a/SKILL.md': skillText('a'), 'a/ref.txt': 'ok\nUse TodoWrite\n' }, ['vendor_term a/ref.txt:2']],
    public_guard: [{ 'a/SKILL.md': skillText('a'), 'README.md': `mail me@${'corp'}.dev\n` }, ['public_guard README.md:1']],
    banned_punct: [{ 'a/SKILL.md': skillText('a', `one ${EM_DASH} two\n`) }, ['banned_punct a/SKILL.md:6']],
    'several at once': [
      { 'a/SKILL.md': skillText('b', `TodoWrite ${EM_DASH}\n[x](no.md)\n`), 'c/SKILL.md': 'x\n' },
      ['frontmatter a/SKILL.md:2', 'banned_punct a/SKILL.md:6', 'vendor_term a/SKILL.md:6', 'broken_link a/SKILL.md:7', 'frontmatter c/SKILL.md:1'],
    ],
  };
  for (const [name, [files, expected]] of Object.entries(cases)) {
    await t.test(name, (t2) => {
      const dir = writeTree(tempDir(t2), files);
      assert.deepEqual(problemsOf(dir), expected);
      const { code, error, stderr } = run(['check', '--dir', dir]);
      assert.equal(code, 1);
      assert.equal(error.code, 'skills_invalid');
      assert.equal(error.data.problems.length, expected.length);
      const [kind, place] = expected[0].split(' ');
      assert.ok(stderr.split('\n').some((line) => line.startsWith(`${place}: `) && line.endsWith(`[${kind}]`)), stderr);
    });
  }
  await t.test('unsafe_file', (t2) => {
    const dir = skillsRoot(t2, { a: 'x\n' });
    symlinkSync('SKILL.md', path.join(dir, 'a', 'link.md'));
    assert.deepEqual(problemsOf(dir), ['unsafe_file a/link.md:1']);
  });
});

test('the review template names a skill that the check follows', (t) => {
  const root = tempDir(t);
  const dir = path.join(root, 'harness', 'skills');
  cpSync(HARNESS, path.join(root, 'harness'), { recursive: true });
  cpSync(path.join(REPO, 'THIRD_PARTY_NOTICES.md'), path.join(root, 'THIRD_PARTY_NOTICES.md'));
  assert.equal(run(['check', '--dir', dir]).code, 0);
  const file = path.join(dir, 'evidence-review', 'SKILL.md');
  const lines = readFileSync(file, 'utf8').split('\n');
  assert.match(lines[44], /^Patch key: .*`stacked-pr`/);
  lines[44] = lines[44].replace('stacked-pr', 'no-such-skill');
  writeFileSync(file, lines.join('\n'));
  const { code, error } = run(['check', '--dir', dir]);
  assert.equal(code, 1);
  assert.deepEqual(error.data.problems.map((problem) => [problem.code, problem.file, problem.line]),
    [['unknown_skill', 'evidence-review/SKILL.md', 45]]);
});

test('valid content is not reported', (t) => {
  const dir = skillsRoot(t, {
    a: [
      '[self](SKILL.md#top) [ref](ref%20file.md) <https://example.com> [web](https://example.com/x) [top](#top)',
      'Load the `b` skill, then the `orchestration` skill.',
      '`[code](missing.md)`', '```md', '[fenced](missing.md)', '```', '',
    ].join('\n'),
    b: 'x\n',
  }, { 'a/ref file.md': 'x\n', 'a/image.png': Buffer.from(`\0 TodoWrite ${EM_DASH}`), 'README.md': '[a](a/SKILL.md)\n' });
  assert.deepEqual(problemsOf(dir), []);
});

test('each public guard catches its example and lets harmless text pass', () => {
  const caught = {
    home_path: [`${'/Users'}/someone/x`, `${'/home'}/someone`, `C:${'\\Users\\'}someone`],
    linear_workspace: [`https://linear.${'app'}/acme/issue/1`],
    uuid: [['01234567', '89ab', 'cdef', '0123', '456789abcdef'].join('-')],
    email: [`someone@${'corp'}.dev`],
    secret: [`ghp_${'a1B2c3D4e5'}`, `lin_api_${'a1B2c3D4e5'}`, `-----BEGIN RSA ${'PRIVATE'} KEY-----`],
    issue_key: [`ABC${'-'}12`],
    github_owner: [`https://github.${'com'}/acme/app`, `git@github.${'com'}:acme/app.git`],
    orca_runtime_id: [`orca_session${'_id'}:1`, `task_${'0123456789ab'}`],
  };
  assert.deepEqual(Object.keys(caught), Object.keys(GUARDS));
  for (const [name, examples] of Object.entries(caught)) {
    for (const example of examples) assert.match(example, GUARDS[name], name);
  }
  const harmless = [
    '/Users/<user>/x', '~/.agents/skills/x', 'UTF-8', 'DEMO-12', 'SHA-256', 'git@github.com:<owner>/<repo>.git',
    'https://github.com/cursor/plugins', 'someone@example.com', 'linear.app', 'task_<id>', 'ghp_<token>', '01234567-89ab',
  ];
  for (const text of harmless) {
    for (const [name, pattern] of Object.entries(GUARDS)) assert.doesNotMatch(text, pattern, name);
  }
});

test('an address in a reserved domain is harmless, and one that only looks reserved is not', () => {
  // Joined, so that this file passes the guard it tests.
  const at = (domain) => ['someone', domain].join('@');
  for (const end of ['', '.']) {
    for (const domain of ['example.com', 'example.invalid', 'mail.example.invalid', 'a.test', 'x.example']) {
      assert.doesNotMatch(`${at(domain)}${end}`, GUARDS.email, domain);
    }
    for (const domain of ['corp.example.net', 'evil.test.com', 'invalid.com', 'x.invalid.io', 'x.test-corp.com']) {
      assert.match(`${at(domain)}${end}`, GUARDS.email, domain);
    }
  }
});

test('vendor terms and banned punctuation are recognised', () => {
  for (const text of ['subagent_type', 'the Task tool', 'mcp__x', `claude-${'opus-5'}`, 'gpt-5', '.cursor/rules']) assert.match(text, VENDOR);
  for (const text of ['claude -p', '.claude/skills', 'the task tools', 'gemini']) assert.doesNotMatch(text, VENDOR);
  for (const mark of ['\u2014', '\u00b7', '\u318d', '\u30fb']) assert.match(`a${mark}b`, BANNED_PUNCT);
  assert.doesNotMatch('a - b, c/d: e (f) \u2192 g', BANNED_PUNCT);
});

test('the owner of the origin remote is taken from the checked folder, not from the current one', (t) => {
  const repo = tempDir(t);
  const dir = writeTree(path.join(repo, 'skills'), { 'a/SKILL.md': skillText('a', 'Ask Acme about it.\n') });
  const check = () => {
    const { status, stdout } = spawnSync(process.execPath, [CLI, 'check', '--dir', dir, '--json'], { cwd: REPO, encoding: 'utf8' });
    return { status, ...JSON.parse(stdout) };
  };
  const unknown = () => {
    const { status, result } = check();
    assert.equal(status, 0);
    assert.deepEqual(result.warnings.map((warning) => warning.code), ['source_unknown']);
  };
  unknown();
  git(repo, 'init', '-q');
  unknown();
  for (const url of [`https://github.${'com'}/acme/app.git`, `git@github.${'com'}:acme/app.git`, `ssh://git@host${'/'}acme/app`]) {
    git(repo, 'config', 'remote.origin.url', url);
    const { status, error } = check();
    assert.equal(status, 1, url);
    assert.deepEqual(error.data.problems.map(({ code, file, line }) => [code, file, line]), [['public_guard', 'a/SKILL.md', 6]]);
  }
  writeFileSync(path.join(dir, 'a', 'SKILL.md'), skillText('a', 'Acmeology is another word.\n'));
  const { status, result } = check();
  assert.equal(status, 0);
  assert.deepEqual(result.warnings, []);
});

test('a verify skill needs its headings and at least one feature file', async (t) => {
  const sections = (...names) => names.map((name) => `## ${name}\n\ntext\n`).join('\n');
  const good = {
    'verify-demo/SKILL.md': skillText('verify-demo', sections('Launch', 'Doctor', 'Helpers', 'Drive', 'Evidence', 'Cleanup')),
    'verify-demo/features/README.md': 'index\n',
    'verify-demo/features/login.md': sections('Reach', 'Drive', 'Expected', 'Gotchas'),
  };
  const skillFile = 'verify-demo/SKILL.md';
  const cases = {
    good: [{}, []],
    'heading in a fence': [{ [skillFile]: good[skillFile].replace('## Doctor', '```md\n## Doctor\n```') }, [`verify_contract ${skillFile}:1`]],
    'heading missing': [{ [skillFile]: good[skillFile].replace('## Doctor', 'Doctor') }, [`verify_contract ${skillFile}:1`]],
    'feature file missing': [{ 'verify-demo/features/login.md': null }, ['verify_contract verify-demo/features:1']],
    'index missing': [{ 'verify-demo/features/README.md': null }, ['verify_contract verify-demo/features/README.md:1']],
    'feature heading missing': [{ 'verify-demo/features/login.md': sections('Reach') }, ['verify_contract verify-demo/features/login.md:1']],
  };
  for (const [name, [changes, expected]] of Object.entries(cases)) {
    await t.test(name, (t2) => {
      const files = Object.fromEntries(Object.entries({ ...good, ...changes }).filter(([, content]) => content !== null));
      assert.deepEqual(problemsOf(writeTree(tempDir(t2), files)), expected);
    });
  }
});

test('notices get the public checks but may name products', (t) => {
  const dir = skillsRoot(t, { a: 'x\n' });
  const notice = path.join(writeTree(tempDir(t), { 'NOTICE.md': `Bugbot\nAcme\n${EM_DASH}\n` }), 'NOTICE.md');
  assert.deepEqual(problemsOf(dir, { owner: 'acme', notices: [notice] }), ['public_guard NOTICE.md:2', 'banned_punct NOTICE.md:3']);
});

// ---------------------------------------------------------------------------------------------
// sync
// ---------------------------------------------------------------------------------------------

test('a first sync copies every skill and links it for both agents, a second one changes nothing', (t) => {
  const home = homeDir(t);
  const { code, result } = sync(SKILLS, home);
  assert.equal(code, 0);
  const names = result.skills.map((skill) => skill.name);
  assert.ok(NAMES.every((name) => names.includes(name)));
  assert.equal(result.links.length, names.length * 2);
  assert.deepEqual(new Set([...result.skills, ...result.links].map((entry) => entry.action)), new Set(['create']));
  for (const { name, path: link } of result.links) {
    assert.equal(path.isAbsolute(readlinkSync(link)), false);
    assert.equal(realpathSync(link), path.join(home, '.agents', 'skills', name));
    assert.deepEqual(readFileSync(path.join(link, 'SKILL.md')), readFileSync(path.join(SKILLS, name, 'SKILL.md')));
  }
  const script = path.join('stacked-pr', 'scripts', 'patch-key.mjs');
  assert.notEqual(statSync(path.join(home, '.agents', 'skills', script)).mode & 0o100, 0);

  const before = snapshot(home, { times: true });
  const again = sync(SKILLS, home);
  assert.equal(again.code, 0);
  assert.deepEqual(new Set(Object.values(actionsOf(again.result))), new Set(['unchanged']));
  assert.deepEqual(snapshot(home, { times: true }), before);
});

/** Installs `old`, then lets `tamper` change the home. */
function installed(t, old, tamper = () => {}) {
  const home = homeDir(t);
  assert.equal(sync(skillsRoot(t, old), home).code, 0);
  tamper({ home, store: path.join(home, '.agents', 'skills'), claude: path.join(home, '.claude', 'skills'), gemini: path.join(home, '.gemini', 'config', 'skills') });
  return home;
}

test('a dry run reports what the real run does and changes nothing', async (t) => {
  const edit = ({ store }) => writeFileSync(path.join(store, 'a', 'SKILL.md'), 'my edit\n');
  const cases = {
    'empty home': [(t2) => homeDir(t2), [], 0],
    update: [(t2) => installed(t2, { a: 'old\n' }), [], 0],
    conflict: [(t2) => installed(t2, { a: 'old\n' }, edit), [], 3],
    force: [(t2) => installed(t2, { a: 'old\n' }, edit), ['--force'], 0],
    prune: [(t2) => installed(t2, { a: 'new\n', gone: 'x\n' }), ['--prune'], 0],
  };
  for (const [name, [prepare, flags, code]] of Object.entries(cases)) {
    await t.test(name, (t2) => {
      const dir = skillsRoot(t2, { a: 'new\n' });
      const home = prepare(t2);
      const before = snapshot(home, { times: true });
      const dry = sync(dir, home, '--dry-run', ...flags);
      assert.deepEqual(snapshot(home, { times: true }), before);
      const real = sync(dir, home, ...flags);
      assert.deepEqual([dry.code, real.code], [code, code]);
      assert.deepEqual([dry.report.dryRun, real.report.dryRun], [true, false]);
      assert.deepEqual({ ...dry.report, dryRun: null }, { ...real.report, dryRun: null });
      if (code === 3) assert.deepEqual(snapshot(home, { times: true }), before);
    });
  }
});

test('table 2: the installed copy of a skill', async (t) => {
  const marker = ({ store }) => path.join(store, 'a', '.skills-ctl.json');
  const edited = ({ store }) => writeFileSync(path.join(store, 'a', 'SKILL.md'), 'my edit\n');
  const swap = (make) => ({ store }) => {
    rmSync(path.join(store, 'a'), { recursive: true });
    make(path.join(store, 'a'));
  };
  const markerFolder = (fill) => (at) => {
    rmSync(marker(at));
    mkdirSync(marker(at));
    fill(marker(at));
  };
  // [installed body, change to the home, action, action with --force]
  const cases = {
    'same content': ['new\n', () => {}, 'unchanged', 'unchanged'],
    'same content, marker missing': ['new\n', (at) => rmSync(marker(at)), 'adopt', 'adopt'],
    'same content, marker damaged': ['new\n', (at) => writeFileSync(marker(at), '{'), 'adopt', 'adopt'],
    'same content, marker of another digest': [
      'new\n', (at) => writeFileSync(marker(at), JSON.stringify({ schemaVersion: 1, name: 'a', digest: 'x' })), 'adopt', 'adopt',
    ],
    'older version': ['old\n', () => {}, 'update', 'update'],
    'older version with .DS_Store': ['old\n', ({ store }) => writeFileSync(path.join(store, 'a', '.DS_Store'), 'x'), 'update', 'update'],
    edited: ['old\n', edited, 'conflict', 'replace'],
    'executable bit changed': ['old\n', ({ store }) => chmodSync(path.join(store, 'a', 'SKILL.md'), 0o755), 'conflict', 'replace'],
    'other content without marker': ['old\n', (at) => rmSync(marker(at)), 'conflict', 'replace'],
    'broken symlink inside': ['new\n', ({ store }) => symlinkSync('nowhere', path.join(store, 'a', 'link')), 'conflict', 'replace'],
    'same content, marker is an empty folder': ['new\n', markerFolder(() => {}), 'conflict', 'replace'],
    'same content, marker is a folder of empty folders': [
      'new\n', markerFolder((file) => mkdirSync(path.join(file, 'x', 'y'), { recursive: true })), 'conflict', 'replace',
    ],
    'same content, marker is a folder with .DS_Store': [
      'new\n', markerFolder((file) => writeFileSync(path.join(file, '.DS_Store'), 'x')), 'conflict', 'replace',
    ],
    'a file': ['old\n', swap((file) => writeFileSync(file, 'mine')), 'conflict', 'replace'],
    'a symlink': ['old\n', swap((file) => symlinkSync('../elsewhere', file)), 'conflict', 'replace'],
  };
  for (const [name, [body, tamper, plain, forced]] of Object.entries(cases)) {
    await t.test(name, (t2) => {
      const dir = skillsRoot(t2, { a: 'new\n' });
      const home = installed(t2, { a: body }, tamper);
      const target = path.join(home, '.agents', 'skills', 'a');
      const isLink = lstatSync(target).isSymbolicLink();
      const old = lstatSync(target).isDirectory() ? snapshot(target) : null;
      const before = snapshot(home, { times: true });
      assert.equal(actionsOf(sync(dir, home, '--force', '--dry-run').report).a, forced);
      const dry = sync(dir, home, '--dry-run');
      assert.deepEqual([dry.code, actionsOf(dry.report).a], [plain === 'conflict' ? 3 : 0, plain]);

      const first = sync(dir, home);
      assert.equal(actionsOf(first.report).a, plain);
      assert.equal(first.code, plain === 'conflict' ? 3 : 0);
      if (plain === 'conflict') {
        assert.equal(first.error.code, 'sync_conflict');
        assert.deepEqual(snapshot(home, { times: true }), before);
        const { code, result } = sync(dir, home, '--force');
        assert.equal(code, 0);
        const [{ backup, previousTarget }] = result.skills;
        if (isLink) assert.deepEqual([backup, previousTarget], [undefined, '../elsewhere']);
        else {
          assert.equal(backup, path.join(home, '.agents', '.skills-ctl-backups', 'a-1'));
          if (old) assert.deepEqual(snapshot(backup), old);
          else assert.equal(readFileSync(backup, 'utf8'), 'mine');
        }
      }
      assert.equal(readFileSync(path.join(target, 'SKILL.md'), 'utf8'), skillText('a', 'new\n'));
      assert.deepEqual(new Set(Object.values(actionsOf(sync(dir, home).result))), new Set(['unchanged']));
      assert.deepEqual(brokenLinks(home), []);
    });
  }
});

test('one conflict stops the whole sync, and backups are numbered', (t) => {
  const dir = skillsRoot(t, { a: 'new\n', b: 'new\n' });
  const home = homeDir(t);
  const mine = path.join(home, '.agents', 'skills', 'a');
  for (const n of [1, 2]) {
    rmSync(mine, { recursive: true, force: true });
    writeTree(home, { '.agents/skills/a/notes.txt': `mine ${n}` });
    if (n === 1) {
      const before = snapshot(home, { times: true });
      const { code, error, stderr } = sync(dir, home);
      assert.equal(code, 3);
      assert.equal(actionsOf(error.data).b, 'create');
      assert.match(stderr, /conflict +a /);
      assert.deepEqual(snapshot(home, { times: true }), before);
    }
    assert.equal(sync(dir, home, '--force').code, 0);
    assert.equal(readFileSync(path.join(home, '.agents', '.skills-ctl-backups', `a-${n}`, 'notes.txt'), 'utf8'), `mine ${n}`);
  }
});

test('table 4: the link of an agent', async (t) => {
  const cases = {
    absent: [() => {}, 'create', 'create'],
    'our link, written as an absolute path': [(file, { store }) => symlinkSync(path.join(store, 'a'), file), 'unchanged', 'unchanged'],
    file: [(file) => writeFileSync(file, 'mine'), 'conflict', 'replace'],
    folder: [(file) => writeTree(file, { 'SKILL.md': 'mine' }), 'conflict', 'replace'],
    'link to another folder': [(file, { other }) => symlinkSync(other, file), 'conflict', 'replace'],
    loop: [(file) => symlinkSync('a', file), 'conflict', 'replace'],
  };
  for (const [name, [make, plain, forced]] of Object.entries(cases)) {
    await t.test(name, (t2) => {
      const other = writeTree(tempDir(t2), { 'SKILL.md': 'elsewhere' });
      const dir = skillsRoot(t2, { a: 'x\n' });
      const home = installed(t2, { a: 'x\n' }, ({ store, claude }) => {
        rmSync(path.join(claude, 'a'));
        make(path.join(claude, 'a'), { store, other });
      });
      const link = path.join(home, '.claude', 'skills', 'a');
      const previous = lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() ? readlinkSync(link) : undefined;
      const before = snapshot(home, { times: true });
      assert.equal(actionsOf(sync(dir, home, '--force', '--dry-run').report)['claude/a'], forced);
      const first = sync(dir, home);
      assert.equal(actionsOf(first.report)['claude/a'], plain);
      if (plain === 'conflict') {
        assert.equal(first.code, 3);
        assert.deepEqual(snapshot(home, { times: true }), before);
        const { result } = sync(dir, home, '--force');
        const { backup, previousTarget } = result.links.find((entry) => entry.agent === 'claude');
        assert.equal(previousTarget, previous);
        assert.equal(backup, previous ? undefined : path.join(home, '.agents', '.skills-ctl-backups', 'claude-a-1'));
        if (backup) assert.equal(readFileSync(statSync(backup).isFile() ? backup : path.join(backup, 'SKILL.md'), 'utf8'), 'mine');
      }
      assert.equal(readFileSync(path.join(link, 'SKILL.md'), 'utf8'), skillText('a', 'x\n'));
      assert.equal(readFileSync(path.join(other, 'SKILL.md'), 'utf8'), 'elsewhere');
    });
  }
});

test('table 3: a skill that is gone from the source', async (t) => {
  const cases = {
    clean: [() => {}, 'remove', false],
    edited: [({ store }) => writeFileSync(path.join(store, 'gone', 'SKILL.md'), 'my edit\n'), 'conflict', true],
    'marker damaged': [({ store }) => writeFileSync(path.join(store, 'gone', '.skills-ctl.json'), '{'), 'conflict', true],
    'marker of another skill': [({ store }) => cpSync(path.join(store, 'a', '.skills-ctl.json'), path.join(store, 'gone', '.skills-ctl.json')), 'conflict', true],
  };
  for (const [name, [tamper, pruned, keepsBackup]] of Object.entries(cases)) {
    await t.test(name, (t2) => {
      const dir = skillsRoot(t2, { a: 'x\n' });
      const home = installed(t2, { a: 'x\n', gone: 'x\n' }, tamper);
      const gone = path.join(home, '.agents', 'skills', 'gone');
      const old = snapshot(gone);
      const before = snapshot(home, { times: true });

      const plain = sync(dir, home);
      assert.equal(plain.code, 0);
      assert.equal(actionsOf(plain.result).gone, 'stale');
      assert.ok(plain.result.warnings.some((warning) => warning.code === 'stale'));
      assert.deepEqual(snapshot(home, { times: true }), before);

      const prune = sync(dir, home, '--prune');
      assert.equal(actionsOf(prune.report).gone, pruned);
      assert.equal(prune.code, pruned === 'conflict' ? 3 : 0);
      if (pruned === 'conflict') {
        assert.deepEqual(snapshot(home, { times: true }), before);
        const forced = sync(dir, home, '--prune', '--force');
        assert.equal(forced.code, 0);
        assert.equal(actionsOf(forced.result).gone, 'remove');
      }
      assert.equal(existsSync(gone), false);
      const backup = path.join(home, '.agents', '.skills-ctl-backups', 'gone-1');
      assert.equal(existsSync(backup), keepsBackup);
      if (keepsBackup) assert.deepEqual(snapshot(backup), old);
      assert.deepEqual(brokenLinks(home), []);
    });
  }
});

test('table 5: pruning removes the links of both agents and nothing that belongs to the user', async (t) => {
  await t.test('both agents, whatever --agents says', (t2) => {
    const home = installed(t2, { a: 'x\n', gone: 'x\n' });
    const { code, result } = sync(skillsRoot(t2, { a: 'x\n' }), home, '--agents', 'claude', '--prune');
    assert.equal(code, 0);
    assert.deepEqual(actionsOf(result), { a: 'unchanged', gone: 'remove', 'claude/a': 'unchanged', 'claude/gone': 'remove', 'antigravity/gone': 'remove' });
    assert.deepEqual(brokenLinks(home), []);
    assert.equal(lstatSync(path.join(home, '.gemini/config/skills/gone'), { throwIfNoEntry: false }), undefined);
  });

  const foreign = {
    file: (file) => writeFileSync(file, 'mine'),
    folder: (file) => writeTree(file, { 'SKILL.md': 'mine' }),
    'link to elsewhere': (file) => symlinkSync('../../elsewhere', file),
  };
  for (const [name, make] of Object.entries(foreign)) {
    await t.test(`foreign ${name}`, (t2) => {
      const home = installed(t2, { a: 'x\n', gone: 'x\n' }, ({ store, gemini }) => {
        rmSync(path.join(gemini, 'gone'));
        make(path.join(gemini, 'gone'));
        writeTree(store, { 'other/SKILL.md': 'no marker' });
      });
      writeTree(home, { '.claude/rules/pstack-models.md': 'feature: x\n' });
      const untouched = (file) => /^\.gemini.config.skills.gone|^\.agents.skills.other|^\.claude.rules/.test(file);
      const before = snapshot(home, { skip: (file) => !untouched(file) });
      const { code, result } = sync(skillsRoot(t2, { a: 'x\n' }), home, '--prune', '--force');
      assert.equal(code, 0);
      const actions = actionsOf(result);
      assert.deepEqual([actions.gone, actions['claude/gone'], actions['antigravity/gone'], actions.other], ['remove', 'remove', 'keep', undefined]);
      assert.ok(result.warnings.some((warning) => warning.code === 'foreign_link'));
      assert.ok(Object.keys(before).length >= 5);
      assert.deepEqual(snapshot(home, { skip: (file) => !untouched(file) }), before);
    });
  }

  await t.test('an agent folder that cannot be read only gives a warning', (t2) => {
    const home = installed(t2, { a: 'x\n', gone: 'x\n' }, ({ gemini }) => {
      rmSync(gemini, { recursive: true });
      writeFileSync(gemini, 'a file');
    });
    const { code, result } = sync(skillsRoot(t2, { a: 'x\n' }), home, '--agents', 'claude', '--prune');
    assert.equal(code, 0);
    assert.ok(result.warnings.some((warning) => warning.code === 'agent_unreadable'));
    assert.equal(result.links.some((link) => link.agent === 'antigravity'), false);
  });
});

test('table 1: folders on the way', async (t) => {
  await t.test('an agent folder that is the shared folder, before that exists', (t2) => {
    const home = homeDir(t2);
    symlinkSync('../.agents/skills', path.join(home, '.claude', 'skills'));
    const dir = skillsRoot(t2, { a: 'x\n', gone: 'x\n' });
    for (const [flags, expected] of [
      [[], { a: 'create', gone: 'create', 'claude/a': 'unchanged', 'claude/gone': 'unchanged', 'antigravity/a': 'create', 'antigravity/gone': 'create' }],
      [['--prune'], { a: 'unchanged', gone: 'remove', 'claude/a': 'unchanged', 'antigravity/a': 'unchanged', 'antigravity/gone': 'remove' }],
    ]) {
      const { code, result } = sync(dir, home, ...flags);
      assert.equal(code, 0);
      assert.deepEqual(actionsOf(result), expected);
      assert.deepEqual(brokenLinks(home), []);
      rmSync(path.join(dir, 'gone'), { recursive: true, force: true });
    }
  });

  await t.test('symlinked folders are used as they are', (t2) => {
    const home = homeDir(t2);
    const elsewhere = tempDir(t2);
    symlinkSync(elsewhere, path.join(home, '.agents'));
    mkdirSync(path.join(elsewhere, 'claude', 'deep'), { recursive: true });
    symlinkSync(path.join(elsewhere, 'claude', 'deep'), path.join(home, '.claude', 'skills'));
    const dir = skillsRoot(t2, { a: 'x\n' });
    assert.equal(sync(dir, home).code, 0);
    assert.equal(readFileSync(path.join(home, '.claude/skills/a/SKILL.md'), 'utf8'), skillText('a', 'x\n'));
    assert.deepEqual(new Set(Object.values(actionsOf(sync(dir, home).result))), new Set(['unchanged']));
  });

  await t.test('two agents that share one folder get one link', (t2) => {
    const home = homeDir(t2);
    mkdirSync(path.join(home, '.claude', 'skills'));
    symlinkSync('../../.claude/skills', path.join(home, '.gemini', 'config', 'skills'));
    const dir = skillsRoot(t2, { a: 'x\n' });
    assert.equal(sync(dir, home).code, 0);
    assert.deepEqual(brokenLinks(home), []);
    assert.deepEqual(new Set(Object.values(actionsOf(sync(dir, home).result))), new Set(['unchanged']));
  });

  const blocked = {
    'agent folder is a file': ['.claude/skills', (file) => writeFileSync(file, 'x')],
    'agent folder is a broken link': ['.claude/skills', (file) => symlinkSync('../nowhere', file)],
    'agent folder is a loop': ['.claude/skills', (file) => symlinkSync('skills', file)],
    'config folder is a broken link': ['.claude', (file) => symlinkSync('nowhere', file)],
    'store is a file': ['.agents/skills', (file) => writeFileSync(file, 'x')],
    'store is a loop': ['.agents/skills', (file) => symlinkSync('skills', file)],
    '.agents is a broken link': ['.agents', (file) => symlinkSync('nowhere', file)],
  };
  for (const [name, [place, make]] of Object.entries(blocked)) {
    await t.test(name, (t2) => {
      const home = homeDir(t2);
      const file = path.join(home, place);
      rmSync(file, { recursive: true, force: true });
      mkdirSync(path.dirname(file), { recursive: true });
      make(file);
      const before = snapshot(home, { times: true });
      for (const flags of [[], ['--force'], ['--force', '--prune']]) {
        const { code, error } = sync(skillsRoot(t2, { a: 'x\n' }), home, ...flags);
        assert.equal(code, 3);
        assert.equal(error.data.blocked.length, 1);
        assert.deepEqual(snapshot(home, { times: true }), before);
      }
    });
  }
});

test('a sync that is killed at any point can be finished by running it again', (t) => {
  const dir = skillsRoot(t, { create: 'x\n', update: 'new\n', adopt: 'x\n', replace: 'new\n' });
  const start = installed(t, { update: 'old\n', adopt: 'x\n', replace: 'old\n', gone: 'x\n', edited: 'x\n' }, ({ store, claude, gemini }) => {
    rmSync(path.join(store, 'adopt', '.skills-ctl.json'));
    writeTree(store, { 'replace/SKILL.md': 'my skill\n', 'edited/SKILL.md': 'my edit\n' });
    rmSync(path.join(claude, 'replace'));
    writeTree(claude, { 'replace/SKILL.md': 'my link\n' });
    rmSync(path.join(gemini, 'replace'));
    symlinkSync('../elsewhere', path.join(gemini, 'replace'));
  });
  const copy = () => {
    const home = path.join(tempDir(t), 'home');
    cpSync(start, home, { recursive: true, verbatimSymlinks: true });
    return home;
  };
  const options = (home) => ({ dir, home, force: true, prune: true });
  const state = (home) => snapshot(home, { skip: (file) => file.includes('.skills-ctl-backups') });

  const reference = copy();
  let total = 0;
  const plan = planSync(options(reference));
  assert.deepEqual(new Set(plan.steps.map((step) => step.action)), new Set(['create', 'update', 'adopt', 'replace', 'remove']));
  applySync(plan, { onStep: () => { total += 1; } });
  const expected = state(reference);

  const script = `
    const { planSync, applySync } = await import(${JSON.stringify(path.join(HARNESS, 'lib', 'skills.mjs'))});
    const { options, stopAt } = JSON.parse(process.argv[1]);
    let step = 0;
    applySync(planSync(options), { onStep: () => { step += 1; if (step === stopAt) process.kill(process.pid, 'SIGKILL'); } });`;
  assert.ok(total >= 24, `only ${total} points`);
  for (let stopAt = 1; stopAt <= total; stopAt += 1) {
    const home = copy();
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify({ options: options(home), stopAt })]);
    assert.equal(child.signal, 'SIGKILL', `step ${stopAt}: ${child.stderr}`);
    const root = path.join(home, '.agents');
    assert.equal(readdirSync(root).filter((name) => name.startsWith('.skills-ctl-tmp-')).length, 1);
    applySync(planSync(options(home)));
    assert.deepEqual(state(home), expected, `step ${stopAt}`);
    assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('.skills-ctl-tmp-')), []);
    const backups = Object.entries(snapshot(path.join(root, '.skills-ctl-backups'))).filter(([file]) => file.endsWith('SKILL.md'))
      .map(([file]) => readFileSync(path.join(root, '.skills-ctl-backups', file), 'utf8')).sort();
    assert.deepEqual(backups, ['my edit\n', 'my link\n', 'my skill\n'], `step ${stopAt}`);
  }
});

/** Runs `action` while some functions of `node:fs` are replaced, also for modules that import them by name. */
function withFs(replacements, action) {
  const originals = Object.fromEntries(Object.keys(replacements).map((name) => [name, fs[name]]));
  const use = (functions) => {
    Object.assign(fs, functions);
    syncBuiltinESMExports();
  };
  use(replacements);
  try {
    return action();
  } finally {
    use(originals);
  }
}

const failure = (code) => Object.assign(new Error(`${code}: made up by a test`), { code });

/** Fails to create the new link at `link`, but lets the old one be put back. */
const noNewLink = (link) => {
  const { symlinkSync: original } = fs;
  return { symlinkSync: (target, file) => {
    if (file === link && target.includes('.agents')) throw failure('EPERM');
    original(target, file);
  } };
};

/** One entry with everything below it, for comparing before and after. */
function entryState(file) {
  const stat = lstatSync(file);
  if (stat.isSymbolicLink()) return readlinkSync(file);
  return [stat.mode, stat.isDirectory() ? snapshot(file) : readFileSync(file, 'utf8')];
}

function richFolder(folder) {
  writeTree(folder, { 'SKILL.md': 'mine', 'notes.txt': 'notes', 'run.sh': '#!/bin/sh\n', 'sub/deep.txt': 'deep' });
  mkdirSync(path.join(folder, 'empty'));
  chmodSync(path.join(folder, 'run.sh'), 0o755);
  chmodSync(path.join(folder, 'notes.txt'), 0o600);
  chmodSync(path.join(folder, 'sub'), 0o750);
  symlinkSync('notes.txt', path.join(folder, 'a-link'));
  symlinkSync('nowhere', path.join(folder, 'broken'));
  symlinkSync('sub', path.join(folder, 'folder-link'));
  symlinkSync('../notes.txt', path.join(folder, 'sub', 'link'));
}

const OLD_ENTRIES = {
  'a link to another folder': (link, other) => symlinkSync(other, link),
  'a broken link': (link) => symlinkSync('../nowhere', link),
  'a file': (link) => writeFileSync(link, 'mine', { mode: 0o600 }),
  'a folder': richFolder,
};

test('a failed write puts the old entry back and is reported', async (t) => {
  await t.test('installed skill', (t2) => {
    const home = installed(t2, { a: 'old\n' });
    const before = snapshot(home);
    let calls = 0;
    const onStep = () => {
      calls += 1;
      if (calls !== 3) return;
      // The old entry is away now. Losing the new one makes the second rename fail.
      const scratch = readdirSync(path.join(home, '.agents')).find((entry) => entry.startsWith('.skills-ctl-tmp-'));
      rmSync(path.join(home, '.agents', scratch, 'new-0'), { recursive: true });
    };
    const plan = planSync({ dir: skillsRoot(t2, { a: 'new\n' }), home, force: true });
    assert.throws(() => applySync(plan, { onStep }), { code: 'sync_failed' });
    assert.deepEqual(snapshot(home), before);
  });
  for (const [name, make] of Object.entries(OLD_ENTRIES)) {
    await t.test(name, (t2) => {
      const dir = skillsRoot(t2, { a: 'x\n' });
      const home = installed(t2, { a: 'x\n' }, ({ claude }) => {
        rmSync(path.join(claude, 'a'));
        make(path.join(claude, 'a'), tempDir(t2));
      });
      const before = snapshot(home);
      const { code, error } = withFs(noNewLink(path.join(home, '.claude', 'skills', 'a')), () => sync(dir, home, '--force'));
      assert.deepEqual([code, error.code], [1, 'sync_failed']);
      const { '.agents/.skills-ctl-backups': backups, ...after } = snapshot(home);
      assert.deepEqual(after, before);
    });
  }
  assert.throws(() => applySync({ conflict: true }), { code: 'sync_conflict' });
});

// --- an agent folder on another file system ---------------------------------------------------

/** A rename that fails between `folder` and everything outside it. Must not use anything else of this file. */
function renameAcross(folder, rename) {
  const inside = (file) => file.startsWith(`${folder}/`);
  return (from, to) => {
    if (inside(from) !== inside(to)) throw Object.assign(new Error(`EXDEV: ${from} -> ${to}`), { code: 'EXDEV' });
    rename(from, to);
  };
}

/** Skill `a` is installed, and `make` has put something else in the place of its link, on "another file system". */
function onOtherVolume(t, make) {
  const dir = skillsRoot(t, { a: 'x\n' });
  const home = homeDir(t, []);
  const config = path.join(tempDir(t), 'config');
  const other = writeTree(tempDir(t), { 'SKILL.md': 'elsewhere' });
  const link = path.join(config, 'skills', 'a');
  mkdirSync(config);
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: config };
  const plain = () => run(['sync', '--dir', dir, '--force'], { env, homedir: () => home });
  assert.equal(plain().code, 0);
  rmSync(link);
  make(link, other);
  return {
    dir, home, config, other, link,
    backup: path.join(home, '.agents', '.skills-ctl-backups', 'claude-a-1'),
    force: (replacements = {}) => withFs({ renameSync: renameAcross(config, fs.renameSync), ...replacements }, plain),
    scratch: () => readdirSync(path.join(home, '.agents')).filter((name) => name.startsWith('.skills-ctl-tmp-')),
  };
}

test('EXDEV: every kind of old entry is replaced by a link', async (t) => {
  for (const [name, make] of Object.entries(OLD_ENTRIES)) {
    await t.test(name, (t2) => {
      const { home, other, link, backup, force, scratch } = onOtherVolume(t2, make);
      const old = entryState(link);
      const { code, result } = force();
      assert.equal(code, 0);
      assert.equal(realpathSync(link), path.join(home, '.agents', 'skills', 'a'));
      const [entry] = result.links;
      assert.equal(entry.action, 'replace');
      if (typeof old === 'string') {
        assert.deepEqual([entry.previousTarget, entry.backup, existsSync(backup)], [old, undefined, false]);
      } else {
        assert.deepEqual([entry.previousTarget, entry.backup], [undefined, backup]);
        assert.deepEqual(entryState(backup), old);
      }
      assert.deepEqual(readdirSync(other), ['SKILL.md']);
      assert.equal(readFileSync(path.join(other, 'SKILL.md'), 'utf8'), 'elsewhere');
      assert.deepEqual(scratch(), []);
      assert.deepEqual(new Set(Object.values(actionsOf(force().result))), new Set(['unchanged']));
    });
  }
});

test('EXDEV: a step that fails leaves the old entry as it was', async (t) => {
  const failing = {
    copy: () => ({ cpSync: (from, to) => {
      writeTree(to, { 'half.txt': 'half' });
      throw failure('ENOSPC');
    } }),
    'removal, nothing is gone': (link) => {
      const { rmSync: original } = fs;
      return { rmSync: (file, options) => {
        if (file === link) throw failure('EACCES');
        original(file, options);
      } };
    },
    'removal, some files are gone': (link) => {
      const { rmSync: original } = fs;
      return { rmSync: (file, options) => {
        if (file !== link) return original(file, options);
        for (const gone of ['notes.txt', 'run.sh', 'sub/deep.txt', 'empty']) original(path.join(link, gone), { recursive: true });
        for (const left of ['a-link', 'broken', 'folder-link', 'sub/link']) assert.ok(lstatSync(path.join(link, left)).isSymbolicLink());
        throw failure('EACCES');
      } };
    },
    'new link': noNewLink,
  };
  for (const [step, replacements] of Object.entries(failing)) {
    for (const [name, make] of Object.entries(OLD_ENTRIES)) {
      // A link is never copied and goes with one unlink.
      if (step !== 'new link' && !['a file', 'a folder'].includes(name)) continue;
      if (step === 'removal, some files are gone' && name !== 'a folder') continue;
      await t.test(`${step}: ${name}`, (t2) => {
        const { config, link, backup, force, scratch } = onOtherVolume(t2, make);
        const before = snapshot(config);
        const old = entryState(link);
        const { code, error } = force(replacements(link));
        assert.deepEqual([code, error.code], [1, 'sync_failed']);
        assert.deepEqual(entryState(link), old);
        assert.deepEqual(snapshot(config), before);
        assert.deepEqual(scratch(), []);
        if (step === 'copy') assert.equal(existsSync(backup), false);
        else if (typeof old !== 'string') assert.deepEqual(entryState(backup), old);
        assert.equal(force().code, 0, 'the next run finishes');
      });
    }
  }
});

test('EXDEV: a read-only folder comes back and does not block later runs', { skip: process.getuid?.() === 0 }, async (t) => {
  for (const locked of ['.', 'sub']) {
    await t.test(locked, (t2) => {
      const { config, home, link, backup, force, scratch } = onOtherVolume(t2, richFolder);
      chmodSync(path.join(link, locked), 0o555);
      const before = snapshot(config);
      try {
        const { code, error } = force();
        assert.deepEqual([code, error.code], [1, 'sync_failed']);
        assert.deepEqual(snapshot(config), before);
        assert.deepEqual(scratch(), []);
      } finally {
        for (const entry of [link, backup].filter((file) => existsSync(file))) chmodSync(path.join(entry, locked), 0o755);
      }
      // A run that died while it copied such a folder.
      const abandoned = path.join(home, '.agents', '.skills-ctl-tmp-junk');
      writeTree(abandoned, { 'old-0/SKILL.md': 'mine' });
      chmodSync(path.join(abandoned, 'old-0'), 0o555);
      assert.equal(force().code, 0);
      assert.deepEqual(scratch(), []);
    });
  }
});

test('EXDEV: a sync that is killed at any point can be finished by running it again', (t) => {
  const prepare = () => {
    const place = onOtherVolume(t, richFolder);
    const options = { dir: place.dir, home: place.home, claudeConfigDir: place.config, force: true };
    const apply = (onStep) => withFs({ renameSync: renameAcross(place.config, fs.renameSync) },
      () => applySync(planSync(options), { onStep }));
    const state = () => [
      snapshot(place.home, { skip: (file) => file.includes('.skills-ctl-backups') }), Object.keys(snapshot(place.config)),
    ];
    return { ...place, options, apply, state };
  };
  const reference = prepare();
  const old = entryState(reference.link);
  let total = 0;
  reference.apply(() => { total += 1; });
  const expected = reference.state();
  assert.ok(total >= 7, `only ${total} points`);

  const script = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const { options, stopAt } = JSON.parse(process.argv[1]);
    fs.renameSync = (${renameAcross})(options.claudeConfigDir, fs.renameSync);
    syncBuiltinESMExports();
    const { planSync, applySync } = await import(${JSON.stringify(path.join(HARNESS, 'lib', 'skills.mjs'))});
    let step = 0;
    applySync(planSync(options), { onStep: () => { step += 1; if (step === stopAt) process.kill(process.pid, 'SIGKILL'); } });`;
  for (let stopAt = 1; stopAt <= total; stopAt += 1) {
    const place = prepare();
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', script, JSON.stringify({ options: place.options, stopAt })]);
    assert.equal(child.signal, 'SIGKILL', `step ${stopAt}: ${child.stderr}`);
    assert.equal(place.scratch().length, 1);
    place.apply();
    assert.deepEqual(place.state(), expected, `step ${stopAt}`);
    assert.equal(realpathSync(place.link), path.join(place.home, '.agents', 'skills', 'a'));
    assert.deepEqual(place.scratch(), []);
    assert.deepEqual(entryState(place.backup), old, `step ${stopAt}`);
  }
});

test('scratch folders of a running process are left alone', (t) => {
  const home = homeDir(t);
  const root = path.join(home, '.agents');
  writeTree(root, { [`.skills-ctl-tmp-${process.ppid}-a/x`]: '', '.skills-ctl-tmp-junk/x': '' });
  assert.equal(sync(skillsRoot(t, { a: 'x\n' }), home).code, 0);
  assert.deepEqual(readdirSync(root).sort(), [`.skills-ctl-tmp-${process.ppid}-a`, 'skills']);
});

test('nothing is written when the source is invalid or the command is wrong', (t) => {
  const home = homeDir(t);
  const before = snapshot(home, { times: true });
  const good = skillsRoot(t, { a: 'x\n' });
  const bad = sync(skillsRoot(t, { a: `x ${EM_DASH}\n` }), home, '--force');
  assert.deepEqual([bad.code, bad.error.code], [1, 'skills_invalid']);
  for (const args of [
    ['sync', '--dir', good, '--home', home, '--nope'], ['sync', '--dir', good, '--home', home, '--agents', 'cursor'],
    ['sync', '--dir', good, '--home', home, '--agents', ''], ['sync', '--dir', good, '--home', path.join(home, 'missing')],
    ['sync', '--dir', good, '--home='], ['check', '--force'], ['install'], [],
  ]) {
    const { code, error } = run(args);
    assert.deepEqual([code, error.code], [2, 'usage'], args.join(' '));
  }
  for (const dir of [path.join(home, 'missing'), tempDir(t)]) {
    const { code, error } = run(['check', '--dir', dir]);
    assert.deepEqual([code, error.code], [2, 'invalid_dir']);
  }
  assert.deepEqual(snapshot(home, { times: true }), before);
});

test('agents without a config folder are skipped unless they are named', (t) => {
  const dir = skillsRoot(t, { a: 'x\n' });
  const home = homeDir(t, ['.claude']);
  assert.deepEqual(actionsOf(sync(dir, home).result), { a: 'create', 'claude/a': 'create' });
  assert.equal(existsSync(path.join(home, '.gemini')), false);
  assert.equal(actionsOf(sync(dir, home, '--agents', 'claude, antigravity').result)['antigravity/a'], 'create');
  assert.ok(existsSync(path.join(home, '.gemini', 'config', 'skills', 'a', 'SKILL.md')));
});

test('CLAUDE_CONFIG_DIR is used without --home, also when it is a symlink', (t) => {
  const dir = skillsRoot(t, { a: 'x\n' });
  const home = homeDir(t, []);
  const real = path.join(tempDir(t), 'one', 'two');
  const config = path.join(home, 'config');
  mkdirSync(real, { recursive: true });
  symlinkSync(real, config);
  const env = { PATH: process.env.PATH, CLAUDE_CONFIG_DIR: config };
  const { code, result } = run(['sync', '--dir', dir], { env, homedir: () => home });
  assert.equal(code, 0);
  assert.deepEqual(result.links.map(({ agent, path: file }) => [agent, file]), [['claude', path.join(config, 'skills', 'a')]]);
  assert.equal(readFileSync(path.join(real, 'skills', 'a', 'SKILL.md'), 'utf8'), skillText('a', 'x\n'));
  assert.equal(existsSync(path.join(home, '.claude')), false);

  const other = homeDir(t, ['.claude']);
  run(['sync', '--dir', dir, '--home', other], { env });
  assert.ok(existsSync(path.join(other, '.claude', 'skills', 'a')));
});

test('a source that is not on origin/main gives a warning only', (t) => {
  const repo = tempDir(t);
  const dir = writeTree(path.join(repo, 'skills'), { 'a/SKILL.md': skillText('a') });
  const warnings = () => {
    const { code, result } = sync(dir, homeDir(t), '--dry-run');
    assert.equal(code, 0);
    return result.warnings.map((warning) => warning.code);
  };
  git(repo, 'init', '-q');
  git(repo, 'config', 'remote.origin.url', `https://example.com${'/'}acme/app`);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'x');
  assert.deepEqual(warnings(), ['source_unknown']);
  git(repo, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.deepEqual(warnings(), []);
  writeFileSync(path.join(dir, 'a', 'more.txt'), 'x');
  assert.deepEqual(warnings(), ['source_unreviewed']);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'y');
  assert.deepEqual(warnings(), ['source_unreviewed']);
});

test('locate follows links to places that do not exist yet and notices loops', (t) => {
  const root = tempDir(t);
  symlinkSync('later/deep', path.join(root, 'link'));
  symlinkSync('loop', path.join(root, 'loop'));
  assert.equal(locate(path.join(root, 'link', 'x')), path.join(root, 'later', 'deep', 'x'));
  assert.equal(locate(path.join(root, 'loop', 'x')), null);
});

test('the CLIs are executable, have a shebang, and skills-ctl does not run on import', () => {
  for (const file of [CLI, path.join(SKILLS, 'stacked-pr', 'scripts', 'patch-key.mjs')]) {
    assert.ok(readFileSync(file, 'utf8').startsWith('#!/usr/bin/env node\n'), file);
    assert.notEqual(statSync(file).mode & 0o111, 0, file);
  }
  const script = `const cli = await import(${JSON.stringify(CLI)}); console.log(typeof cli.main, process.exitCode);`;
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' });
  assert.deepEqual([stdout, stderr], ['function undefined\n', '']);
  const text = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  assert.match(text('--help').stdout, /^Usage:/);
  assert.match(text('check').stdout, /^ok {2}author-verify-skill /);
  assert.deepEqual([text('nope').status, text('nope').stdout], [2, '']);
});
