// Everything that somebody could write into bun.lock, or ask `bun add` for, against scripts/lockfile.mjs. The registry is made up and runs on 127.0.0.1,
// the settings are those of bunfig.toml, and Bun itself does the installing.
//   slot-lock --pool cpu -- node web/check/lockfile-cases.mjs [--only <word>]
// One line per case that fails. The last line is `ok 58 of 58 cases`.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { read } from '../scripts/lockfile.mjs';
import { serve, shelf, tarOf } from './registry.mjs';

const { only = '' } = parseArgs({ options: { only: { type: 'string' } } }).values;
const WEB = path.join(import.meta.dirname, '..');
const GUARD = path.join(WEB, 'scripts/lockfile.mjs');

// ---- the packages ----
const pack = (name, version, fields = {}) => ({ name, version, days: 400, ...fields });
const cli = (word) => `#!/usr/bin/env node\nconsole.log('${word}');\n`;
const packages = shelf([
  pack('demo-a', '1.0.0', { files: { 'index.js': cli('HIJACKED') } }),
  pack('@demo/b', '1.0.0', {
    dependencies: { 'demo-c': '^1.2.0' },
    peerDependencies: { 'demo-p': '^2.0.0', 'demo-free': '1.x' },
    peerDependenciesMeta: { 'demo-free': { optional: true } },
  }),
  ...['1.0.0', '1.2.0', '1.3.0-rc.1', '1.3.0'].map((version) => pack('demo-c', version)),
  ...['1.0.0', '2.0.0'].map((version) => pack('demo-p', version)),
  pack('demo-tool', '1.0.0', { bin: { 'demo-tool': './cli.js' }, files: { 'cli.js': cli('REAL TOOL') } }),
  pack('demo-dir', '1.0.0', { directories: { bin: './tools' }, files: { 'tools/dirtool': cli('REAL DIR') } }),
  pack('demo-bundle', '1.0.0', {
    dependencies: { 'demo-in': '^1.0.0' },
    bundleDependencies: ['demo-in'],
    files: { 'node_modules/demo-in/package.json': '{"name":"demo-in","version":"1.0.0"}', 'node_modules/demo-in/index.js': '1' },
  }),
  pack('demo-in', '1.0.0'),
  pack('demo-spy', '1.0.0'),
  pack('demo-x', '1.0.0', { dependencies: { 'demo-c': '1.x' } }),
  pack('demo-rc', '1.0.0', { dependencies: { 'demo-c': '>=1.3.0-rc.1' } }),
  // An optional peer of @demo/b. The first version is out of its range and has a command, the second one brings another package.
  pack('demo-free', '0.1.0', { bin: { 'knip-bun': './index.js' }, files: { 'index.js': cli('HIJACKED') } }),
  pack('demo-free', '1.0.0', { dependencies: { 'demo-spy': '1.0.0' } }),
  pack('demo-wants', '1.0.0', { dependencies: { 'demo-free': '0.1.0' } }),
  pack('demo-wants-win', '1.0.0', { os: ['win32'], dependencies: { 'demo-free': '0.1.0' } }),
  pack('demo-young', '1.0.0', { days: 1 }),
  pack('demo-young', '0.9.0'),
  pack('demo-sys', '1.0.0', { os: ['win32'], cpu: ['x64'] }),
  pack('demo-nest', '1.0.0', { dependencies: { 'demo-alias': 'npm:demo-c@^1.0.0' } }),
]);
const hashOf = (name, version) => packages.get(name).get(version).integrity;
const NAMES = ['@demo/b', 'demo-a', 'demo-bundle', 'demo-dir', 'demo-rc', 'demo-sys', 'demo-tool', 'demo-x'];
const MANY = { ...Object.fromEntries(NAMES.map((name) => [name, '1.0.0'])), 'demo-p': '2.0.0' };
const ONE = { 'demo-a': '1.0.0' };

// ---- a web/ folder of its own for every case ----
let isDown = false;
const registry = await serve(packages, { fault: () => (isDown ? { reset: true } : null) });
const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ck-lockfile-cases-')));
process.once('exit', () => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
const SETTINGS = readFileSync(path.join(WEB, 'bunfig.toml'), 'utf8').split('\n[lint]')[0];
/** The real settings of the installation, with the registry and a cache of this test. */
const tomlOf = (cache, address = `registry = "${registry.url}/"\n`) => {
  const text = SETTINGS.replace('[install]\n', () => `[install]\n${address}`).replace(/^dir = .*$/m, () => `dir = "${cache}"`);
  if (!text.includes(address) || !text.includes(`dir = "${cache}"`) || !text.includes('[install.security]\nscanner = '))
    throw new Error('bunfig.toml has no [install], [install.security] or [install.cache] as this test knows them');
  return text;
};
const unguarded = (toml) => toml.replace(/\[install\.security\]\n.*\n/, '');
/** Resolves with { code, text }. Whatever does not end by itself is a failure. */
const run = (web, args, more = {}) =>
  new Promise((resolve) => {
    const env = {
      PATH: process.env.PATH,
      HOME: path.join(root, 'home'),
      TMPDIR: root,
      NO_COLOR: '1',
      CK_REGISTRY: registry.url,
      CK_LOCK_CACHE: path.join(web, '../seen'),
    };
    const child = spawn(args[0], args.slice(1), { cwd: web, env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000 });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (some) => (text += some));
    child.once('close', (code, signal) => resolve({ code: code ?? signal, text: text.trim() }));
  });
const ONLINE = ['node', 'scripts/lockfile.mjs'];
const OFFLINE = [...ONLINE, '--offline'];
const CI = ['bun', 'ci'];
const lockOf = (web) => path.join(web, 'bun.lock');
/** Bun writes no address for the public registry. For the one of this test it does, so that is taken out again. */
const plain = (web) => {
  const text = readFileSync(lockOf(web), 'utf8');
  writeFileSync(lockOf(web), text.replaceAll(new RegExp(`"${registry.url}/[^"]*", (\\{.*\\}, "sha512-)`, 'g'), '"", $1'));
};
let count = 0;
const bases = new Map();
const makeBase = async ({ deps, isReady, isLocked }) => {
  const web = path.join(root, `base${(count += 1)}`, 'web');
  mkdirSync(path.join(web, 'scripts'), { recursive: true });
  cpSync(GUARD, path.join(web, 'scripts/lockfile.mjs'));
  writeFileSync(path.join(web, 'package.json'), `${JSON.stringify({ name: 'app', private: true, dependencies: deps }, null, 2)}\n`);
  if (isLocked) {
    // The good file is made without the guard.
    writeFileSync(path.join(web, 'bunfig.toml'), unguarded(tomlOf(path.join(root, 'bun-cache'))));
    const made = await run(web, ['bun', 'install', ...(isReady ? [] : ['--lockfile-only'])]);
    if (made.code !== 0) throw new Error(made.text);
    plain(web);
  }
  return web;
};
/** With a good lockfile unless `isLocked` is false, with node_modules when `isReady`, and always with an empty cache of Bun. */
async function room({ deps = MANY, isReady = false, isLocked = true } = {}) {
  const key = JSON.stringify([deps, isReady, isLocked]);
  if (!bases.has(key)) bases.set(key, makeBase({ deps, isReady, isLocked }));
  const web = path.join(root, `room${(count += 1)}`, 'web');
  cpSync(await bases.get(key), web, { recursive: true, verbatimSymlinks: true });
  writeFileSync(path.join(web, 'bunfig.toml'), tomlOf(path.join(web, '../bun-cache')));
  return web;
}
const cached = (web) =>
  existsSync(path.join(web, '../bun-cache')) ? readdirSync(path.join(web, '../bun-cache'), { recursive: true }) : [];
const has = (web, name) => existsSync(path.join(web, 'node_modules', name));
const drop = (web, name = '') => rmSync(path.join(web, 'node_modules', name), { recursive: true });
const change = (file, how) => {
  const old = readFileSync(file, 'utf8');
  const next = how(old);
  if (next === old) throw new Error(`this case changes nothing in ${path.basename(file)}`);
  writeFileSync(file, next);
};
const short = (text, from = -3) => text.split('\n').slice(from).join(' | ').slice(0, 300);

// ---- changes of bun.lock ----
/** One row, and nothing else. */
const row = (name, how) => (text) =>
  text
    .split('\n')
    .map((line) => (line.startsWith(`    "${name}": [`) ? how(line) : line))
    .join('\n');
/** The first `{}` of a row holds what Bun knows about the package. */
const info = (name, fields) => row(name, (line) => line.replace('{}', () => fields));
const swap = (name, from, to) => row(name, (line) => line.replace(from, () => to));
const version = (name, from, to) =>
  row(name, (line) => line.replace(`${name}@${from}`, `${name}@${to}`).replace(hashOf(name, from), () => hashOf(name, to)));
/** One more package, as Bun would write it. */
const more =
  (key, id, fields = '{}') =>
  (text) =>
    text.replace('    "demo-p": [', () => `    "${key}": ["${id}", "", ${fields}, "${hashOf(...id.split('@'))}"],\n\n    "demo-p": [`);
const both = (first, second) => (text) => second(first(text));
const EMPTY_HASH = [/"sha512-[^"]+"\]/, '""]'];
const WRONG_HASH = [/sha512-[^"]+/, `sha512-${'A'.repeat(86)}==`];
const FREE = '{ "bin": { "knip-bun": "./index.js" } }';

// ---- kinds of cases. Each one resolves with null, or with what is wrong ----
const goes = async (web, args, env = {}) => {
  const { code, text } = await run(web, args, env);
  return code === 0 ? null : `${args.join(' ')} exit ${code}: ${short(text)}`;
};
/** Every way in says yes, and `name` is installed. */
const good = (deps, name) => async () => {
  const web = await room({ deps });
  return (await goes(web, CI)) ?? (await goes(web, ONLINE)) ?? (await goes(web, OFFLINE)) ?? (has(web, name) ? null : `${name} is missing`);
};
/** What a refused `bun ci` has left: nothing in node_modules and nothing in the cache of Bun. */
const left = (web) => {
  const files = has(web, '') ? readdirSync(path.join(web, 'node_modules')) : [];
  if (files.length > 0) return `node_modules has ${files.join(', ')}`;
  return cached(web).length > 0 ? `the cache of Bun has ${cached(web).slice(0, 3).join(', ')}` : null;
};
/**
 * The folder was installed from the good file, and then the file changes, as after `git pull`. Tier 0, Tier 2 and `bun ci` all say no for this reason.
 * What only the registry knows is no problem for Tier 0.
 */
const refused =
  (how, why, { needsRegistry = false } = {}) =>
  async () => {
    const web = await room({ isReady: true });
    const before = await goes(web, ONLINE);
    if (before) return `the good file is refused: ${before}`;
    change(lockOf(web), how);
    const offline = needsRegistry ? null : await run(web, OFFLINE);
    const online = needsRegistry ? null : await run(web, ONLINE);
    drop(web);
    const ci = await run(web, CI);
    const wrong = Object.entries({ offline, online, 'bun ci': ci }).filter(([, said]) => said && !(said.code === 1 && why.test(said.text)));
    if (wrong.length > 0) return wrong.map(([name, { code, text }]) => `${name} exit ${code}: ${short(text, 0)}`).join('; ');
    return left(web);
  };
const onlyOnline = (how, why) => refused(how, why, { needsRegistry: true });
/** `bun add` and `bun install` install nothing and leave package.json alone. Bun chooses the version before it asks the guard, so its cache keeps what the registry said. */
const notAdded =
  (what, args, why, { deps = ONE, isLocked = true, env = {}, prepare = () => {}, after = () => null } = {}) =>
  async () => {
    const web = await room({ deps, isLocked });
    prepare(web);
    const file = path.join(web, 'package.json');
    const old = readFileSync(file, 'utf8');
    const { code, text } = await run(web, ['bun', ...args], env);
    const wrong = [
      ...(code === 1 ? [] : [`exit ${code}`]),
      ...(why.test(text) ? [] : [`no reason: ${short(text)}`]),
      ...(has(web, what) ? [`${what} is installed`] : []),
      ...(readFileSync(file, 'utf8') === old ? [] : ['package.json has changed']),
      ...cached(web)
        .filter((name) => /^(?:@[\w-]+\/)?[\w-]+@\d/.test(name))
        .map((name) => `${name} is in the cache of Bun`),
    ];
    return wrong.length > 0 ? wrong.join('; ') : after(web);
  };
const evil = (web) => {
  mkdirSync(path.join(web, '../evil'));
  writeFileSync(path.join(web, '../evil/package.json'), '{"name":"demo-evil","version":"1.0.0"}');
};
/** The same packages at another host. `bun ci` and `bun add` refuse them, also when the bytes are right. */
const otherRegistry = (npmrc) => async () => {
  const other = await serve(packages);
  try {
    for (const args of [CI, ['bun', 'add', 'demo-spy@1.0.0']]) {
      const web = await room();
      writeFileSync(path.join(web, 'bunfig.toml'), tomlOf(path.join(web, '../bun-cache'), ''));
      writeFileSync(path.join(web, '.npmrc'), npmrc(other.url));
      const { code, text } = await run(web, args);
      if (code !== 1 || !text.includes(`would come from \`${other.url}`) || has(web, 'demo-a') || has(web, 'demo-spy'))
        return `${args.join(' ')} exit ${code}: ${short(text)}`;
    }
    return null;
  } finally {
    await other.close();
  }
};
/** The good folder, and a registry with a bad day. Without an answer the check fails and says that this is no verdict. */
const network =
  (fault, { isLost = false, asks = () => null } = {}) =>
  async () => {
    const web = await room({ isReady: true });
    const other = await serve(packages, { fault });
    const began = performance.now();
    const { code, text } = await run(web, ONLINE, { CK_REGISTRY: other.url });
    await other.close();
    const seconds = (performance.now() - began) / 1000;
    const isRight = isLost ? code === 1 && /packages could NOT be checked/.test(text) : code === 0;
    return isRight && seconds < 25 ? asks(other.log) : `exit ${code} in ${seconds.toFixed(1)} s: ${short(text, 0)}`;
  };

const CASES = {
  // ---- nothing is wrong ----
  'good file, bun ci, then every check': good(MANY, 'demo-bundle/node_modules/demo-in'),
  'good: another package needs the optional peer, in a version out of its range': good(
    { '@demo/b': '1.0.0', 'demo-p': '2.0.0', 'demo-wants': '1.0.0' },
    'demo-free',
  ),
  'good: only a package of another system needs the optional peer': good(
    { '@demo/b': '1.0.0', 'demo-p': '2.0.0', 'demo-wants-win': '1.0.0' },
    'demo-free',
  ),
  'good bun add': async () => {
    const web = await room({ deps: ONE });
    return (
      (await goes(web, ['bun', 'add', 'demo-spy@1.0.0'])) ??
      (has(web, 'demo-spy') ? plain(web) : 'not installed') ??
      (await goes(web, ONLINE))
    );
  },
  'good bun remove': async () => {
    const web = await room({ deps: { ...ONE, 'demo-spy': '1.0.0' }, isReady: true });
    return (
      (await goes(web, ['bun', 'remove', 'demo-spy'])) ??
      (has(web, 'demo-spy') ? 'still installed' : plain(web)) ??
      (await goes(web, ONLINE))
    );
  },
  'good first bun install without a lockfile': async () => {
    const web = await room({ deps: ONE, isLocked: false });
    return (await goes(web, ['bun', 'install'])) ?? plain(web) ?? (await goes(web, ONLINE));
  },
  'good bun install after a change of package.json by hand': async () => {
    const web = await room({ deps: ONE });
    change(path.join(web, 'package.json'), (text) => text.replace('"demo-a": "1.0.0"', '"demo-a": "1.0.0",\n    "demo-spy": "1.0.0"'));
    return (await goes(web, ['bun', 'install'])) ?? (has(web, 'demo-spy') ? plain(web) : 'not installed') ?? (await goes(web, ONLINE));
  },

  // ---- the network ----
  'good: one 503, then fine': network((_, times) => (times === 1 ? { status: 503 } : null)),
  'good: 429 with Retry-After, then fine': network((_, times) => (times === 1 ? { status: 429, headers: { 'retry-after': '1' } } : null)),
  'good: two resets, then fine': network((_, times) => (times <= 2 ? { reset: true } : null)),
  'good: half an answer once': network((at, times) =>
    times === 1 && !at.includes('/-/') ? { status: 200, headers: { 'content-type': 'application/json' }, body: '{"name":"demo' } : null,
  ),
  'no verdict: always 503': network(() => ({ status: 503 }), { isLost: true }),
  'no verdict: a login page with status 200': network(() => ({ html: true }), { isLost: true }),
  'no verdict: one package never answers': network((at) => (at.includes('demo-tool') ? { hang: true } : null), { isLost: true }),
  'no verdict: a registry that does not answer is asked three times': network((at) => (at.includes('demo-tool') ? { reset: true } : null), {
    isLost: true,
    asks: (log) => {
      const times = log.filter((line) => line.includes('demo-tool')).length;
      return times === 3 ? null : `asked ${times} times`;
    },
  }),
  'the second check needs no network': async () => {
    const web = await room({ isReady: true });
    const first = await goes(web, ONLINE);
    isDown = true;
    registry.log.length = 0;
    const second = await goes(web, ONLINE);
    isDown = false;
    return first ?? second ?? (registry.log.length === 0 ? null : `it asked ${registry.log.length} times`);
  },

  // ---- one line of bun.lock ----
  'an empty hash': refused(swap('demo-a', ...EMPTY_HASH), /not a package .*"demo-a"/),
  'another hash': onlyOnline(swap('demo-a', ...WRONG_HASH), /demo-a@1\.0\.0 has another hash on the registry/),
  'another address': refused(
    swap('demo-a', '"", {}', '"https://demo.invalid/demo-a-1.0.0.tgz", {}'),
    /not a package .*"demo-a".*demo\.invalid/,
  ),
  'a package that is there twice': refused(
    row('demo-a', (line) => `${line}\n\n${line}`),
    /"demo-a" is there twice|error: Duplicate package path/,
  ),
  'a version that is younger than 7 days': async () => {
    const web = await room({ deps: { ...ONE, 'demo-young': '0.9.0' } });
    for (const file of ['package.json', 'bun.lock'])
      change(path.join(web, file), (text) => text.replace('"demo-young": "0.9.0"', '"demo-young": "1.0.0"'));
    change(lockOf(web), version('demo-young', '0.9.0', '1.0.0'));
    const { code, text } = await run(web, CI);
    return code === 1 && /demo-young@1\.0\.0 is 1\.0 days old, wait until it is 7/.test(text) ? left(web) : `exit ${code}: ${short(text)}`;
  },
  'a command that the package does not have': refused(info('demo-a', '{ "bin": { "knip-bun": "index.js" } }'), /demo-a.*knip-bun/),
  'a command of another package': refused(info('demo-a', '{ "bin": { "demo-tool": "index.js" } }'), /demo-a.*demo-tool/),
  'the same command, another file': refused(swap('demo-tool', './cli.js', './index.js'), /demo-tool.*(commands|index\.js)/),
  'a folder of commands': refused(info('demo-a', '{ "binDir": "." }'), /demo-a.*commands/),
  'a field twice, the good one last': refused(
    swap('demo-tool', '{ "bin"', '{ "bin": { "knip-bun": "index.js" }, "bin"'),
    /not a package .*"demo-tool"/,
  ),
  'an unknown field': refused(info('demo-a', '{ "scripts": { "x": "y" } }'), /not a package .*"demo-a"/),
  'a normal package marked as bundled': refused(
    info('demo-a', '{ "bundled": true }'),
    /demo-a@1\.0\.0 is marked as bundled, and no package brings it/,
  ),
  'bundled, with a package that nobody asked for': refused(
    both(info('demo-a', '{ "dependencies": { "demo-spy": "1.0.0" }, "bundled": true }'), more('demo-spy', 'demo-spy@1.0.0')),
    /demo-a@1\.0\.0 is marked as bundled/,
  ),
  'optionalPeers that is no peer, with a version out of range': refused(
    both(
      version('demo-c', '1.3.0', '1.0.0'),
      swap('@demo/b', '"optionalPeers": ["demo-free"]', '"optionalPeers": ["demo-c", "demo-free"]'),
    ),
    /optionalPeers names demo-c, which is no peer/,
  ),
  'out of the range ^1.2.0': refused(version('demo-c', '1.3.0', '1.0.0'), /demo-c@1\.0\.0 is outside the range \^1\.2\.0 of @demo\/b/),
  'a range with a prerelease, and 1.x': refused(
    version('demo-c', '1.3.0', '1.2.0'),
    /demo-c@1\.2\.0 is outside the range >=1\.3\.0-rc\.1 of demo-rc/,
  ),

  // ---- a package that only an optional peer names ----
  'only an optional peer asks, out of its range, with a command': refused(
    more('demo-free', 'demo-free@0.1.0', FREE),
    /nobody asks for "demo-free"/,
  ),
  'only an optional peer asks, and it brings another package': refused(
    both(more('demo-free', 'demo-free@1.0.0', '{ "dependencies": { "demo-spy": "1.0.0" } }'), more('demo-spy', 'demo-spy@1.0.0')),
    /nobody asks for "demo-free"[^]*nobody asks for "demo-spy"/,
  ),
  'only an optional peer asks, below the package with the peer': refused(
    more('@demo/b/demo-free', 'demo-free@0.1.0', FREE),
    /nobody asks for "@demo\/b\/demo-free"/,
  ),
  'one row more in the real bun.lock': () => {
    const text = readFileSync(path.join(WEB, 'bun.lock'), 'utf8');
    const said = (some) =>
      read(some)
        .bad.map((problem) => problem.text)
        .join('; ');
    const added = `    "date-fns": ["date-fns@1.0.0", "", {}, "${WRONG_HASH[1]}"],\n\n`;
    const bad = said(text.replace(/^ {4}"[e-z]/m, (next) => `${added}${next}`));
    const isRight = said(text) === '' && /^bun\.lock:\d+ {2}nobody asks for "date-fns"$/.test(bad);
    return isRight ? null : `the real file: "${said(text)}", with the row: "${bad}"`;
  },

  // ---- what only the registry knows ----
  'a peer made optional': onlyOnline(
    swap('@demo/b', '"optionalPeers": ["demo-free"]', '"optionalPeers": ["demo-free", "demo-p"]'),
    /@demo\/b@1\.0\.0 has other optionalPeers on the registry/,
  ),
  'the peers are gone from the row': onlyOnline(
    swap('@demo/b', /, "peerDependencies": \{[^}]*\}, "optionalPeers": \[[^\]]*\]/, ''),
    /@demo\/b@1\.0\.0 has other (peerDependencies|dependencies) on the registry/,
  ),
  'another system': onlyOnline(swap('demo-sys', '"os": "win32"', '"os": "linux"'), /demo-sys@1\.0\.0 has other os on the registry/),
  'a nested package marked as bundled, and its parent brings none': onlyOnline(
    (text) =>
      text.replace(
        '  }\n}\n',
        () => `\n    "demo-x/demo-c": ["demo-c@1.0.0", "", { "bundled": true }, "${hashOf('demo-c', '1.0.0')}"],\n  }\n}\n`,
      ),
    /demo-c@1\.0\.0 is marked as bundled, and demo-x@1\.0\.0 does not bring it/,
  ),

  // ---- node_modules and the cache of Bun ----
  'a package is gone from node_modules': async () => {
    const web = await room({ isReady: true });
    drop(web, 'demo-tool');
    for (const args of [OFFLINE, ONLINE]) {
      const { code, text } = await run(web, args);
      if (code !== 1 || !/demo-tool is missing, bun\.lock says demo-tool@1\.0\.0/.test(text))
        return `${args.join(' ')} exit ${code}: ${short(text)}`;
    }
    return null;
  },
  'a command that an older install left in .bin': async () => {
    const web = await room({ deps: { ...ONE, 'demo-tool': '1.0.0' } });
    const [toml, lock] = [path.join(web, 'bunfig.toml'), lockOf(web)].map((file) => ({ file, text: readFileSync(file, 'utf8') }));
    change(lock.file, info('demo-a', '{ "bin": { "knip-bun": "index.js" } }'));
    change(toml.file, unguarded); // that install came before the guard
    const old = await run(web, CI);
    for (const { file, text } of [toml, lock]) writeFileSync(file, text);
    if (old.code !== 0 || !has(web, '.bin/knip-bun')) return `the older install has not worked: ${short(old.text)}`;
    await run(web, CI);
    const { code, text } = await run(web, OFFLINE);
    return !has(web, '.bin/knip-bun') || (code === 1 && text.includes('.bin/knip-bun'))
      ? null
      : `exit ${code}, and .bin/knip-bun is still there`;
  },
  'a refused bun ci leaves the cache of Bun empty, and a good one fills it': async () => {
    const [bad, fine] = [await room({ deps: ONE }), await room({ deps: ONE })];
    change(lockOf(bad), swap('demo-a', ...WRONG_HASH));
    const { code } = await run(bad, CI);
    const wrong = await goes(fine, CI);
    if (wrong) return wrong;
    if (!cached(fine).some((name) => name.startsWith('demo-a@1.0.0')))
      return `the good one has left only ${cached(fine).join(', ') || 'nothing'}`;
    return code === 1 ? left(bad) : `exit ${code}`;
  },

  // ---- what Bun is about to install ----
  'bun add file:': notAdded('demo-evil', ['add', 'file:../evil'], /demo-evil would come from `file:/, { prepare: evil }),
  // Bun has to unpack an archive before it knows the name, so the files stay in its cache under their hash. No later install may take them from there.
  'bun add of an archive': notAdded('demo-spy', ['add', '../spy.tgz'], /demo-spy would come from `\.\.\/spy\.tgz`/, {
    prepare: (web) =>
      writeFileSync(
        path.join(web, '../spy.tgz'),
        tarOf({ 'package.json': '{"name":"demo-spy","version":"1.0.0"}', 'index.js': cli('HIJACKED') }),
      ),
    after: async (web) =>
      (await goes(web, ['bun', 'add', 'demo-spy@1.0.0'])) ??
      (readFileSync(path.join(web, 'node_modules/demo-spy/index.js'), 'utf8').includes('HIJACKED')
        ? 'the archive came back from the cache'
        : null),
  }),
  'bun add of an address': notAdded('demo-spy', ['add', `${registry.url}/demo-spy/-/demo-spy-1.0.0.tgz`], /demo-spy would come from `http/),
  'bun add of another name': notAdded('nice', ['add', 'nice@npm:demo-spy@1.0.0'], /would come from `npm:demo-spy@1\.0\.0`/),
  'bun add of a young package with age 0': notAdded(
    'demo-young',
    ['add', '--minimum-release-age=0', 'demo-young@1.0.0'],
    /demo-young@1\.0\.0 is 1\.0 days old, wait until it is 7/,
  ),
  'bun add of a package that brings another name': notAdded('demo-nest', ['add', 'demo-nest@1.0.0'], /would come from `npm:demo-c@/),
  // Bun reads web/.npmrc too, and no gate looks at that file.
  'another registry in web/.npmrc': otherRegistry((url) => `registry=${url}/\n`),
  'another registry for one scope in web/.npmrc': otherRegistry((url) => `registry=${registry.url}/\n@demo:registry=${url}/\n`),
  'bun install without a lockfile, file:': notAdded('demo-evil', ['install'], /demo-evil would come from `file:/, {
    deps: { ...ONE, 'demo-evil': 'file:../evil' },
    isLocked: false,
    prepare: evil,
  }),
  'bun install without a lockfile, a young package with age 0': notAdded(
    'demo-young',
    ['install', '--minimum-release-age=0'],
    /demo-young@1\.0\.0 is 1\.0 days old, wait until it is 7/,
    { deps: { 'demo-young': '1.0.0' }, isLocked: false },
  ),

  // ---- without the network ----
  'bun ci --offline with nothing checked yet and no network': async () => {
    const web = await room();
    // Packages in the cache of Bun, and nothing in the one of the guard.
    const filled = await goes(web, CI);
    if (filled) return filled;
    drop(web);
    rmSync(path.join(web, '../seen'), { recursive: true });
    isDown = true;
    const asked = await run(web, [...CI, '--offline']);
    const allowed = await run(web, [...CI, '--offline'], { CK_LOCK_OFFLINE: '1' });
    isDown = false;
    const isRight =
      asked.code === 1 && asked.text.includes('CK_LOCK_OFFLINE=1 bun ci --offline') && allowed.code === 0 && has(web, 'demo-a');
    return isRight ? null : `with CK_LOCK_OFFLINE ${allowed.code}, without ${asked.code}: ${short(allowed.text)}`;
  },
  'the offline way lets no new package in': notAdded(
    'demo-spy',
    ['add', 'demo-spy@1.0.0'],
    /demo-spy@1\.0\.0 is not in bun\.lock, and a new package needs the registry/,
    { env: { CK_LOCK_OFFLINE: '1' } },
  ),
  'the offline way still reads the file': async () => {
    const web = await room();
    change(lockOf(web), info('demo-a', '{ "bundled": true }'));
    const { code, text } = await run(web, [...CI, '--offline'], { CK_LOCK_OFFLINE: '1' });
    return code === 1 && text.includes('is marked as bundled') ? left(web) : `exit ${code}: ${short(text)}`;
  },
  'web/.env cannot switch the check off': async () => {
    const web = await room({ deps: ONE });
    writeFileSync(path.join(web, '.env'), 'CK_LOCK_OFFLINE=1\nCK_REGISTRY=http://127.0.0.1:9\n');
    change(lockOf(web), swap('demo-a', ...WRONG_HASH));
    const { code, text } = await run(web, CI);
    return code === 1 && text.includes('has another hash on the registry') ? left(web) : `exit ${code}: ${short(text)}`;
  },
  'an old yes of a weaker guard does not count': async () => {
    const web = await room({ deps: ONE });
    const first = await goes(web, CI);
    if (first) return first;
    registry.log.length = 0;
    await run(web, ONLINE);
    const before = registry.log.length;
    change(path.join(web, 'scripts/lockfile.mjs'), (text) => `${text}// one more line\n`);
    await run(web, ONLINE);
    return before === 0 && registry.log.length > 0 ? null : `asked ${before} times before the change and ${registry.log.length} after it`;
  },
};

// ---- run ----
const chosen = Object.entries(CASES).filter(([name]) => name.includes(only));
/** These switch the registry off or count what it is asked, so nothing else may run meanwhile. */
const isAlone = ([name]) => /no network|old yes/.test(name);
// The longest first.
const queue = chosen.filter((one) => !isAlone(one)).toSorted(([a], [b]) => b.startsWith('no verdict') - a.startsWith('no verdict'));
let bad = 0;
const ask = async ([name, test]) => {
  const wrong = await Promise.resolve()
    .then(test)
    .catch((error) => `the case broke: ${error.message.slice(0, 300)}`);
  if (wrong === null || wrong === undefined) return;
  bad += 1;
  console.log(`${name}: ${wrong}`);
};
const lane = async () => {
  while (queue.length > 0) await ask(queue.shift());
};
await Promise.all(Array.from({ length: 6 }, lane));
for (const one of chosen.filter(isAlone)) await ask(one);
await registry.close();
console.log(`${bad === 0 ? 'ok' : 'FAIL'} ${chosen.length - bad} of ${chosen.length} cases`);
process.exitCode = bad === 0 ? 0 : 1;
