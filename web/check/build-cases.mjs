// What scripts/build.mjs builds, what it refuses, and whether the bytes are the same everywhere. Every case is a real build in a copy of the repository.
//   slot-lock --pool cpu -- node web/check/build-cases.mjs [--only <word>]
// One line per case that is wrong. The last line is `ok <number> cases, 0 wrong`. The copies of index.html are in e2e/faults.mjs.
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, globSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { addressesOf, wrongAddresses } from '../scripts/build.mjs';
import { edit, env, makeLab, run, write } from './lab.mjs';

const { only = '' } = parseArgs({ options: { only: { type: 'string' } } }).values;
/** [name, () => what is wrong or null] and, for a build, [name, (at) => the same]: `at` is a repository of its own with a page in web/dist. */
const CASES = { spelling: [], build: [] };

// ---- how an address can be written in app.css ----
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FONT = 'data:font/woff2;base64,d09GMgABAAAA';
const FILES = ['app.css', 'fonts/demo.woff2', 'demo.svg'];
const face = (src, name = '@font-face') => `${name} { font-family: demo; src: ${src}; }\nbody { font-family: demo, serif; }`;
/** A font face with another declaration in front of `src`. */
const after = (before, src = PNG) => face(`url("${src}")`, '@font-face').replace('src:', () => `${before} src:`);
const back = (value) => `body { background: ${value}; }`;
/** The server's rules block these in the page, or the file is not there. The last two of them Chromium ignores without a word. */
const WRONG = {
  'a font as text': face(`url(${FONT})`),
  'a font, a space before data:': face(`url( ${FONT})`),
  'a font, DATA:': face(`url("${FONT.replace('data', 'DATA')}")`),
  'a font, quoted, spaces outside': face(`url( "${FONT}" )`),
  'a font without a type': face('url("data:;base64,d09GMgABAAAA")'),
  'a font, URL(': face(`URL(${FONT})`),
  'a font, an escape in data:': face(String.raw`url(\64 ata:font/woff2;base64,d09GMgABAAAA)`),
  'a font, six digits of an escape': face(String.raw`url("\000064ata:font/woff2;base64,d09GMgABAAAA")`),
  'a font, an escape in url(': face(String.raw`u\72l(${FONT})`),
  'a font, a line break inside data:': face('url("da\\\nta:font/woff2;base64,d09GMgABAAAA")'),
  'a font, a tab inside data:': face('url("da\tta:font/woff2;base64,d09GMgABAAAA")'),
  'a font, a space inside the quotes': face(`url(" ${FONT}")`),
  'a font that is called a picture': face(`url(${PNG})`),
  'a font, application/font-woff2': face('url(data:application/font-woff2;base64,d09GMgABAAAA)'),
  'a font in @media': `@media all { ${face(`url("${FONT}")`)} }`,
  'a font, an escape in @font-face': face(`url(${PNG})`, String.raw`@\66ont-face`),
  'a font after a comment': face(`/* ; } */ url(${FONT})`),
  'a font, second in the list': face(`url(/fonts/none.woff2), url("${FONT}")`),
  'a font of another server': face('url(https://example.invalid/f.woff2)'),
  'a font of another server, //': face('url(//example.invalid/f.woff2)'),
  'a font of another server, two backslashes': face(String.raw`url("\\\\example.invalid\\f.woff2")`),
  'a font that is not there': face('url(/fonts/none.woff2)'),
  'a picture of another server': back('url(https://example.invalid/a.png)'),
  'a picture of another server in image-set()': back('image-set("https://example.invalid/a.png" 1x)'),
  'a picture of another server in a variable': `:root { --a: url(https://example.invalid/a.png); }\n${back('var(--a)')}`,
  'a picture that is not there': back('url(none.png)'),
  '@import of another server': `@import url("https://example.invalid/x.css");\n${back('red')}`,
  '@import, only a string': `@import "https://example.invalid/x.css";\n${back('red')}`,
  // An at-word in a value is no rule, and a `}` inside of `(` or `[` ends no block.
  'a font, @x in local()': face(`local(none @x), url("${PNG}")`),
  'a font, @x in tech()': face(`url(/fonts/demo.woff2) tech(@x), url("${PNG}")`),
  'a font, @x in format()': face(`url(/fonts/demo.woff2) format(@x), url("${PNG}")`),
  'a font, @x as a source': face(`@x, url("${PNG}")`),
  'a font, } in a function of another value': after('--a: foo(});'),
  'a font, } in ( )': after('--a: (});'),
  'a font, } in [ ]': after('x: [}];'),
  'a font, } in ( ), in @media': `@media all { ${after('x: (});')} }`,
  'a font, } in [ ] in a function': after('--a: calc([}]);'),
  'a font, } in ( ) in a block': after('--a: {(})};'),
  'a font, a bracket that does not fit': after('--a: (]});'),
  'a font in src()': face(`src("${FONT}")`),
  'a font as a background': back(`url(${FONT})`),
};
const FINE = {
  'a font as a file': face('url(/fonts/demo.woff2) format("woff2")'),
  'a font as a file, relative, with a query': face("url('./fonts/demo.woff2?a#iefix')"),
  'a font of the computer': face('local("Arial")'),
  'a picture as text': back(`url(${PNG})`),
  'a picture as text, capital letters': back(`URL( "${PNG.replace('data:image/png', 'DATA:IMAGE/PNG')}" )`),
  'a picture as text, svg': back(`url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E")`),
  'a picture as text after a font face with a } in ( )': `${after('x: (});', '/fonts/demo.woff2')}\n${back(`url("${PNG}")`)}`,
  'a picture as text beside @x and a } in ( )': `body { --a: foo(@x }); background: url("${PNG}"); }`,
  'a picture as text, @media without a space': `@media(min-width:1px){body{background:url("${PNG}")}}`,
  'a picture as a file': back('url(/demo.svg)'),
  'a part of the page': 'body { mask: url(#m); filter: url("#f"); }',
  'words, not an address': `body::before { content: "url(${FONT})"; }`,
  'a comment, not an address': `/* url(${FONT}) @import "https://example.invalid/x.css"; */ ${back('red')}`,
  '@charset and @layer': `@charset "utf-8";\n@layer a, b;\n${back('red')}`,
};
for (const [name, css] of Object.entries(WRONG))
  CASES.spelling.push([name, () => (wrongAddresses(css, FILES).length > 0 ? null : 'nobody refuses it')]);
for (const [name, css] of Object.entries(FINE)) CASES.spelling.push([name, () => wrongAddresses(css, FILES).join('\n') || null]);

// ---- whole builds ----
const lab = makeLab();
const build = (at, args = [], more = {}) => run(at, 'node', ['web/scripts/build.mjs', ...args], { more });
const swap = (at, file, from, to) => edit(at, file, (text) => text.replace(from, () => to));
const dist = (at) => path.join(at, 'web/dist');
const textOf = (at, file) => readFileSync(path.join(at, file), 'utf8');
/** `diff -r` of two pages: null, or what it says. */
const differs = async (one, other) => {
  const { code, text } = await run(lab.root, 'diff', ['-r', one, other]);
  return code === 0 ? null : text.slice(0, 400);
};
const passes = ({ code, text }, last) => (code === 0 && last.test(text) ? null : `exit ${code}: ${text}`);
/** Exit 1 with a line for each of `causes`, and the page from before stays as it is. */
const refuses = async (at, causes, args = [], more = {}) => {
  const { code, text } = await build(at, args, more);
  const lost = causes.filter((cause) => !cause.test(text));
  if (code !== 1 || lost.length > 0) return `exit ${code}, and it does not say ${lost.join(' ')}:\n${text}`;
  return await differs(seed, dist(at));
};
const define = (name, ask) => CASES.build.push([name, ask]);

const first = lab.clone('first');
const begun = await build(first);
if (begun.code !== 0) throw new Error(begun.text);
/** The page as it has to be. */
const seed = path.join(lab.root, 'page');
cpSync(dist(first), seed, { recursive: true });
const WRITTEN = /^ok, web\/dist is written: \d+ files$/;
const SAME = /^ok, web\/dist is what web\/ builds$/;

define('the same bytes in another folder and another shell', async (at) => {
  rmSync(dist(at), { recursive: true });
  const other = { BUN_OPTIONS: '--minify', NODE_ENV: 'development', TZ: 'Asia/Tokyo', LC_ALL: 'C' };
  return passes(await build(at, [], other), WRITTEN) ?? (await differs(seed, dist(at)));
});
define('--check of the page that was just built', async (at) => passes(await build(at, ['--check', 'web/dist']), SAME));
define('--check names what is different, missing and too much, and how to write it again', async (at) => {
  swap(at, 'web/dist/app.js', 'e', 'f');
  const [font] = readdirSync(path.join(dist(at), 'fonts'));
  rmSync(path.join(dist(at), 'fonts', font));
  write(at, 'web/dist/extra.js', '');
  const { code, text } = await build(at, ['--check', 'web/dist']);
  const want = [
    'web/dist/app.js  is not what web/ builds',
    'web/dist/extra.js  does not belong here',
    `web/dist/fonts/${font}  is missing`,
    'FAIL 3 files. Write them again: node web/scripts/build.mjs --out web/dist',
  ];
  if (code !== 1 || text !== want.join('\n')) return `exit ${code}: ${text}`;
  const again = await run(at, 'node', text.split('again: node ')[1].split(' '));
  return passes(again, WRITTEN) ?? passes(await build(at, ['--check', 'web/dist']), SAME);
});
define('no font as text in app.css, and the fonts are files', () => {
  const css = readFileSync(path.join(seed, 'app.css'), 'utf8');
  const fonts = addressesOf(css).filter(({ rules }) => rules.includes('font-face'));
  const bad = fonts.filter(({ value }) => !existsSync(path.join(seed, value)));
  return fonts.length > 90 && bad.length === 0
    ? null
    : `${fonts.length} fonts, ${bad.length} of them no file: ${bad[0]?.value.slice(0, 60)}`;
});
define('fonts as text, because the loader of .woff2 is gone', (at) => {
  swap(at, 'web/scripts/build.mjs', ", '--loader=.woff2:copy'", '');
  return refuses(at, [/^app\.css:\d+ {2}"data:font\/woff2.* carries a font as text/m]);
});
for (const [file, name, css] of [
  // through Bun, and through Tailwind
  ['web/src/fonts.css', 'a font, @x in local()', WRONG['a font, @x in local()']],
  ['web/src/fonts.css', 'a font, an escape in data:', WRONG['a font, an escape in data:']],
  ['web/src/app.css', 'a font, } in a function of another value', WRONG['a font, } in a function of another value']],
  ['web/src/app.css', 'a font, a space before data:', WRONG['a font, a space before data:']],
  ['web/src/app.css', 'a font, DATA:', WRONG['a font, DATA:']],
  ['web/src/app.css', 'a font, quoted, spaces outside', WRONG['a font, quoted, spaces outside']],
  ['web/src/app.css', 'a font without a type', WRONG['a font without a type']],
  ['web/src/app.css', 'a font after a comment', WRONG['a font after a comment']],
])
  define(`${file}: ${name}`, (at) => {
    edit(at, file, (text) => `${text}\n${css}\n`);
    return refuses(at, [/^app\.css:\d+ {2}.*carries a font as text/m]);
  });
/** A folder for the front of PATH with a `bun` that runs these lines. */
const fakeBun = (at, lines) => {
  write(at, 'bin/bun', `#!/bin/sh\n${lines}\n`);
  chmodSync(path.join(at, 'bin/bun'), 0o755);
  return path.join(at, 'bin');
};
define('another build of Bun with the same version', (at) => {
  const real = spawnSync('which', ['bun'], { env, encoding: 'utf8' }).stdout.trim();
  const bin = fakeBun(at, `[ "$1" = --revision ] && echo 1.5.0+deadbeef0 && exit\nexec "${real}" "$@"`);
  return refuses(at, [/1\.5\.0\+deadbeef0.*1\.5\.0\+[0-9a-f]{9}/], [], { PATH: `${bin}:${env.PATH}` });
});
define('package.json names no package manager', async (at) => {
  edit(at, 'web/package.json', (text) => text.replace(/^ *"packageManager".*\n/m, ''));
  return passes(await build(at), WRITTEN) ?? (await differs(seed, dist(at)));
});
define('a second script before the first paint', async (at) => {
  write(at, 'web/src/theme.ts', "document.documentElement.dataset['theme'] = 'dark';\n\nexport {};\n");
  swap(at, 'web/scripts/build.mjs', "const FIRST = ['src/faults.ts'];", "const FIRST = ['src/faults.ts', 'src/theme.ts'];");
  const alone = await refuses(at, [/INDEX does not load theme\.js/]);
  if (alone !== null) return `nobody loads it: ${alone}`;
  const tag = '    <script src="/faults.js"></script>\n';
  for (const file of ['web/index.html', 'web/scripts/build.mjs']) swap(at, file, tag, `${tag}    <script src="/theme.js"></script>\n`);
  return passes(await build(at), WRITTEN) ?? (existsSync(path.join(dist(at), 'theme.js')) ? null : 'theme.js is not in the page');
});
define('a component brings its own CSS', (at) => {
  write(at, 'web/src/ui/demo.css', '.demo { color: red; }\n');
  edit(at, 'web/src/ui/App.tsx', (text) => `import './demo.css';\n${text}`);
  return refuses(at, [/styles belong in src\/app\.css/]);
});
define('a file that somebody imports is not there', (at) => {
  edit(at, 'web/src/ui/App.tsx', (text) => `import './none.ts';\n${text}`);
  return refuses(at, [/^web\/src\/ui\/App\.tsx:1:\d+ {2}Could not resolve: "\.\/none\.ts"/m]);
});
define('a build that was killed leaves a folder, and the next one takes it away', async (at) => {
  const cache = path.join(at, 'web/.cache');
  const fresh = () => (existsSync(cache) ? readdirSync(cache).filter((name) => name.startsWith('build-')) : []);
  // This Bun never answers, so the build is still at work when it is killed.
  const child = spawn('node', ['web/scripts/build.mjs'], {
    cwd: at,
    env: { ...env, PATH: `${fakeBun(at, 'exec sleep 60')}:${env.PATH}` },
    stdio: 'ignore',
    detached: true,
  });
  const closed = new Promise((done) => child.once('close', done));
  while (fresh().length === 0 && child.exitCode === null) await delay(5);
  process.kill(-child.pid, 'SIGKILL');
  await closed;
  const [left, ...others] = fresh();
  if (!left?.startsWith(`build-${child.pid}-`) || others.length > 0) return `it left ${[left, ...others].join(' ')}`;
  return (await differs(seed, dist(at))) ?? passes(await build(at), WRITTEN) ?? (fresh().join(' ') || null);
});
define('node_modules is a link', async (at) => {
  const packages = path.join(at, 'web/node_modules');
  const elsewhere = path.join(lab.root, 'node_modules');
  renameSync(packages, elsewhere);
  symlinkSync(elsewhere, packages);
  const wrong = await refuses(at, [/^web\/node_modules {2}is a link/m]);
  unlinkSync(packages);
  renameSync(elsewhere, packages);
  return wrong;
});

// ---- licences ----
define('third-party-notices.txt has the name, the version and the whole licence of everything in the page', async (at) => {
  const notices = readFileSync(path.join(seed, 'third-party-notices.txt'), 'utf8');
  // Not from the list that build.mjs makes: the sources in the source map of the page, and the packages that the style sheets name.
  const map = [
    'build',
    'src/main.tsx',
    '--target=browser',
    '--sourcemap=external',
    '--define=process.env.NODE_ENV="production"',
    '--outdir=../map',
  ];
  const { code, text } = await run(path.join(at, 'web'), 'bun', map);
  if (code !== 0) return text;
  const inScript = JSON.parse(textOf(at, 'map/main.js.map')).sources;
  const inStyle = globSync('web/src/*.css', { cwd: at }).flatMap((file) => [
    ...textOf(at, file).matchAll(/(?:@import |url\()'([^.'][^']*)'/g),
  ]);
  const names = new Set([
    ...inScript.flatMap((file) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[1] ?? []),
    ...inStyle.map(([, file]) => /^(?:@[^/]+\/)?[^/]+/.exec(file)[0]),
  ]);
  const lost = [...names].filter((name) => {
    const own = path.join(at, 'web/node_modules', name);
    const { version } = JSON.parse(readFileSync(path.join(own, 'package.json'), 'utf8'));
    const file = readdirSync(own).find((one) => /^licen[cs]e/i.test(one));
    const licence = file ? readFileSync(path.join(own, file), 'utf8') : textOf(at, `web/licenses/${name}.txt`);
    return !notices.includes(`${name} ${version} (`) || !notices.includes(licence.replaceAll('\r\n', '\n').trim());
  });
  const said = notices.match(/^(@[\w-]+\/)?[\w-]+ \d+\.\d+\.\d+ \(/gm).length;
  return names.size >= 10 && lost.length === 0 && said === names.size
    ? null
    : `${names.size} in the page, ${said} in the file, not told: ${lost.join(' ')}`;
});
define('the licence of a font is missing', (at) => {
  rmSync(path.join(at, 'web/licenses/pretendard.txt'));
  return refuses(at, [/^web\/licenses\/pretendard\.txt {2}is missing: pretendard@\d+\.\d+\.\d+ ships no licence text$/m]);
});
define('the licence of a package that only the test pages use is missing', async (at) => {
  const whole = passes(await build(at, ['--libraries']), /^ok, web\/\.cache\/libraries is written: \d+ files$/);
  if (whole !== null) return whole;
  const licence = path.join(at, 'web/node_modules/d3-zoom/LICENSE');
  const away = path.join(lab.root, 'licence-of-d3-zoom');
  renameSync(licence, away);
  const missing = /^web\/licenses\/d3-zoom\.txt {2}is missing: d3-zoom@\d+\.\d+\.\d+ ships no licence text$/m;
  // The page itself does not need it.
  const wrong = passes(await build(at), WRITTEN) ?? (await refuses(at, [missing], ['--libraries']));
  renameSync(away, licence);
  return wrong;
});

// ---- all of them ----
const has = ([name]) => name.includes(only);
const said = CASES.spelling.filter(has).map(([name, ask]) => [name, ask()]);
const work = CASES.build.filter(has);
const lane = async (at) => {
  while (work.length > 0) {
    const [name, ask] = work.shift();
    said.push([name, await ask(at)]);
    lab.reset(at);
    for (const made of ['web/dist', 'web/.cache']) rmSync(path.join(at, made), { recursive: true, force: true });
    cpSync(seed, dist(at), { recursive: true });
  }
};
const others = ['a', 'b c', 'd'].map((name) => {
  const at = lab.clone(name);
  cpSync(seed, dist(at), { recursive: true });
  return at;
});
await Promise.all([first, ...others].map(lane));
lab.remove();
const bad = said.filter(([, wrong]) => wrong !== null);
for (const [name, wrong] of bad) console.log(`FAIL ${name}\n    ${wrong.slice(0, 800).replaceAll('\n', '\n    ')}`);
if (said.length === 0) console.log(`FAIL no case has the word ${only}`);
else console.log(`${bad.length === 0 ? 'ok' : 'FAIL'} ${said.length} cases, ${bad.length} wrong`);
process.exitCode = bad.length === 0 && said.length > 0 ? 0 : 1;
