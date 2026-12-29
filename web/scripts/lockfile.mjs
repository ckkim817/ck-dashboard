// The guard of web/bun.lock. bunfig.toml names it as the scanner, so `bun ci`, `bun install` and `bun add` ask it before they install anything.
//   node web/scripts/lockfile.mjs             the file, node_modules, and every package at the registry (Tier 2 and merge)
//   node web/scripts/lockfile.mjs --offline   the same without the registry (Tier 0)
// Bun 1.5.0 itself installs a row with an empty hash, with a URL of another host, with a young version or with a command that its package does not
// have (oven-sh/bun#51711 and #51718, both closed as not planned).
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const DAYS = 7;
const WEB = path.join(import.meta.dirname, '..');
const NPM = 'https://registry.npmjs.org';
const REGISTRY = process.env.CK_REGISTRY ?? NPM;
const SEEN = process.env.CK_LOCK_CACHE ?? path.join(homedir(), 'Library/Caches/ck-dashboard-gate/npm');
const OWN = createHash('sha256')
  .update(readFileSync(import.meta.filename))
  .digest('hex');

// ---- problems: the worst first. 52 young packages must not push one wrong hash out of the output ----
const RANK = { changed: 0, unknown: 1, missing: 2, young: 3 };
/** One line per problem, and of each kind the first three when there are more than five. */
export const sum = (bad) =>
  Object.values(RANK).flatMap((rank) => {
    const lines = bad.filter((x) => RANK[x.kind] === rank).map((x) => x.text);
    return lines.length > 5 ? [...lines.slice(0, 3), `  ... and ${lines.length - 3} more like the last one`] : lines;
  });

// ---- a row: what Bun writes for a package ----
const isText = (x) => typeof x === 'string';
const isMap = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) && Object.values(x).every(isText);
const isList = (x) => Array.isArray(x) && x.every(isText);
const NAME = /^(?:@[\w~-][\w.~-]*\/)?[\w~-][\w.~-]*$/;
const isNeeds = (x) => isMap(x) && Object.keys(x).every((name) => NAME.test(name));
/** The parts of a row that Bun 1.5.0 knows. It ignores any other name without a word. */
const PARTS = {
  dependencies: isNeeds,
  optionalDependencies: isNeeds,
  peerDependencies: isNeeds,
  optionalPeers: isList,
  bin: (x) => isText(x) || isMap(x),
  binDir: isText,
  os: (x) => isText(x) || isList(x),
  cpu: (x) => isText(x) || isList(x),
  libc: (x) => isText(x) || isList(x),
  hasInstallScript: (x) => x === true,
  bundled: (x) => x === true,
};
const asBun = (value, part = '') => {
  if (part === 'optionalPeers') return `[${value.map((x) => JSON.stringify(x)).join(', ')}]`;
  if (Array.isArray(value)) return `[ ${value.map((x) => `${JSON.stringify(x)}, `).join('')}]`;
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  const inside = Object.entries(value).map(([name, x]) => `${JSON.stringify(name)}: ${asBun(x, name)}`);
  return inside.length === 0 ? '{}' : `{ ${inside.join(', ')} }`;
};
/**
 * Null when Bun would not write it like this. Bun reads much more than it writes: comments, other quotes, escapes, and a name that is there twice.
 * Then it takes the first one and `JSON.parse` the last, so only the text itself shows what Bun is going to do.
 */
const parse = (raw) => {
  try {
    const info = JSON.parse(raw.replaceAll('", ]', '"]'));
    return asBun(info) === raw && Object.entries(info).every(([part, x]) => Object.hasOwn(PARTS, part) && PARTS[part](x)) ? info : null;
  } catch {
    return null;
  }
};

const ROW =
  /^ {4}"([^"]+)": \["((?:@[^/"@\s]+\/)?[^/"@\s]+)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)", "", (\{.*\}), "(sha512-[A-Za-z0-9+/]{86}==)"\],$/;
/** `a/@b/c` is the package `@b/c` in the node_modules/ of `a`. */
const stepsOf = (key) => key.match(/@[^/]+\/[^/]+|[^/]+/g) ?? [];
const rowOf = (line, at) => {
  const [, key, name, version, raw, hash] = ROW.exec(line) ?? [];
  const info = key === undefined ? null : parse(raw);
  return info && { at, key, id: `${name}@${version}`, name, version, raw, info, hash };
};

/** The names that Bun knows. Whatever else a package names becomes "none". */
const KNOWN = {
  os: ['aix', 'android', 'darwin', 'freebsd', 'linux', 'openbsd', 'sunos', 'win32'],
  cpu: ['arm', 'arm64', 'ia32', 'mips', 'mipsel', 'ppc', 'ppc64', 's390', 's390x', 'x32', 'x64'],
  libc: ['glibc', 'musl'],
};
/** Which of them a package allows: `["!win32"]` is all but one. */
const allowed = (kind, value) => {
  const list = [value ?? []].flat();
  const named = list.filter((x) => !x.startsWith('!'));
  const isOpen = named.length === 0 || named.includes('any') || (kind === 'libc' && !named.some((x) => KNOWN.libc.includes(x)));
  return KNOWN[kind].filter((x) => (isOpen || named.includes(x)) && !list.includes(`!${x}`));
};
const without = (map, ...others) => Object.fromEntries(Object.entries(map).filter(([name]) => !others.some((x) => Object.hasOwn(x, name))));
const commandsOf = (name, bin, folder) => {
  const map = isText(bin) ? { [name.split('/').at(-1)]: bin } : (bin ?? {});
  return Object.keys(map).length === 0 && folder ? { '*': folder } : map;
};
/** What a row says, and what the registry or the package.json of the package says, in the same words. */
const saysRow = ({ name, info }) => ({
  dependencies: info.dependencies ?? {},
  optionalDependencies: info.optionalDependencies ?? {},
  peerDependencies: info.peerDependencies ?? {},
  optionalPeers: (info.optionalPeers ?? []).toSorted(),
  commands: commandsOf(name, info.bin, info.binDir),
  ...Object.fromEntries(Object.keys(KNOWN).map((kind) => [kind, allowed(kind, info[kind])])),
});
const saysPackage = (doc) => {
  const { dependencies = {}, optionalDependencies = {}, peerDependencies = {}, peerDependenciesMeta = {} } = doc;
  const free = Object.keys(peerDependenciesMeta).filter((name) => peerDependenciesMeta[name]?.optional === true);
  const peers = without(
    { ...Object.fromEntries(free.map((name) => [name, '*'])), ...peerDependencies },
    dependencies,
    optionalDependencies,
  );
  return {
    dependencies: without(dependencies, optionalDependencies),
    optionalDependencies,
    peerDependencies: peers,
    optionalPeers: free.filter((name) => Object.hasOwn(peers, name)).toSorted(),
    commands: commandsOf(doc.name, doc.bin, doc.directories?.bin),
    ...Object.fromEntries(Object.keys(KNOWN).map((kind) => [kind, allowed(kind, doc[kind])])),
  };
};
const bundledBy = ({ bundleDependencies, bundledDependencies, dependencies = {} }) => {
  const list = bundleDependencies ?? bundledDependencies ?? [];
  return list === true ? Object.keys(dependencies) : [list].flat();
};

// ---- the file ----
/** The dependencies as bun.lock states them. Bun compares them with package.json itself, and `bun add` changes them after the scan. */
const stated = (text) => {
  try {
    const own = JSON.parse(`${text.slice(0, text.indexOf('  "packages": {\n'))}}`.replaceAll(/,(\s*\})/g, '$1')).workspaces[''];
    return { name: own.name, dependencies: own.dependencies, devDependencies: own.devDependencies };
  } catch {
    return { name: '' };
  }
};
const headOf = (pkg) => {
  const group = (name) => {
    const names = Object.keys(pkg[name] ?? {}).toSorted();
    return names.length === 0 ? [] : [`      "${name}": {`, ...names.map((x) => `        "${x}": "${pkg[name][x]}",`), '      },'];
  };
  const own = [`      "name": "${pkg.name}",`, ...group('dependencies'), ...group('devDependencies')];
  return [
    '{',
    '  "lockfileVersion": 2,',
    '  "configVersion": 1,',
    '  "workspaces": {',
    '    "": {',
    ...own,
    '    },',
    '  },',
    '  "packages": {',
  ];
};

/** One comparator, such as `^1.2`, `>=1.2.0-rc.1`, `1.x` or `*`. */
const COMPARATOR = /^(?:[~^=]|~>|[<>]=?)?v?(?:\d+|[xX*])(?:\.(?:\d+|[xX*])){0,2}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
/** False for `npm:`, `file:`, `git+`, `latest` and whatever else is not a list of versions. */
const isRange = (range) =>
  range.split('||').every((part) =>
    part
      .replaceAll(/([~^=<>])\s+/g, '$1')
      .split(/\s+-\s+|\s+/)
      .every((x) => x === '' || COMPARATOR.test(x)),
  );
/** Node has no semver of its own, so it asks Bun: the answer is the one of `bun install`, in Node and in the scanner. */
const fits = (pairs) => {
  if (globalThis.Bun) return pairs.map(([version, range]) => globalThis.Bun.semver.satisfies(version, range));
  const code = 'console.log(JSON.stringify((await Bun.stdin.json()).map(([version, range]) => Bun.semver.satisfies(version, range))))';
  // In `/`, because web/bunfig.toml could name a script that runs first. BUN_OPTIONS would add flags.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('BUN_')));
  const { status, stdout, stderr, error } = spawnSync('bun', ['-e', code], {
    cwd: '/',
    env,
    input: JSON.stringify(pairs),
    encoding: 'utf8',
  });
  if (status !== 0) throw new Error(`bun does not compare the versions: ${error?.message ?? stderr.trim().split('\n').at(-1)}`);
  return JSON.parse(stdout);
};
/** [name, range, whether it may be missing or have another version]. */
const needsOf = ({ dependencies = {}, optionalDependencies = {}, peerDependencies = {}, optionalPeers = [] }) => [
  ...Object.entries({ ...dependencies, ...optionalDependencies }).map(([name, range]) => [name, range, false]),
  ...Object.entries(peerDependencies).map(([name, range]) => [name, range, optionalPeers.includes(name)]),
];

/** Every byte of the file must be what Bun writes for this package.json. What this function does not know, it refuses. */
export function read(text, pkg = stated(text)) {
  const rows = new Map();
  const links = new Map();
  const stop = (line) => ({ rows, links, bad: [{ kind: 'changed', text: `bun.lock:${line}` }] });
  const odd = /[\r\uFEFF]/.exec(text);
  if (odd) {
    const what = odd[0] === '\r' ? 'Windows line ends' : 'a byte order mark';
    return stop(
      `${text.slice(0, odd.index).split('\n').length}  ${what}. Bun never writes that, so another tool changed the file. Take it from git again`,
    );
  }
  const head = headOf(pkg);
  const lines = text.split('\n');
  const wrong = head.findIndex((line, i) => lines[i] !== line);
  if (wrong !== -1)
    return stop(
      `${wrong + 1}  expected \`${head[wrong].trim()}\`, found \`${(lines[wrong] ?? '').trim().slice(0, 80)}\`. Only package.json may decide this part`,
    );
  const bad = [];
  const changed = (at, what) => bad.push({ kind: 'changed', text: `${at}  ${what}` });
  if (lines.slice(-3).join('|') !== '  }|}|') changed(`bun.lock:${lines.length}`, 'the file must end after the packages');
  const hashes = new Map();
  for (const [i, line] of lines.entries()) {
    if (i < head.length || i >= lines.length - 3 || line === '') continue;
    const at = `bun.lock:${i + 1}`;
    const row = rowOf(line, at);
    if (!row) {
      changed(
        at,
        `not a package of the registry as Bun writes it (exact version, empty URL, known fields, sha512): ${line.trim().slice(0, 100)}`,
      );
      continue;
    }
    if (stepsOf(row.key).at(-1) !== row.name) changed(at, `"${row.key}" installs another package, ${row.id}`);
    if (rows.has(row.key)) changed(at, `"${row.key}" is there twice`);
    if ((hashes.get(row.id) ?? row.hash) !== row.hash) changed(at, `${row.id} has two different hashes`);
    hashes.set(row.id, row.hash);
    rows.set(row.key, row);
  }
  // Every package must be asked for, by package.json or by a package that is asked for, and have a version that was asked for.
  const pairs = [];
  const todo = [['', needsOf({ dependencies: { ...pkg.dependencies, ...pkg.devDependencies } })]];
  const used = new Set();
  while (todo.length > 0) {
    const [from, needs] = todo.pop();
    const steps = stepsOf(from);
    const uses = [];
    links.set(from, uses);
    for (const [name, range, isFree] of needs) {
      let depth = steps.length;
      while (depth > 0 && !rows.has([...steps.slice(0, depth), name].join('/'))) depth -= 1;
      const key = [...steps.slice(0, depth), name].join('/');
      const row = rows.get(key);
      const by = from || 'package.json';
      if (!isRange(range))
        changed(row?.at ?? 'bun.lock', `${by} asks for ${name} as \`${range.slice(0, 80)}\`, which is no range of versions`);
      else if (!row && !isFree) bad.push({ kind: 'missing', text: `bun.lock  ${name}, which ${by} needs, is missing` });
      else if (row && !isFree) pairs.push([row.version, range, row, by]);
      if (!row) continue;
      uses.push(key);
      // Bun never adds a package for an optional peer alone, so that is no reason to be there. When there is another one, any version will do.
      if (isFree || used.has(key)) continue;
      used.add(key);
      todo.push([key, needsOf(row.info)]);
    }
  }
  const answers = pairs.length === 0 ? [] : fits(pairs.map(([version, range]) => [version, range]));
  for (const [i, [, range, row, by]] of pairs.entries())
    if (answers[i] !== true) bad.push({ kind: 'missing', text: `${row.at}  ${row.id} is outside the range ${range} of ${by}` });
  for (const row of rows.values()) {
    if (!used.has(row.key)) changed(row.at, `nobody asks for "${row.key}"`);
    const free = (row.info.optionalPeers ?? []).find((name) => !Object.hasOwn(row.info.peerDependencies ?? {}, name));
    if (free !== undefined) changed(row.at, `${row.id}: optionalPeers names ${free}, which is no peer`);
    if (row.info.bundled) {
      row.parent = rows.get(stepsOf(row.key).slice(0, -1).join('/'));
      if (!row.parent) changed(row.at, `${row.id} is marked as bundled, and no package brings it`);
    }
  }
  return { rows, links, bad };
}

// ---- node_modules ----
const manifestAt = (folder) => {
  try {
    return JSON.parse(readFileSync(path.join(folder, 'package.json'), 'utf8'));
  } catch {
    return null;
  }
};
const paths = (commands) => Object.fromEntries(Object.entries(commands).map(([name, file]) => [name, path.posix.normalize(file)]));
const show = (commands) => Object.keys(commands).join(', ') || 'none';
/**
 * node_modules must be what bun.lock says, or every later check judges other code: after a pull that changed the file, after a `bun ci` that stopped half way.
 * The package.json of a package is covered by its hash, so this also finds a command that only bun.lock gives to it, without the registry.
 */
export function installed({ rows, links }, folder = path.join(WEB, 'node_modules')) {
  const bad = [];
  const done = new Set();
  const owners = new Map();
  const todo = [...(links.get('') ?? [])];
  while (todo.length > 0) {
    const row = rows.get(todo.pop());
    if (done.has(row.key) || !allowed('os', row.info.os).includes(process.platform) || !allowed('cpu', row.info.cpu).includes(process.arch))
      continue;
    done.add(row.key);
    todo.push(...links.get(row.key));
    if (row.info.bundled) continue; // it came in the archive of its parent, in the version that the parent chose
    const at = path.join(folder, stepsOf(row.key).join('/node_modules/'));
    const own = manifestAt(at);
    if (own === null && row.info.libc) continue; // for the other libc of Linux
    const says = saysRow(row).commands;
    const has = own === null ? {} : saysPackage(own).commands;
    if (`${own?.name}@${own?.version}` !== row.id)
      bad.push(`node_modules  ${row.key} is ${own ? `${own.name}@${own.version}` : 'missing'}, bun.lock says ${row.id}`);
    else if (!isDeepStrictEqual(paths(says), paths(has)))
      bad.push(`node_modules  ${row.key} has the commands ${show(has)}, bun.lock says ${show(says)}`);
    if (own === null || row.key !== row.name) continue;
    const files = has['*']
      ? Object.fromEntries(readdirSync(path.join(at, has['*'])).map((name) => [name, path.join(has['*'], name)]))
      : has;
    for (const [name, file] of Object.entries(files)) owners.set(name, [...(owners.get(name) ?? []), path.join(row.key, file)]);
  }
  const bin = path.join(folder, '.bin');
  for (const name of existsSync(bin) ? readdirSync(bin).toSorted() : []) {
    const to = path.relative(folder, path.resolve(bin, readlinkSync(path.join(bin, name))));
    if (!owners.get(name)?.includes(to))
      bad.push(`node_modules  .bin/${name} leads to ${to}, and that package has no such command. An older install left it`);
  }
  if (bad.length === 0) return [];
  const hint = `node_modules is not what bun.lock says (${bad.length} of ${done.size} packages). Run in web/: rm -rf node_modules && bun ci`;
  return [hint, ...bad.toSorted()].map((text) => ({ kind: 'missing', text }));
}

// ---- the registry ----
/** One request, three tries. A definite answer (200, 404) comes back, anything else throws after three tries. */
async function ask(url, method = 'GET', limit = 5000) {
  let why;
  for (const pause of [500, 1500, 0]) {
    try {
      const answer = await fetch(url, { method, signal: AbortSignal.timeout(limit) });
      if (answer.status === 404) return null;
      if (answer.ok) return method === 'HEAD' ? Date.parse(answer.headers.get('last-modified')) : await answer.json();
      why = `HTTP ${answer.status}`;
      const after = Number(answer.headers.get('retry-after'));
      if (after > 0) await delay(Math.min(after, 5) * 1000);
    } catch (error) {
      why = error.cause?.code ?? error.name;
    }
    await delay(pause);
  }
  throw new Error(why);
}
const addressOf = (name) => `${REGISTRY}/${name.replace('/', '%2f')}`;
const archiveOf = (name, version) => `${REGISTRY}/${name}/-/${name.split('/').at(-1)}-${version}.tgz`;

/** Null when the bytes are public for 7 days. The date of the file is never earlier than the publish time, so only a young or absent one needs the large document. */
async function young({ id, name, version }, doc, now) {
  const isOld = (date) => now - date >= DAYS * 864e5;
  let date = await ask(doc.dist.tarball.replace(NPM, REGISTRY), 'HEAD');
  if (!isOld(date)) date = Date.parse((await ask(addressOf(name), 'GET', 30_000).catch(() => null))?.time?.[version]) || date;
  if (isOld(date)) return null;
  const days = (now - date) / 864e5;
  return {
    kind: 'young',
    text: `${id} is ${Number.isFinite(days) ? `${days.toFixed(1)} days old` : 'without a date'}, wait until it is ${DAYS}`,
  };
}
/** The hash and every field of the row must be those of the registry. */
async function judge(row, docOf, now) {
  const changed = (what) => ({ kind: 'changed', text: `${row.id} ${what}` });
  const doc = await docOf(row);
  if (!doc) return changed('is not on the registry');
  if (row.hash !== undefined) {
    if (doc.dist.integrity !== row.hash) return changed('has another hash on the registry');
    const [says, has] = [saysRow(row), saysPackage(doc)];
    const part = Object.keys(says).find((x) => !isDeepStrictEqual(says[x], has[x]));
    const short = (x) => JSON.stringify(x[part]).slice(0, 120);
    if (part) return changed(`has other ${part} on the registry: ${short(has)}, bun.lock says ${short(says)}`);
    if (row.parent && !bundledBy(await docOf(row.parent)).includes(row.name))
      return changed(`is marked as bundled, and ${row.parent.id} does not bring it`);
  }
  return young(row, doc, now);
}
/** What this file has accepted once on this machine is not asked again. A change of this file asks for everything once more. */
const markOf = ({ id, hash, raw, parent }) =>
  path.join(SEEN, createHash('sha256').update([OWN, REGISTRY, id, hash, raw, parent?.id].join('\0')).digest('hex'));
const isKnown = (row) => existsSync(markOf(row));
/** `rows` are rows of bun.lock, or `{ id, name, version }` of a package that `bun add` has just chosen: Bun takes the rest of that from the registry itself. */
export async function verify(rows, now = Date.now()) {
  const bad = [];
  const unknown = [];
  const docs = new Map();
  const docOf = async ({ id, name, version }) => {
    if (!docs.has(id)) docs.set(id, ask(`${addressOf(name)}/${version}`));
    const doc = await docs.get(id);
    if (doc && !(doc.dist?.integrity && doc.dist.tarball)) throw new Error('unexpected answer');
    return doc;
  };
  const todo = [...new Map(rows.filter((row) => !isKnown(row)).map((row) => [markOf(row), row])).entries()];
  const asked = todo.length;
  const lane = async () => {
    while (todo.length > 0 && unknown.length < 5) {
      const [mark, row] = todo.shift();
      try {
        const problem = await judge(row, docOf, now);
        if (problem) bad.push({ ...problem, text: `${row.at}  ${problem.text}` });
        else if (row.hash !== undefined) {
          mkdirSync(SEEN, { recursive: true });
          writeFileSync(mark, '');
        }
      } catch (error) {
        unknown.push(`${row.id}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: 24 }, lane));
  if (unknown.length > 0)
    bad.push({
      kind: 'unknown',
      text: `bun.lock  ${todo.length + unknown.length} of ${rows.length} packages could NOT be checked, the registry does not answer (${unknown[0]}). This is not a verdict about them. Connect to the network and run it again. To install only what git and the cache already have: CK_LOCK_OFFLINE=1 bun ci --offline`,
    });
  return { bad, asked };
}

// ---- the three ways in ----
/** Bun names every package that it is about to install, also those that are not in bun.lock yet. */
const sources = (packages) =>
  packages.flatMap(({ name, version, requestedRange, tarball }) => {
    const from = [requestedRange, version, tarball].find((x) => /^(?!https?:)[a-z+]+:/i.test(x)) ?? tarball;
    return tarball === archiveOf(name, version) && !/[:/]/.test(requestedRange)
      ? []
      : [
          {
            kind: 'changed',
            text: `package.json  ${name} would come from \`${from || version}\`. Only packages of ${REGISTRY} under their own name are allowed`,
          },
        ];
  });

export async function check({ offline = false, packages = null, web = WEB } = {}) {
  const at = path.join(web, 'bun.lock');
  if (packages === null && !existsSync(at))
    return { bad: [{ kind: 'missing', text: 'bun.lock  is missing. Take it from git again' }], note: '' };
  const pkg = packages === null ? JSON.parse(readFileSync(path.join(web, 'package.json'), 'utf8')) : undefined;
  const lock = existsSync(at) ? read(readFileSync(at, 'utf8'), pkg) : { rows: new Map(), links: new Map(), bad: [] };
  const rows = [...lock.rows.values()];
  const bad = [...lock.bad, ...sources(packages ?? [])];
  if (packages === null && bad.length === 0) bad.push(...installed(lock, path.join(web, 'node_modules')));
  if (bad.length > 0) return { bad, note: '' };
  const ids = new Set(rows.map(({ id }) => id));
  const added = (packages ?? [])
    .map(({ name, version }) => ({ at: 'package.json', id: `${name}@${version}`, name, version }))
    .filter(({ id }) => !ids.has(id));
  if (offline) {
    const strangers = rows.filter((row) => !isKnown(row)).length;
    const text = (id) => `package.json  ${id} is not in bun.lock, and a new package needs the registry`;
    return {
      bad: added.map(({ id }) => ({ kind: 'unknown', text: text(id) })),
      note: `${rows.length} packages${strangers === 0 ? '' : `, ${strangers} not compared with the registry on this machine yet (gate.mjs 2 does)`}`,
    };
  }
  const { bad: found, asked } = await verify([...rows, ...added]);
  return { bad: found, note: `${rows.length} packages, ${asked} asked at the registry` };
}

/** Bun calls this before it installs. A fatal advisory stops the install, and so does an exception or a missing file. */
export const scanner = {
  version: '1',
  async scan({ packages }) {
    // Bun does not say whether it was called with --offline. The scripts that install from git and the cache alone say it here.
    const { bad } = await check({ packages, offline: process.env.CK_LOCK_OFFLINE === '1' });
    return sum(bad).map((description) => ({ level: 'fatal', package: 'web', url: null, description }));
  },
};

if (import.meta.main) {
  const flags = process.argv.slice(2);
  const odd = flags.find((x) => !['--offline', '--all'].includes(x));
  if (odd !== undefined) {
    console.log(`FAIL: lockfile.mjs knows --offline and --all, not ${odd}`);
    process.exitCode = 2;
  } else {
    const { bad, note } = await check({ offline: flags.includes('--offline') }).catch((error) => ({
      bad: [{ kind: 'changed', text: `bun.lock  ${error.message}` }],
    }));
    for (const line of flags.includes('--all') ? bad.map((x) => x.text) : sum(bad))
      console.log(line.startsWith(' ') ? line : `web/${line}`);
    console.log(
      bad.length === 0 ? `ok bun.lock: ${note}` : `FAIL bun.lock: ${bad.length} problems. All of them: node web/scripts/lockfile.mjs --all`,
    );
    process.exitCode = bad.length === 0 ? 0 : 1;
  }
}
