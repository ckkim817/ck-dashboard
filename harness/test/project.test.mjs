import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

const ROOT = path.join(import.meta.dirname, '..');
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');

test('the package has no dependencies and no node_modules', () => {
  const manifest = JSON.parse(read('package.json'));
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.devDependencies, undefined);
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.engines.node, '>=26');
  assert.equal(manifest.scripts.test, 'node --test');
  assert.deepEqual(manifest.bin, {
    'roadmap-ctl': 'bin/roadmap-ctl.mjs', 'skills-ctl': 'bin/skills-ctl.mjs', 'slot-lock': 'bin/slot-lock.mjs', 'snap-ctl': 'bin/snap-ctl.mjs',
  });
  for (const file of Object.values(manifest.bin)) assert.notEqual(statSync(path.join(ROOT, file)).mode & 0o111, 0, file);
  assert.equal(existsSync(path.join(ROOT, 'node_modules')), false);
});

/** What would leave a command behind when the harness moves to another runtime. */
function runtimeProblems({ bin, readme, sources }) {
  const problems = [];
  if (new Set(Object.values(bin).map((file) => sources[file].split('\n')[0])).size !== 1) problems.push('shebang');
  for (const file of ['lib/slot-lock.mjs', 'bin/slot-lock.mjs', 'lib/snap.mjs', 'bin/snap-ctl.mjs']) {
    const imports = [...sources[file].matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)].map(([, name]) => name);
    if (!imports.length || !imports.every((name) => /^(?:node:(?!sqlite)|\.\.?\/)/.test(name))) problems.push(`import in ${file}`);
    if (/\bBun\b/.test(sources[file])) problems.push(`Bun in ${file}`);
  }
  const together = readme.split(/\.\s/).some((sentence) => [...Object.keys(bin).map((name) => `\`${name}\``), 'Bun'].every((word) => sentence.includes(word)));
  if (!together) problems.push('README');
  return problems;
}

test('the four commands share one runtime and move to Bun together', () => {
  const { bin } = JSON.parse(read('package.json'));
  const sources = Object.fromEntries([...Object.values(bin), 'lib/slot-lock.mjs', 'lib/snap.mjs'].map((file) => [file, read(file)]));
  const problemsWith = ({ readme = read('README.md'), ...changed } = {}) => runtimeProblems({ bin, readme, sources: { ...sources, ...changed } });
  assert.deepEqual(problemsWith(), []);

  for (const [cli, lib] of [['bin/slot-lock.mjs', 'lib/slot-lock.mjs'], ['bin/snap-ctl.mjs', 'lib/snap.mjs']]) {
    assert.deepEqual(problemsWith({ [cli]: sources[cli].replace('env node', 'env bun') }), ['shebang']);
    for (const file of [cli, lib]) {
      for (const name of ['bun', 'node:sqlite']) assert.deepEqual(problemsWith({ [file]: `${sources[file]}\nimport x from '${name}';\n` }), [`import in ${file}`]);
      assert.deepEqual(problemsWith({ [file]: `${sources[file]}\nBun.sleep(1);\n` }), [`Bun in ${file}`]);
    }
  }
  for (const name of Object.keys(bin)) assert.deepEqual(problemsWith({ readme: read('README.md').replace(`\`${name}\``, '') }), ['README']);
});

test('pure modules use no Node built-ins, process, clock or randomness', () => {
  for (const file of ['lib/roadmap-meta.mjs', 'lib/dag.mjs', 'lib/routing.mjs']) {
    const source = read(file);
    for (const forbidden of ['node:', 'process.', 'Date.now', 'Math.random', 'new Date']) {
      assert.equal(source.includes(forbidden), false, `${file} contains ${forbidden}`);
    }
  }
});

test('only lib/orca.mjs can start the Orca CLI', () => {
  for (const file of readdirSync(path.join(ROOT, 'lib')).filter((name) => name !== 'orca.mjs')) {
    assert.equal(read(`lib/${file}`).includes('child_process'), false, file);
  }
});

test('the dashboard server reaches Orca only through the libraries and uses no test code', () => {
  const files = readdirSync(path.join(ROOT, 'dashboard')).filter((name) => name.endsWith('.mjs'));
  assert.ok(files.includes('server.mjs'));
  for (const file of files) assert.doesNotMatch(read(`dashboard/${file}`), /child_process|test-support|\.\.\/test\//, file);
});

test('the README describes every dashboard route', () => {
  const readme = read('README.md');
  assert.doesNotMatch(readme, /not part of this package yet/);
  for (const route of [
    'GET /api/health', 'GET /api/overview', 'GET /api/snapshot', 'GET /api/demo', 'POST /api/roadmaps', 'POST /api/issues',
    'PATCH /api/issues/:key/meta', 'POST /api/issues/:key/deps', 'DELETE /api/issues/:key/deps',
  ]) assert.ok(readme.includes(`\`${route}\``), route);
});

for (const name of ['roadmap-ctl', 'slot-lock', 'snap-ctl']) test(`${name} is executable, has a shebang, and does not run on import`, async () => {
  const file = path.join(ROOT, 'bin', `${name}.mjs`);
  assert.equal(readFileSync(file, 'utf8').startsWith('#!/usr/bin/env node\n'), true);
  assert.notEqual(statSync(file).mode & 0o111, 0);
  const script = `const cli = await import(${JSON.stringify(file)}); console.log(typeof cli.main, process.exitCode);`;
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ['--input-type=module', '-e', script]);
  assert.equal(stdout, 'function undefined\n');
  assert.equal(stderr, '');
});

test('no file in the harness contains a personal home path', () => {
  const files = readdirSync(ROOT, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  assert.ok(files.length > 20);
  for (const entry of files) {
    const text = readFileSync(path.join(entry.parentPath, entry.name), 'utf8');
    assert.doesNotMatch(text, /\/(?:Users|home)\/[A-Za-z]/, path.join(entry.parentPath, entry.name));
  }
});
