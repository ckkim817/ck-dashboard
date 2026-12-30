// The static layer of the gate. Node 26, no packages. Run it in web/.
//   node scripts/static.mjs        settings, files, text, the four tools and the rule samples (Tier 0)
//   node scripts/static.mjs loo    removes every rule, option and setting once: somebody has to notice (Tier 2, when the rules change)
//   node scripts/static.mjs base --base <commit>    the samples of that commit with the settings of now (Tier 2)
import { isUtf8 } from 'node:buffer';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { base } from './base.mjs';
import { exitOf } from './busy.mjs';

const ROOTS = ['src', 'check', 'scripts', 'e2e'];
const LINT = ['lint', '--flavor=eslint', '--no-script', '--no-ignore', '-f', 'json'];
const BUN = '1.5.0+9749a871a';
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(BUN_|NODE_|AGENT$|CLAUDECODE$)/.test(name)));

/** Runs a command. A tool that is missing, killed or too slow is a failure: `bun check` can hang (bun#49748). */
const run = (cwd, cmd, args, input = '') =>
  new Promise((done) => {
    const child = spawn(cmd, args, { cwd, env: { ...env, NO_COLOR: '1' }, timeout: 60_000, killSignal: 'SIGKILL' });
    let out = '';
    let err = '';
    child.stdout.on('data', (part) => (out += part));
    child.stderr.on('data', (part) => (err += part));
    child.on('error', (error) => done({ code: -1, out, err: error.message }));
    child.on('close', (code, signal) => done({ code: code ?? -1, out, err: signal ? `${err}\nkilled by ${signal}` : err }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
/** Node has no TOML parser, bun has one. It runs in `/`: a `preload` in web/bunfig.toml would run here too and could hide itself. */
const toml = async (how, input) => {
  const { code, out, err } = await run('/', 'bun', ['-e', `process.stdout.write(${how})`], input);
  if (code !== 0)
    throw new Error(
      `bunfig.toml: ${
        err
          .trim()
          .split('\n')
          .findLast((line) => /error/i.test(line)) ?? err.trim()
      }`,
    );
  return out;
};
const parseToml = async (text) => JSON.parse(await toml('JSON.stringify(Bun.TOML.parse(await Bun.stdin.text()))', text));
const writeToml = async (values) =>
  JSON.parse(await toml('JSON.stringify(JSON.parse(await Bun.stdin.text()).map((x) => Bun.TOML.stringify(x)))', JSON.stringify(values)));

// ---- settings: every value is compared with rules/settings.json, except the entries of six lists ----
const plain = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const differ = (at, is, must, out) => {
  if (isDeepStrictEqual(is, must)) return;
  if (!plain(is) || !plain(must))
    out.push(`${at} is ${JSON.stringify(is) ?? 'missing'}, rules/settings.json says ${JSON.stringify(must) ?? 'nothing'}`);
  else for (const key of new Set([...Object.keys(must), ...Object.keys(is)])) differ(`${at} ${key}`, is[key], must[key], out);
};
/** The samples test every entry of these. Any other rule is compared like a setting: one more option would make it weaker, and no sample would show it. */
const LISTS = [
  'no-restricted-globals',
  'no-restricted-imports',
  'no-restricted-properties',
  'no-restricted-syntax',
  'bun/no-restricted-text',
  'import/no-restricted-paths',
];
const isList = (value) => Array.isArray(value) && value[0] === 'error' && value.length > 1;
const listOf = (value) => {
  if (!isList(value)) return [];
  const { paths = [], patterns = [], zones = [] } = value[1];
  const entries = [...paths, ...patterns, ...zones];
  return entries.length > 0 ? entries : value.slice(1);
};
/** What settings.json keeps of a list rule: that it is an error, and its options. "..." stands for the entries. */
const outline = (rules) =>
  Object.fromEntries(
    Object.entries(rules).map(([rule, value]) => {
      if (!LISTS.includes(rule) || !isList(value)) return [rule, value];
      const inside = plain(value[1]) && Object.values(value[1]).some(Array.isArray) ? Object.entries(value[1]) : null;
      return [rule, ['error', inside ? Object.fromEntries(inside.map(([key, x]) => [key, Array.isArray(x) ? '...' : x])) : '...']];
    }),
  );
const titleOf = ({ files = [] }) => files.join(' ');
/** Every key of every override counts, also one that nobody uses today, and so does their order. */
export const compared = ({ lint: { rules = {}, overrides = [], ...lint } = {}, ...config }) => ({
  ...config,
  lint: {
    ...lint,
    rules: outline(rules),
    overrides: Object.fromEntries(overrides.map((x, i) => [`${i + 1}: ${titleOf(x)}`, { ...x, rules: outline(x.rules ?? {}) }])),
  },
});
/** An override replaces the whole list of a rule, so it repeats the list. These are all the lists in overrides: [files, rule, copy of, what it may leave out]. */
const COPIES = [
  ['check/** e2e/** scripts/**', 'no-restricted-globals', 'every file', (x) => x !== 'Function'],
  ['check/** e2e/** scripts/**', 'no-restricted-properties', 'every file', (x) => !/^(random|sumPrecise)$/.test(x.property)],
  ['check/** e2e/** scripts/**', 'no-restricted-syntax', 'every file', (x) => x.selector !== 'TSTypePredicate'],
  ['check/** e2e/** scripts/**', 'bun/no-restricted-text', 'every file', (x) => x.in?.includes('jsxText') === true],
  ['src/ui/**', 'no-restricted-globals', 'every file', () => false],
  ['src/ui/**', 'no-restricted-imports', 'nothing'],
  ['src/ui/hooks/**', 'no-restricted-imports', 'src/ui/**', (x) => x.importNames?.includes('useState') === true],
  ['src/ui/time.ts', 'no-restricted-globals', 'src/ui/**', (x) => /^(Date|Intl)$/.test(x)],
  [
    'src/ui/Pick.tsx src/ui/inspector/fields.tsx',
    'no-restricted-imports',
    'src/ui/**',
    (x) => x.name === '@base-ui/react/select' || x.importNames?.includes('Select') === true,
  ],
  ['src/core/** src/state/** src/transport/**', 'no-restricted-globals', 'every file', () => false],
  ['src/core/** src/state/** src/transport/**', 'no-restricted-imports', 'nothing'],
  ['src/core/schema.ts', 'no-restricted-imports', 'nothing'],
  ['src/core/ids.ts', 'no-restricted-syntax', 'every file', (x) => x.selector === 'TSTypePredicate'],
  ['src/*.{ts,tsx}', 'no-restricted-imports', 'src/ui/**', (x) => x.regex !== undefined],
  [
    'src/*.{ts,tsx}',
    'no-restricted-syntax',
    'every file',
    (x) => x.selector === 'TSModuleDeclaration' || x.selector.startsWith('Identifier[name=/^(Date|Intl|performance)$/]'),
  ],
];
const copies = ({ rules = {}, overrides = [] }) => {
  const out = [];
  const of = (files) => (files === 'every file' ? rules : overrides.find((x) => titleOf(x) === files)?.rules);
  for (const x of overrides)
    for (const rule of LISTS.filter((y) => y in (x.rules ?? {})))
      if (!isList(x.rules[rule])) out.push(`bunfig.toml: override ${titleOf(x)} switches ${rule} off`);
      else if (!COPIES.some(([a, b]) => a === titleOf(x) && b === rule))
        out.push(
          `bunfig.toml: override ${titleOf(x)}, ${rule} replaces the list of every file. Say in COPIES in scripts/static.mjs what it leaves out`,
        );
  for (const [files, rule, source, leftOut] of COPIES) {
    const own = listOf(of(files)?.[rule]);
    if (own.length === 0) out.push(`bunfig.toml: override ${files} has no ${rule}`);
    const have = new Set(own.map((x) => JSON.stringify(x)));
    for (const x of listOf(of(source)?.[rule]))
      if (!leftOut(x) && !have.has(JSON.stringify(x)))
        out.push(`bunfig.toml: override ${files}, ${rule} lost ${JSON.stringify(x).slice(0, 160)}`);
  }
  return out;
};
/** `el[key]` needs the name as a text, so what is forbidden as a property is forbidden as a text. Both lists hold the same names, and these two. */
const ONLY_TEXT = ['setAttribute', 'dangerouslySetInnerHTML'];
const texts = ({ rules = {} }) => {
  const forbidden = listOf(rules['no-restricted-properties']).filter((x) => !x.object);
  const must = [...forbidden.map((x) => x.property), ...ONLY_TEXT].sort();
  return ['Literal[value', 'TemplateElement[value.cooked'].flatMap((kind) => {
    const entry = listOf(rules['no-restricted-syntax']).find((x) => x.selector?.startsWith(`${kind}=/^(`));
    const is = (/\((.+)\)/.exec(entry?.selector)?.[1] ?? '').split('|').sort();
    return [...must.filter((x) => !is.includes(x)), ...is.filter((x) => !must.includes(x))].map(
      (x) => `bunfig.toml: ${x} is in one of no-restricted-properties and ${kind}..] only`,
    );
  });
};
const read = (web, file) => readFileSync(path.join(web, file), 'utf8');
const codeOf = (text) => text.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('//'));
const EXACT = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
/** What settings.json holds of a file. The lists of packages in package.json change all the time, so knip and `bun ci` look after them. */
const valuesOf = (web, file) => {
  if (!file.endsWith('.json')) return codeOf(read(web, file));
  const { dependencies: _, devDependencies: __, ...rest } = JSON.parse(read(web, file));
  return rest;
};
export const settings = (web, config) => {
  const out = [];
  const must = JSON.parse(read(web, 'rules/settings.json'));
  differ('bunfig.toml:', compared(config), must['bunfig.toml'], out);
  out.push(...copies(config.lint ?? {}), ...texts(config.lint ?? {}));
  const names = readdirSync(web).filter((file) => /^(ts|js)config.*\.json$/.test(file));
  for (const file of new Set([...names, ...Object.keys(must).filter((x) => x !== 'bunfig.toml')])) {
    try {
      differ(`${file}:`, valuesOf(web, file), must[file], out);
    } catch (error) {
      out.push(`${file}: ${error.message}`);
    }
  }
  const { dependencies, devDependencies } = JSON.parse(read(web, 'package.json'));
  for (const [name, version] of Object.entries({ ...dependencies, ...devDependencies }))
    if (!EXACT.test(version))
      out.push(`package.json: ${name} is ${version}. The rules know a package by its own name, at one exact version`);
  for (const file of ['eslint-suppressions.json', '.knip-suppressions.json'])
    if (existsSync(path.join(web, file))) out.push(`${file}: hides errors`);
  return out;
};

// ---- files and text: what the tools skip without a word ----
const SKIP = /^(node_modules|dist|\.cache|bun\.lock)$/;
const SETS_UP = /^((ts|js)config.*\.json|package\.json|bunfig\.toml|node_modules|\..+)$/;
const POINTS = [0x2013, 0x2014, 0x2015, 0xb7, 0x2022, 0x2219, 0x22c5, 0x2027, 0x30fb, 0x318d, 0xff65];
const LITERAL = new RegExp(`[${String.fromCodePoint(...POINTS)}]`, 'u');
/** How a language writes one of them by its number. Another language may use the same letters for something else: `/\\b7/` is no escape in a .md file. */
const hex = POINTS.map((n) => n.toString(16));
const six = hex.map((x) => x.padStart(6, '0')).join('|');
const ENTITY = `&#x0*(${hex.join('|')})(?![0-9a-f])|&#0*(${POINTS.join('|')})(?![0-9])|&middot|&(mdash|ndash|horbar|centerdot|bull|bullet|sdot);`;
const WRITTEN = {
  '.css': `\\\\(0*(${hex.join('|')})(?![0-9a-f])|${six})`,
  '.json': `(?<!\\\\)(\\\\\\\\)*\\\\u(${hex.map((x) => x.padStart(4, '0')).join('|')})`,
  '.html': ENTITY,
  '.svg': ENTITY,
  '.md': ENTITY,
};
const written = Object.fromEntries(Object.entries(WRITTEN).map(([type, pattern]) => [type, new RegExp(pattern, 'iu')]));
/** `bun fmt` obeys this comment. A .md file may talk about it. */
const UNFORMATTED = { '.css': /prettier-ignore/, '.html': /prettier-ignore/, '.svg': /prettier-ignore/, '.md': /<!--\s*prettier-ignore/ };
/** The lines of a text file, without the code in a .md file: that is shown as it stands. Null for a picture or a font. */
const linesOf = (file) => {
  const bytes = readFileSync(file);
  const isText = /\.([cm]?[jt]sx?|css|html|svg|json|md|toml|txt)$/.test(file) || (!bytes.includes(0) && isUtf8(bytes));
  return isText ? bytes.toString('utf8').split('\n') : null;
};
const prose = (lines) => {
  let fence = false;
  return lines.map((line) => {
    const edge = /^\s*(```|~~~)/.test(line);
    if (edge) fence = !fence;
    return edge || fence ? '' : line.replaceAll(/(`+)(?!`).+?(?<!`)\1(?!`)/g, '');
  });
};
const walk = function* (dir, at = '') {
  for (const entry of readdirSync(path.join(dir, at), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const file = path.posix.join(at, entry.name);
    if ((at === '' && SKIP.test(entry.name)) || entry.name === '.DS_Store') continue;
    yield { file, entry };
    if (entry.isDirectory()) yield* walk(dir, file);
  }
};
/** Why a code file may not be here. The rules and the types of a layer hold for its folder, and tsc believes a .d.ts without a look at the code. */
const misplaced = (file, starts, declared) => {
  if (declared.includes(file)) return null;
  if (!/\.(tsx?|mjs)$/.test(file)) return 'the rules and knip.json name only .ts, .tsx and .mjs';
  if (!file.startsWith('src/')) return null;
  if (file.endsWith('.d.ts')) return 'nobody checks what a .d.ts says. rules/settings.json holds the only ones';
  if (file.endsWith('.mjs')) return 'nobody checks its types. Write .ts or .tsx';
  if (/^src\/(core|state|transport|ui)\//.test(file) || starts.includes(file)) return null;
  return 'belongs to no layer. tsconfig.main.json and knip.json name the scripts that start the page';
};
export const files = (web) => {
  const out = [];
  const code = [];
  const starts = JSON.parse(read(web, 'tsconfig.main.json')).include ?? [];
  const declared = Object.keys(JSON.parse(read(web, 'rules/settings.json')));
  for (const { file, entry } of walk(web)) {
    const [root, ...inside] = file.split('/');
    const isCode = entry.isFile() && /\.[cm]?[jt]sx?$/.test(file);
    const why = isCode && ROOTS.includes(root) ? misplaced(file, starts, declared) : null;
    if (why) out.push(`${file}: ${why}`);
    if (entry.isSymbolicLink()) out.push(`${file}: a link. The rules follow the path, not the file behind it`);
    else if (ROOTS.includes(root) && inside.length > 0 && SETS_UP.test(entry.name))
      out.push(`${file}: settings and packages lie in web/ only`);
    else if (isCode && ROOTS.includes(root)) code.push(file);
    else if (isCode && !file.startsWith('rules/samples/') && !declared.includes(file))
      out.push(`${file}: no rule reads code outside of ${ROOTS.join('/, ')}/`);
    if (!entry.isFile() || root === 'licenses') continue;
    const type = path.extname(file);
    const lines = linesOf(path.join(web, file)) ?? [];
    const spoken = type === '.md' ? prose(lines) : lines;
    for (const [i, line] of lines.entries()) {
      if (LITERAL.test(line) || written[type]?.test(spoken[i])) out.push(`${file}:${i + 1} use a comma, a colon or parentheses`);
      if (UNFORMATTED[type]?.test(spoken[i])) out.push(`${file}:${i + 1} rules are not switched off`);
    }
  }
  return { out, code };
};

// ---- lint and samples ----
/**
 * One overload of a timer is @deprecated, and Bun 1.5.0 reports `ReturnType<typeof setTimeout>` for it too. That asks for a type: nobody calls
 * the timer there or passes it on. What comes next has to end the operand, and a line ends where JavaScript says so, as Bun counts them.
 */
const asksForType = ({ filePath }, { ruleId, line, column }) => {
  if (ruleId !== '@typescript-eslint/no-deprecated') return false;
  const lines = readFileSync(filePath, 'utf8').split(/\r\n|[\n\r\u2028\u2029]/);
  const [here, ...below] = lines.slice(line - 1);
  const next = [here.slice(column - 1), ...below].join('\n');
  return /\btypeof (\w+\.)*$/.test(here.slice(0, column - 1)) && /^set(Timeout|Interval)\s*[>;,)\]}|&=:{]/.test(next);
};
const lint = async (web, types = ['--type-check']) => {
  const { code, out, err } = await run(web, 'bun', [...LINT, ...types, ...ROOTS]);
  try {
    const all = JSON.parse(out);
    const home = realpathSync(web); // /tmp is a link on a Mac, and a folder in src/ may be called web/ too
    const file = (x) => path.relative(home, realpathSync(x.filePath));
    const said = all.flatMap((x) => x.messages.map((m) => ({ x, m })));
    const kept = said.filter(({ x, m }) => !asksForType(x, m));
    return {
      code: code === 1 && said.length > 0 && kept.length === 0 ? 0 : code,
      files: all.map(file).sort(),
      list: kept.map(({ x, m }) => ({ file: file(x), line: m.line, rule: m.ruleId ?? 'parse', severity: m.severity, message: m.message })),
    };
  } catch {
    return { code, files: [], list: [], error: `bun lint: exit ${code} ${err.trim().split('\n').slice(0, 4).join(' ')}` };
  }
};
/**
 * rules/samples/ as a web/ of its own, next to a stub of harness/. A link to node_modules would switch `import/no-restricted-paths` off
 * without a word, so the packages are installed there (0.2 s, no network). The copy for Tier 0 stays in .cache/ until bun.lock changes.
 */
const install = async (web, config, home) => {
  const { scanner: _, ...security } = config.install?.security ?? {};
  mkdirSync(path.join(home, 'harness/lib'), { recursive: true });
  mkdirSync(path.join(home, 'web'));
  writeFileSync(path.join(home, 'harness/lib/dag.mjs'), 'export const isReady = () => true;\n');
  for (const file of ['package.json', 'bun.lock']) cpSync(path.join(web, file), path.join(home, 'web', file));
  writeFileSync(path.join(home, 'web/bunfig.toml'), (await writeToml([{ install: { ...config.install, security } }]))[0]);
  const { code, err } = await run(path.join(home, 'web'), 'bun', ['ci', '--offline']);
  if (code !== 0) throw new Error(`samples: bun ci --offline failed. Run \`bun ci\` in web/ once. ${err.trim().split('\n').at(-1)}`);
  return home;
};
const sampleHome = async (web, config) => {
  const key = createHash('sha256').update(read(web, 'bun.lock')).update(read(web, 'package.json')).digest('hex').slice(0, 12);
  const home = path.join(web, '.cache', `samples-${key}`);
  if (existsSync(home)) return home;
  mkdirSync(path.dirname(home), { recursive: true });
  const fresh = await install(web, config, mkdtempSync(path.join(web, '.cache/new-samples-')));
  try {
    renameSync(fresh, home);
  } catch {
    rmSync(fresh, { recursive: true, force: true }); // another gate was faster
  }
  return home;
};
/** What TypeScript's own library says too loosely, written again: for every project, for those with a DOM, and for ui/. */
const LIBRARY = ['rules/library.d.ts', 'rules/library-dom.d.ts', 'rules/library-ui.d.ts'];
/** Puts the samples in. A file that is already right is left alone, so that two gates can run at once. */
const fill = (web, home, bunfig, from = web) => {
  const to = path.join(home, 'web');
  const point = (_, hexadecimal) => String.fromCodePoint(Number.parseInt(hexadecimal, 16));
  const want = new Map([['bunfig.toml', bunfig]]);
  for (const file of ['package.json', 'bun.lock', 'tsconfig.base.json', 'rules/no-suppressions.json', ...LIBRARY])
    want.set(file, read(web, file));
  for (const { file, entry } of walk(path.join(from, 'rules/samples')))
    if (entry.isFile()) want.set(file, read(from, `rules/samples/${file}`).replaceAll(/%([0-9A-F]{4})%/g, point));
  for (const { file, entry } of walk(to)) if (entry.isFile() && !want.has(file)) rmSync(path.join(to, file));
  for (const [file, text] of want) {
    if (existsSync(path.join(to, file)) && read(to, file) === text) continue;
    mkdirSync(path.dirname(path.join(to, file)), { recursive: true });
    writeFileSync(path.join(to, file), text);
  }
  return to;
};
const marks = (web) =>
  [...walk(path.join(web, 'rules/samples'))]
    .filter(({ entry }) => entry.isFile())
    .flatMap(({ file }) =>
      read(web, `rules/samples/${file}`)
        .split('\n')
        .flatMap((line, i) =>
          (/expect: (.+?)(?: \*\/\})?$/.exec(line)?.[1] ?? '')
            .split(', ')
            .filter(Boolean)
            .map((rule) => `${file}:${i + 1} ${rule}`),
        ),
    )
    .sort();
const reports = (list) => list.map((d) => `${d.file}:${d.line} ${d.rule}${d.severity === 2 ? '' : ' (warning)'}`).sort();
const minus = (a, b) => {
  const rest = [...b];
  return a.filter((x) => !rest.includes(x) || (rest.splice(rest.indexOf(x), 1), false));
};
export const samples = async (web, config, text) => {
  const { list, error } = await lint(fill(web, await sampleHome(web, config), text));
  if (error) return { out: [`rules/samples: ${error}`], count: 0, lines: 0 };
  const must = marks(web);
  const is = reports(list);
  const out = [
    ...minus(must, is).map((x) => `rules/samples/${x} is not reported any more`),
    ...minus(is, must).map((x) => `rules/samples/${x} is a false alarm`),
  ];
  return { out, count: must.length, lines: new Set(must.map((x) => x.split(' ')[0])).size };
};

// ---- Tier 0 ----
const TOOLS = {
  'bun check -b -i --no-script': ['bun', ['check', '-b', '-i', '--no-script']],
  'bun fmt --check --no-script': ['bun', ['fmt', '--check', '--no-script', ...ROOTS]],
  'knip-bun': ['node_modules/.bin/knip-bun', ['-c', 'knip.json', '--no-suppressions', '--no-gitignore', '--treat-config-hints-as-errors']],
};
export const check = async (web) => {
  const text = read(web, 'bunfig.toml');
  const [config, revision] = await Promise.all([parseToml(text), run(web, 'bun', ['--revision'])]);
  const { out: skipped, code } = files(web);
  const [found, sampled, ...tools] = await Promise.all([
    lint(web),
    samples(web, config, text).catch((error) => ({ out: [error.message], count: 0, lines: 0 })),
    ...Object.entries(TOOLS).map(async ([name, [cmd, args]]) => ({ name, ...(await run(web, cmd, args)) })),
  ]);
  const out = [...settings(web, config), ...skipped];
  if (revision.out.trim() !== BUN) out.push(`bun: this is ${revision.out.trim() || 'missing'}, the rules were checked with ${BUN}`);
  if (found.error) out.push(found.error);
  else if (found.code !== 0 && found.list.length === 0) out.push(`bun lint: exit ${found.code} without a report`);
  else
    for (const file of [
      ...minus(code, found.files).map((x) => `${x}: bun lint did not read it`),
      ...minus(found.files, code).map((x) => `${x}: bun lint read it, the gate did not`),
    ])
      out.push(file);
  out.push(...found.list.map((d) => `${d.file}:${d.line} ${d.message.split('\n')[0]} ${d.rule}`));
  for (const { name, code: exit, out: said, err } of tools)
    if (exit !== 0) out.push(`${name}: exit ${exit}\n${`${said}\n${err}`.trim().replaceAll(/^/gm, '  ')}`);
  out.push(...sampled.out);
  return { out, note: `${code.length} files, ${sampled.count} expected reports on ${sampled.lines} sample lines` };
};

// ---- leave one out ----
const label = (x) =>
  typeof x === 'string'
    ? x
    : (x.selector ??
      x.pattern ??
      x.regex ??
      [x.object, x.property, x.type, x.name, x.package, x.target, x.from].flat().filter(Boolean).join(' '));
/** `[ab]` gives [a, `[b]`] and [b, `[a]`]. A range is one member; `[^..]` stays whole, because one member less forbids more. */
const members = function* (text, from, to) {
  const all = text.slice(from, to).match(/(\\u[\da-f]{4}|\\x[\da-f]{2}|\\?.)(-(\\u[\da-f]{4}|\\x[\da-f]{2}|\\?.))?/gs);
  if (all[0] === '^' || all.length === 1) return;
  for (const [i, x] of all.entries()) yield [x, text.slice(0, from) + all.toSpliced(i, 1).join('') + text.slice(to)];
};
/** `a(b|c)d` gives [b, `a(c)d`] and [c, `a(b)d`]. The list `:is(A, B)` of a selector is cut the same way. */
export const branches = function* (text) {
  const groups = [];
  const open = [{ from: 0, cuts: [] }];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\') i++;
    else if (text[i] === '[' && !/^\[[\w.]+(!?=|[<>])/.test(text.slice(i))) {
      const from = i + 1;
      while (text[++i] !== ']') i += text[i] === '\\' ? 1 : 0;
      yield* members(text, from, i);
    } else if (text[i] === '(') open.push({ from: i + 1 + (/^\?(<?[=!]|:)/.exec(text.slice(i + 1))?.[0].length ?? 0), cuts: [] });
    else if (text[i] === ')') groups.push({ ...open.pop(), to: i });
    else if (text[i] === '|') open.at(-1).cuts.push([i, i + 1]);
    else if (text.startsWith(', ', i)) open.at(-1).cuts.push([i, i + 2]);
  }
  groups.push({ ...open[0], to: text.length });
  for (const { from, to, cuts } of groups.filter((x) => x.cuts.length > 0)) {
    const edges = [[from, from], ...cuts, [to, to]];
    for (const [i, [start, after]] of edges.slice(0, -1).entries()) {
      const [end, next] = edges[i + 1];
      yield [text.slice(after, end), i === 0 ? text.slice(0, from) + text.slice(next) : text.slice(0, start) + text.slice(end)];
    }
  }
};
/** Every way to take one thing out of a rule: an entry of a list, an option, a branch of a regular expression. */
export const weaker = function* (value, at) {
  // The number tells equal branches of one pattern apart.
  if (typeof value === 'string')
    for (const [i, [branch, rest]] of [...branches(value)].entries()) yield [`${at} without ${branch} (${i + 1})`, rest];
  else if (Array.isArray(value))
    for (const [i, x] of value.entries()) {
      if (x === 'error') continue;
      const name = `${at} > ${label(x)}`;
      yield [name, value.toSpliced(i, 1)];
      for (const [what, rest] of weaker(x, name)) yield [what, value.with(i, rest)];
    }
  else
    for (const [key, x] of Object.entries(value)) {
      if (key === 'message') continue;
      if (typeof x === 'boolean' || x === 'never') yield [`${at} ${key}`, without(value, [key])];
      else for (const [what, rest] of weaker(x, at)) yield [what, { ...value, [key]: rest }];
    }
};
const leaves = (value, at = []) => (plain(value) ? Object.entries(value).flatMap(([key, x]) => leaves(x, [...at, key])) : [at]);
const without = (value, at) => {
  const copy = structuredClone(value);
  delete at.slice(0, -1).reduce((x, key) => x[key], copy)[at.at(-1)];
  return copy;
};
/** Every weaker configuration: the rule, what is gone, the rest. A part that several lists repeat goes from one list, and from all of them at once. */
const weakerConfigs = (config) => {
  const out = [];
  const spots = [{ files: ['every file'], rules: config.lint.rules }, ...config.lint.overrides];
  const change = (rule, what, edits) => {
    const copy = structuredClone(config);
    for (const [i, value] of edits) {
      const rules = i === 0 ? copy.lint.rules : copy.lint.overrides[i - 1].rules;
      if (value === undefined) delete rules[rule];
      else rules[rule] = value;
    }
    out.push({ rule, what, changed: copy });
  };
  const everywhere = new Map();
  for (const [i, { files, rules }] of spots.entries())
    for (const [rule, value] of Object.entries(rules)) {
      if (value === 'off' && i === 0) continue; // bun would run it: no sample shows that, settings.json does
      change(rule, `${files.join(' ')}: the rule`, [[i, undefined]]);
      if (!Array.isArray(value)) continue;
      for (const [what, rest] of weaker(value, '')) {
        if (!everywhere.has(rule + what)) everywhere.set(rule + what, { rule, what, edits: [] });
        everywhere.get(rule + what).edits.push([i, rest]);
      }
    }
  for (const { rule, what, edits } of everywhere.values()) {
    change(rule, `everywhere: ${what}`, edits);
    if (edits.length > 1) for (const edit of edits) change(rule, `${spots[edit[0]].files.join(' ')}: ${what}`, [edit]);
  }
  return out;
};
/** The file without one of its lines. A `@deprecated` goes with the line below it, and alone too. */
const declarations = (file, text) => {
  const lines = text.split('\n');
  return lines.flatMap((line, i) => {
    if (!/^ {2}(function|\/\*\*)|^ {4}( {2})?[^\s}].*[^{]$/.test(line)) return [];
    const from = lines[i - 1].includes('@deprecated') ? i - 1 : i;
    return [{ rule: file, what: line.trim(), library: lines.toSpliced(from, i - from + 1).join('\n') }];
  });
};
const TYPED = /^(@typescript-eslint\/|bun\/no-cast)/;
const last = (rule) => rule.split('/').at(-1);
/** The configuration with one rule. Rules do not depend on each other, and most of them run without types. */
const only = (config, rule) => {
  const pick = (rules) => (rule in rules ? { [rule]: rules[rule] } : {});
  const { rules, overrides, ...rest } = config.lint;
  return {
    lint: {
      ...rest,
      typeCheck: TYPED.test(rule),
      rules: pick(rules),
      overrides: overrides.map((x) => ({ files: x.files, rules: pick(x.rules) })),
    },
  };
};
/** Bun runs some rules although every category is off. Nobody checked those for false alarms, and an update may add one. */
const unnamed = async (web, { lint: { rules, overrides } }) => {
  const named = [rules, ...overrides.map((x) => x.rules)].flatMap((x) => Object.keys(x).filter((rule) => x[rule] !== 'off'));
  const known = new Set(named.map(last));
  const kinds = [
    'src/main.tsx',
    'src/core/ids.ts',
    'src/core/schema.ts',
    'src/ui/a.tsx',
    'src/ui/hooks/a.ts',
    'check/a.test.ts',
    'scripts/a.mjs',
  ];
  const found = await Promise.all(
    kinds.map(async (file) => {
      const { out, err } = await run(web, 'bun', ['lint', '--flavor=eslint', '--no-script', '--print-config', file]);
      if (!out.startsWith('{')) return [`loo: bun lint --print-config ${file}: ${err.trim().split('\n')[0]}`];
      const on = Object.entries(JSON.parse(out).rules).filter(([, value]) => ![0, 'off'].includes([value].flat()[0]));
      return on
        .filter(([rule]) => !known.has(last(rule)))
        .map(([rule]) => `loo: ${rule} runs in ${file}, and bunfig.toml does not name it`);
    }),
  );
  return found.flat();
};
const loo = async (web, workers = 6) => {
  const config = await parseToml(read(web, 'bunfig.toml'));
  const list = weakerConfigs(config);
  // The comparison sees a part that is gone from one of two equal lists. Everything else has to show in the samples.
  const unseen = list.filter(({ changed }) => copies(changed.lint).length + texts(changed.lint).length === 0);
  const names = [...new Set(list.map(({ rule }) => rule))];
  const library = LIBRARY.flatMap((file) => declarations(file, read(web, file)));
  const runs = [...names.map((rule) => ({ rule, what: '', changed: config })), ...unseen, ...library];
  const configs = await writeToml(runs.map(({ rule, changed }) => (changed ? only(changed, rule) : { lint: config.lint })));
  const all = marks(web);
  const out = await unnamed(web, config);
  const free = await Promise.all(
    Array.from({ length: workers }, () => install(web, config, mkdtempSync(path.join(tmpdir(), 'ck-samples-')))),
  );
  let next = 0;
  await Promise.all(
    free.map(async (home) => {
      const to = fill(web, home, '');
      while (next < runs.length) {
        const i = next++;
        const { rule, what, library: text } = runs[i];
        writeFileSync(path.join(to, 'bunfig.toml'), configs[i]);
        if (text !== undefined) for (const file of LIBRARY) writeFileSync(path.join(to, file), file === rule ? text : read(web, file));
        const { list: got, error } = await lint(to, text !== undefined || TYPED.test(rule) ? ['--type-check'] : []);
        const mine = (x) => text !== undefined || last(x.split(' ')[1]) === last(rule);
        const equal = reports(got).filter(mine).join('\n') === all.filter(mine).join('\n');
        if (error) out.push(`loo: ${rule} ${what} is no valid configuration: ${error}`);
        else if (what === '' && !equal) out.push(`loo: ${rule} alone does not report what the samples expect`);
        else if (what !== '' && equal) out.push(`loo: nobody notices when this is gone: ${rule}, ${what}`);
      }
      rmSync(home, { recursive: true, force: true });
    }),
  );
  // A setting is compared, so it is enough to ask the comparison. A JSON file is changed in a copy.
  const { rules: _, overrides: __, ...lintOnly } = config.lint;
  const keys = leaves({ ...config, lint: lintOnly });
  for (const at of keys)
    if (settings(web, without(config, at)).length === 0) out.push(`loo: nobody notices when this is gone: bunfig.toml ${at.join('.')}`);
  const home = mkdtempSync(path.join(tmpdir(), 'ck-settings-'));
  const json = readdirSync(web).filter((x) => x.endsWith('.json'));
  const compared = Object.keys(JSON.parse(read(web, 'rules/settings.json'))).filter((x) => x !== 'bunfig.toml');
  for (const file of new Set([...json, ...compared, 'rules/settings.json']))
    cpSync(path.join(web, file), path.join(home, file), { recursive: true });
  let values = keys.length;
  for (const file of json.filter((x) => /^(tsconfig.*|knip|package)\.json$/.test(x))) {
    const text = read(web, file);
    for (const at of leaves(valuesOf(web, file))) {
      writeFileSync(path.join(home, file), JSON.stringify(without(JSON.parse(text), at)));
      if (settings(home, config).length === 0) out.push(`loo: nobody notices when this is gone: ${file} ${at.join('.')}`);
      values++;
    }
    writeFileSync(path.join(home, file), text);
  }
  rmSync(home, { recursive: true, force: true });
  const byComparison = list.length - unseen.length;
  return {
    out,
    note: `${list.length} parts of ${names.length} rules (${unseen.length} seen by the samples, ${byComparison} by the comparison), ${library.length} lines of rules/library*.d.ts and ${values} settings, each removed once`,
  };
};

/**
 * The samples of another commit with the settings of now. Whoever takes away a rule together with its samples is noticed only here.
 * What is no longer reported has to stand in the samples of now, in the same folder and without that rule: then somebody has said that it is good code.
 */
const oldSamples = async (web, commit) => {
  const old = base(commit);
  const short = commit.slice(0, 7);
  if (old === null) return { out: [], note: `${short} has no web/, so it has no samples` };
  const from = path.join(old, 'web');
  // Not in .cache/, where Tier 0 may use its own copy at the same moment.
  const temp = mkdtempSync(path.join(tmpdir(), 'ck-samples-'));
  let said;
  try {
    const toml = read(web, 'bunfig.toml');
    said = await lint(fill(web, await install(web, await parseToml(toml), temp), toml, from));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
  if (said.error) return { out: [`rules/samples of ${short}: ${said.error}`], note: 'stopped' };
  const codeOf = (line) => line.replace(/\s*(\{\/\*|\/\/) expect: .*$/, '').trim();
  const now = new Map();
  for (const { file, entry } of walk(path.join(web, 'rules/samples')))
    if (entry.isFile())
      for (const line of read(web, `rules/samples/${file}`).split('\n')) {
        const key = `${path.dirname(file)} ${codeOf(line)}`;
        now.set(key, [...(now.get(key) ?? []), (/expect: (.+?)(?: \*\/\})?$/.exec(line)?.[1] ?? '').split(', ')]);
      }
  const must = marks(from);
  const gone = minus(must, reports(said.list)).filter((mark) => {
    const [, file, line, rule] = /^(.*):(\d+) (.*)$/.exec(mark);
    const code = codeOf(read(from, `rules/samples/${file}`).split('\n')[line - 1]);
    return !(now.get(`${path.dirname(file)} ${code}`) ?? []).some((rules) => !rules.includes(rule));
  });
  return {
    out: gone.map((mark) => `rules/samples/${mark} was reported in ${short}, and nobody notices it now`),
    note: `${must.length} reports of ${short} are still there`,
  };
};

/** The commit in `--base <commit>`, or null when the command does not say one, or says something else too. */
const commitIn = (args) => {
  try {
    return parseArgs({ args, options: { base: { type: 'string' } } }).values.base || null;
  } catch {
    return null;
  }
};

if (import.meta.main) {
  const began = performance.now();
  const [, , name, ...words] = process.argv;
  const commit = name === 'base' ? commitIn(words) : undefined;
  if (commit === null) {
    console.log('FAIL: say one commit to compare with, and nothing else: node scripts/static.mjs base --base <commit>');
    process.exit(2);
  }
  const part = { loo, base: (web) => oldSamples(web, commit) }[name] ?? check;
  let failure = null;
  const { out, note } = await part(process.cwd()).catch((error) => {
    failure = error;
    return { out: [error.message], note: 'stopped' };
  });
  if (out.length > 0) console.log(out.join('\n'));
  console.log(`${out.length === 0 ? 'ok' : `FAIL ${out.length}`}: ${note}, ${((performance.now() - began) / 1000).toFixed(2)} s`);
  process.exitCode = failure ? exitOf(failure) : out.length === 0 ? 0 : 1;
}
