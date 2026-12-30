// node web/scripts/build.mjs [--out <folder>]   writes the page, into web/dist without --out
// node web/scripts/build.mjs --check <folder>   builds once more and names every file of the folder that is missing, extra or different
// node web/scripts/build.mjs --libraries        writes the test pages of e2e/libraries into web/.cache/libraries, never into web/dist
// The same input gives the same bytes in every checkout: nothing here may depend on the folder, the clock, the environment or the order of files.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  cpSync,
  existsSync,
  globSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { compile } from '@tailwindcss/node';
import { Scanner } from '@tailwindcss/oxide';
import { sweep } from './sweep.mjs';

// Behind a link (/tmp, os.tmpdir()) the paths in the comments of app.js would differ.
const web = realpathSync(path.join(import.meta.dirname, '..'));
const repo = path.dirname(web);
const text = (...parts) => readFileSync(path.join(...parts), 'utf8');

/** The build that the page was checked with. Two builds can have one version number, and another one prints other bytes. static.mjs names it too. */
const BUN = '1.5.0+9749a871a';
/** They run before the first paint, so they are classic scripts, each wrapped in a function: otherwise their names would be globals that all share. */
const FIRST = ['src/faults.ts'];
/** The whole index.html, letter by letter. A check of the order alone passes when Trusted Types are off: one letter before the <meta>, an open <title>, a typo in the directive. And a <meta http-equiv="refresh"> in the <body> leaves the page. */
const INDEX = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'; trusted-types 'none'" />
    <script src="/faults.js"></script>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <title>로드맵</title>
    <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="/app.css" />
    <script type="module" src="/app.js"></script>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>
`;

// ---- the bundler ----
/** `web/bunfig.toml` and `web/tsconfig.json` are for the checks. What the page needs is written down here, so no setting elsewhere can change it. */
const TSCONFIG = { compilerOptions: { jsx: 'react-jsx', target: 'esnext', module: 'esnext', moduleResolution: 'bundler' } };
const SETTINGS = [
  '--config=/dev/null',
  '--target=browser',
  '--legal-comments=none',
  '--define=process.env.NODE_ENV="production"',
  `--tsconfig-raw=${JSON.stringify(TSCONFIG)}`,
];
const PAGE = ['--format=esm', '--entry-naming=app.[ext]', '--asset-naming=fonts/[name].[ext]', '--loader=.woff2:copy'];
/** Names the version of a trace (`ckTrace()`). The hash of the commit would change with every commit that holds the result, and then no build is the committed one. */
const sourceHash = () => {
  const hash = createHash('sha256');
  for (const file of globSync('src/**/*.{ts,tsx}', { cwd: web }).toSorted())
    hash.update(`${file}\n`).update(readFileSync(path.join(web, file)));
  return hash.digest('hex').slice(0, 12);
};
const FIRST_CALL = [...FIRST, '--format=iife', '--entry-naming=[name].[ext]'];
/** What the bundler does, the pages with the name of their script, and the files whose words may be classes of Tailwind. */
const product = () => ({
  calls: [['src/main.tsx', 'src/fonts.css', ...PAGE, `--define=globalThis.ckBuild="${sourceHash()}"`], FIRST_CALL],
  pages: { index: 'app' },
  classes: ['src/**/*.{ts,tsx}'],
});
/** Every file of e2e/libraries is a page of its own, with the index.html and the style sheet of the product. */
const libraries = () => {
  const files = globSync('e2e/libraries/*.tsx', { cwd: web }).toSorted();
  return {
    calls: [[...files, '--format=esm', '--entry-naming=[name].[ext]'], ['src/fonts.css', ...PAGE], FIRST_CALL],
    pages: Object.fromEntries(files.map((file) => [path.parse(file).name, path.parse(file).name])),
    classes: [...product().classes, 'e2e/libraries/*.tsx'],
  };
};
const bun = (...args) => {
  // BUN_OPTIONS adds flags to every call of bun, so nothing of BUN_* may get through.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(BUN_|NODE_)/.test(name)));
  const result = spawnSync('bun', args, { cwd: web, env, encoding: 'utf8' });
  if (result.error) throw new Error(`bun does not start: ${result.error.message}`);
  return result;
};
/** Bun prints the source lines first. The reader needs the place and the cause. */
const causesOf = (stderr) =>
  [...stderr.matchAll(/^error: (.+)(?:\n\s+at (.+))?/gm)].map(([, why, at]) => {
    const hint = /^Multiple files share/.test(why)
      ? '. A component imports a CSS file (styles belong in src/app.css), or two fonts have the same file name'
      : '';
    return `${at ? `web/${path.relative(web, at)}  ` : ''}${why}${hint}`;
  });
/** Runs the bundler and returns every source file that has a part in the output. */
function bundle(out, calls) {
  const have = bun('--revision').stdout.trim();
  if (have !== BUN) throw new Error(`this is Bun ${have}, and the page is checked with ${BUN}. Get it: brew install oven-sh/bun/bun@1.5.0`);
  return calls.flatMap((call) => {
    const meta = path.join(out, 'meta.json');
    const { status, stderr } = bun('build', ...SETTINGS, ...call, `--outdir=${out}`, `--metafile=${meta}`);
    if (status !== 0)
      throw new Error(causesOf(stderr).slice(0, 10).join('\n') || stderr.trim().slice(0, 600) || `bun build: exit ${status}`);
    const { inputs } = JSON.parse(text(meta));
    rmSync(meta);
    return Object.keys(inputs).map((file) => path.resolve(web, file));
  });
}

// ---- the addresses in app.css, read as a browser reads them ----
const ESCAPED = String.raw`\\(?:[0-9a-fA-F]{1,6}(?:\r\n|[ \t\r\n\f])?|[^\r\n\f])`;
const WORD = String.raw`(?:[-\w]|[^\0-\x7F]|${ESCAPED})+`;
/** A comment, a string, an at-word, a word (with its `(`), or one other character. */
const TOKEN = new RegExp(
  [
    String.raw`/\*[\s\S]*?(?:\*/|$)`,
    String.raw`"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n\f])*"?`,
    String.raw`'(?:\\(?:\r\n|[\s\S])|[^'\\\r\n\f])*'?`,
    `<!--|@${WORD}|${WORD}\\(?`,
    String.raw`[\s\S]`,
  ].join('|'),
  'y',
);
/** What follows `url(` without a quote is one piece up to the bracket. */
const BARE = /[ \t\r\n\f]*(?!["' \t\r\n\f])((?:\\[\s\S]|[^\\)])*)\)?/y;
const letterOf = (number) =>
  String.fromCodePoint(number === 0 || number > 0x10ffff || (number >= 0xd800 && number < 0xe000) ? 0xfffd : number);
const unescaped = (raw) =>
  raw.replaceAll(/\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\r\n\f])|([\s\S]))/gi, (_, hex, newline, letter) =>
    hex ? letterOf(Number.parseInt(hex, 16)) : newline ? '' : letter,
  );
/** In these functions a string is an address too. */
const TAKES_ADDRESS = /^(url|src|image|(-webkit-)?image-set)$/;
/** A bracket ends with its own end and with nothing else: in `(})` the `}` is only a letter, and the block around it goes on. */
const END = { '{': '}', '(': ')', '[': ']' };
/**
 * Every address with all at-words that it may belong to: `URL( "\64 ata:x" )` in a font face gives `{ value: 'data:x', rules: ['font-face'], line }`.
 * An at-word inside of a value is no rule. It is kept beside the others, so that it cannot hide the rule around it.
 */
export function addressesOf(css) {
  const out = [];
  /** The open brackets, the innermost last: what ends it, the function that it belongs to, the at-words in front of a block. */
  const open = [];
  /** The at-words since the last `;`, `{` or `}`. */
  let rules = [];
  let at = 0;
  const add = (value) =>
    out.push({ value, rules: [...open.flatMap((bracket) => bracket.rules), ...rules], line: css.slice(0, at).split('\n').length });
  const enter = (bracket, name = '') => {
    open.push({ end: END[bracket], name, rules: bracket === '{' ? rules : [] });
    if (bracket === '{') rules = [];
  };
  while (at < css.length) {
    TOKEN.lastIndex = at;
    const [token] = TOKEN.exec(css);
    let end = at + token.length;
    const [letter] = token;
    const inner = open.at(-1);
    const isInBlock = inner === undefined || inner.end === '}';
    if (letter === '"' || letter === "'") {
      const isWhole = token.length > 1 && token.endsWith(letter);
      if (isInBlock ? rules.includes('import') : TAKES_ADDRESS.test(inner.name)) add(unescaped(token.slice(1, isWhole ? -1 : undefined)));
    } else if (token === inner?.end) {
      open.pop();
      if (isInBlock) rules = [];
    } else if (token === ';' && isInBlock) rules = [];
    else if (Object.hasOwn(END, token)) enter(token);
    else if (token.length > 1 && letter === '@') rules.push(unescaped(token.slice(1)).toLowerCase());
    else if (token.length > 1 && token.endsWith('(') && letter !== '/') {
      const name = unescaped(token.slice(0, -1)).toLowerCase();
      BARE.lastIndex = end;
      const bare = name === 'url' ? BARE.exec(css) : null;
      if (bare) {
        add(unescaped(bare[1].trimEnd()));
        end = BARE.lastIndex;
      } else enter('(', name);
    }
    at = end;
  }
  return out;
}
const HOME = 'http://page.invalid';
/** What the server's `font-src 'self'; img-src 'self' data:; style-src 'self'` would block in the page, or what is not there. */
export function wrongAddresses(css, files) {
  return addressesOf(css).flatMap(({ value, rules, line }) => {
    const wrong = (why) => [`app.css:${line}  ${JSON.stringify(value.slice(0, 60))} ${why}`];
    const url = URL.parse(value, `${HOME}/app.css`);
    const isFont = rules.includes('font-face');
    if (rules.includes('import')) return wrong('is an @import that is left over. Import a file of web/src or of a package');
    if (url === null) return wrong('is no address');
    if (url.protocol === 'data:' && !isFont && /^data:image\//i.test(url.href)) return [];
    if (url.protocol === 'data:')
      return wrong(
        `${isFont ? 'carries a font as text' : 'is no picture'}, and the server's rules block that. Use a file, and for a new ending add --loader=.<ending>:copy`,
      );
    if (url.origin !== HOME) return wrong('leads to another server, and the rules of ours block that');
    if (!isFont && url.hash !== '' && url.pathname === '/app.css') return [];
    return files.includes(decodeURIComponent(url.pathname).slice(1)) ? [] : wrong('is not a file of the page');
  });
}

// ---- licences ----
const LICENCE = /^(licen[cs]e|copying|notice|ofl)(\.|-|$)/i;
/** Every package that a file of the page came from, by its folder: two versions of one package are two notices. */
function notices(files) {
  const folders = new Set(files.map((file) => /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(file)?.[1]).filter(Boolean));
  const missing = [];
  const parts = [...folders].map((own) => {
    const { name, version, license } = JSON.parse(text(own, 'package.json'));
    const found = readdirSync(own)
      .filter((file) => LICENCE.test(file))
      .toSorted()
      .map((file) => path.join(own, file));
    // web/licenses/<name>.txt is for packages that ship without the text.
    const extra = path.join(web, 'licenses', `${name.replace('/', '__')}.txt`);
    if (found.length === 0 && existsSync(extra)) found.push(extra);
    if (found.length === 0) missing.push(`web/licenses/${path.basename(extra)}  is missing: ${name}@${version} ships no licence text`);
    return `${name} ${version} (${license})\n\n${found.map((file) => text(file).replaceAll('\r\n', '\n').trim()).join('\n\n')}\n`;
  });
  if (missing.length > 0) throw new Error(missing.toSorted().join('\n'));
  return parts.toSorted().join(`\n${'-'.repeat(80)}\n\n`);
}

// ---- the page ----
/** Names as the folder spells them, links not followed. macOS puts .DS_Store anywhere, and git ignores it. */
const read = (folder, at = '') =>
  new Map(
    readdirSync(path.join(folder, at), { withFileTypes: true })
      .filter(({ name }) => name !== '.DS_Store')
      .flatMap((entry) => {
        const file = path.join(at, entry.name);
        if (entry.isDirectory()) return [...read(folder, file)];
        return [[file, entry.isFile() ? readFileSync(path.join(folder, file)) : null]];
      }),
  );
function checkPage(html) {
  for (const file of FIRST) {
    const name = path.basename(file, '.ts');
    if (!INDEX.includes(`<script src="/${name}.js"></script>`)) throw new Error(`web/scripts/build.mjs  INDEX does not load ${name}.js`);
  }
  if (html === INDEX) return;
  let i = 0;
  while (html[i] === INDEX[i]) i += 1;
  const before = INDEX.slice(0, i).split('\n');
  const show = (letter) => {
    if (letter === undefined) return 'the end';
    return /[!-~]/.test(letter) ? letter : `U+${letter.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
  };
  throw new Error(
    `web/index.html:${before.length}:${before.at(-1).length + 1}  has to be, letter by letter, INDEX in web/scripts/build.mjs. Expected ${show(INDEX[i])}, found ${show(html[i])}`,
  );
}
async function build(out, { calls, pages, classes }) {
  if (lstatSync(path.join(web, 'node_modules')).isSymbolicLink())
    throw new Error('web/node_modules  is a link, so app.js would carry foreign paths. Run `bun ci` in this checkout');
  const html = text(web, 'index.html');
  checkPage(html);
  mkdirSync(out, { recursive: true });
  const files = bundle(realpathSync(out), calls); // app.js, app.css with the font faces, fonts/, faults.js
  const css = await compile(text(web, 'src/app.css'), { base: path.join(web, 'src'), onDependency: (file) => files.push(file) });
  const names = new Scanner({ sources: classes.map((pattern) => ({ base: web, pattern, negated: false })) }).scan();
  const style = `${text(out, 'app.css')}${css.build(names)}\n`;
  writeFileSync(path.join(out, 'app.css'), style);
  for (const [name, script] of Object.entries(pages))
    writeFileSync(path.join(out, `${name}.html`), html.replace('/app.js', `/${script}.js`));
  cpSync(path.join(web, 'favicon.svg'), path.join(out, 'favicon.svg'));
  writeFileSync(path.join(out, 'third-party-notices.txt'), notices(files));
  const wrong = wrongAddresses(style, [...read(out).keys()]);
  if (wrong.length > 0) throw new Error(wrong.join('\n'));
}

/** The old page stays until the new one is complete: a build that fails must not leave half a folder. */
async function write(folder, what) {
  const cache = path.join(web, '.cache');
  mkdirSync(cache, { recursive: true });
  sweep(cache, /^build-(\d+)-/); // of a build that was killed
  const fresh = mkdtempSync(path.join(cache, `build-${process.pid}-`));
  try {
    await build(fresh, what);
    chmodSync(fresh, 0o755);
    mkdirSync(path.dirname(folder), { recursive: true });
    if (existsSync(folder)) renameSync(folder, `${fresh}-old`);
    renameSync(fresh, folder);
  } finally {
    for (const left of [fresh, `${fresh}-old`]) rmSync(left, { recursive: true, force: true });
  }
  return read(folder);
}
async function check(folder) {
  const fresh = mkdtempSync(path.join(realpathSync(tmpdir()), 'ck-build-'));
  try {
    await build(fresh, product());
    const want = read(fresh);
    const have = existsSync(folder) ? read(folder) : new Map();
    const shown = (file) => path.relative(repo, path.join(folder, file));
    const lost = [...want].flatMap(([file, data]) => {
      if (!have.has(file)) return [`${shown(file)}  is missing`];
      if (have.get(file) === null) return [`${shown(file)}  is not a file`];
      return data.equals(have.get(file)) ? [] : [`${shown(file)}  is not what web/ builds`];
    });
    const extra = [...have.keys()].filter((file) => !want.has(file)).map((file) => `${shown(file)}  does not belong here`);
    return [...lost, ...extra].toSorted();
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

const USE = 'FAIL: use build.mjs [--out <folder> | --check <folder> | --libraries]';
/** Returns the lines that are wrong and the verdict. */
async function main([flag, value, ...rest]) {
  const isRight = flag === undefined || (flag === '--libraries' ? value === undefined : ['--out', '--check'].includes(flag) && value);
  if (!isRight || rest.length > 0) return { code: 2, lines: [], verdict: USE };
  try {
    if (flag !== '--check') {
      const [name, what] =
        flag === '--libraries' ? [path.join(web, '.cache/libraries'), libraries()] : [value ?? path.join(web, 'dist'), product()];
      const files = await write(path.resolve(name), what);
      return { code: 0, lines: [], verdict: `ok, ${path.relative(repo, path.resolve(name))} is written: ${files.size} files` };
    }
    const bad = await check(path.resolve(value));
    const folder = path.relative(repo, path.resolve(value));
    if (bad.length === 0) return { code: 0, lines: [], verdict: `ok, ${folder} is what web/ builds` };
    return { code: 1, lines: bad, verdict: `FAIL ${bad.length} files. Write them again: node web/scripts/build.mjs --out ${folder}` };
  } catch (error) {
    return { code: 1, lines: error.message.split('\n'), verdict: 'FAIL: the page cannot be built' };
  }
}
if (import.meta.main) {
  const { code, lines, verdict } = await main(process.argv.slice(2));
  console.log([...lines, verdict].join('\n'));
  process.exitCode = code;
}
