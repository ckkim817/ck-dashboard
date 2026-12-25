// Nothing private may reach this public repository. The rules are those of the repository, word for word, with three exceptions:
// whole SPDX names, synthetic UUIDs, and the lock file, of which only the package names and addresses are read.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { BANNED_PUNCT, GUARDS } from '../../harness/lib/skills.mjs';

const ROOT = path.join(import.meta.dirname, '../..');
const LICENSES = ['OFL-1.1', 'MPL-2.0', 'BSD-2-Clause', 'BSD-3-Clause', '0BSD', 'CC0-1.0', 'CC-BY-4.0', 'Apache-2.0'];
const SPDX = new RegExp(`(?<![\\w.-])(?:${LICENSES.map(RegExp.escape).join('|')})(?![\\w-]|\\.\\d)`, 'g');
const SYNTHETIC = /\b00000000-0000-4000-8000-[0-9a-f]{12}\b/g;
const HASH = /"integrity": "sha512-[A-Za-z0-9+/=]+"/;
const IN_LOCK = ['home_path', 'secret', 'issue_key'];

function problems(name, text) {
  const isLock = path.basename(name) === 'package-lock.json';
  const guards = Object.entries(GUARDS).filter(([id]) => !isLock || IN_LOCK.includes(id));
  return text.split('\n').flatMap((raw, index) => {
    const line = (isLock ? raw.replace(HASH, '') : raw).replace(SPDX, '').replace(SYNTHETIC, '');
    const found = guards.filter(([, pattern]) => pattern.test(line)).map(([id]) => id);
    if (!isLock && BANNED_PUNCT.test(line)) found.push('banned_punct');
    return found.map((id) => `${name}:${index + 1} ${id}`);
  });
}

test('no file of the lab holds anything private', () => {
  const list = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'prototype-lab'], { cwd: ROOT, encoding: 'utf8' });
  const files = list.trim().split('\n');
  assert.ok(files.length > 50);
  assert.deepEqual(files.filter((file) => /\.(png|jpe?g|webp|gif|mp4|woff2?)$/.test(file)), []);
  assert.deepEqual(files.flatMap((file) => problems(file, readFileSync(path.join(ROOT, file), 'utf8'))), []);
});

test('license names and invented keys pass', () => {
  for (const line of ['글꼴은 OFL-1.1, lightningcss는 MPL-2.0', 'BSD-3-Clause, BSD-2-Clause, CC0-1.0, CC-BY-4.0, Apache-2.0, 0BSD, MIT', 'DEMO-5를 연다']) {
    assert.deepEqual(problems('README.md', line), []);
  }
  assert.deepEqual(problems('fixtures/rich.json', '"id": "00000000-0000-4000-8000-000000000912"'), []);
  assert.deepEqual(problems('package-lock.json', `"license": "(MIT OR CC0-1.0)", "integrity": "sha512-AKIA${'a'.repeat(16)}=="`), []);
});

test('everything else is caught, in the lock file too', () => {
  const key = (prefix, no) => `${prefix}-${no}`; // put together here, so that this file passes its own test
  const cases = [
    ['README.md', `${key('ABC', 11)}을 연다`, 'issue_key'],
    ['README.md', key('OFL', 12), 'issue_key'],
    ['README.md', key('MPL', 200), 'issue_key'],
    ['README.md', `${key('ABC', 11)}과 OFL-1.1이 한 줄에`, 'issue_key'],
    ['package-lock.json', `"name": "${key('ABC', 11)}"`, 'issue_key'],
    ['package-lock.json', `"token": "AKIA${'a'.repeat(16)}"`, 'secret'],
    ['package-lock.json', `"resolved": "file:/${'Users'}/someone/x"`, 'home_path'],
    ['src/a.mjs', `const p = '/${'Users'}/someone/x'`, 'home_path'],
    ['src/a.mjs', `const t = '${'lin_'}api_abcdefgh12345678'`, 'secret'],
    ['fixtures/rich.json', `"url": "https://linear${'.app'}/someone/issue/1"`, 'linear_workspace'],
    ['fixtures/rich.json', `"id": "1b2c3d4e${'-'}5f60-4a7b-8c9d-0e1f2a3b4c5d"`, 'uuid'],
    ['README.md', 'a \u2014 b', 'banned_punct'],
    ['README.md', 'a \u00b7 b', 'banned_punct'],
  ];
  for (const [name, line, id] of cases) assert.ok(problems(name, line).includes(`${name}:1 ${id}`), line);
});
