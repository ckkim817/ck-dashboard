// Which parts of the changed lines has no test ever run? A line is not enough: `if (long) title = '';` counts as a line that ran, although its branch never did.
// So this reads the block counts of V8 (NODE_V8_COVERAGE). Node only blanks out the types, so every offset fits the source as it is written.
//   node web/scripts/unrun.mjs --cov <folder> --root <web> [--base <commit>]                               asks git what has changed in core, state and transport
//   node web/scripts/unrun.mjs --cov <folder> --root <web> --lines state/page.ts:200-212 [--lines ...]     is told, so it needs no git
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** Nothing of this can run: blanks, comments, brackets, and the arm that only the compiler may reach. `? ''` can run, although it has no letter.
 *  The formatter puts `default:` on a line of its own. What stands below it is asked for itself. */
const isIdle = (text) =>
  !/[^\s{}();,]/.test(
    text
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      .replace(/(default:\s*)?(return\s+)?assertNever\([^()]*\);?/g, '')
      .replace(/^\s*default:\s*$/, ''),
  );
/** A file of types is erased when it is imported, so no test can load it. */
const isOnlyTypes = (source) =>
  !/\w/.test(
    stripTypeScriptTypes(source)
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      .replace(/export\s*\{\s*\}/g, ''),
  );

/** `files`: Map of absolute path -> Set of changed lines, or null for the whole file. Returns [{ file, line, column, text }], and a file that no test loads as line 0. */
export function unrun(folder, files) {
  const wanted = new Map(
    [...files].map(([file, lines]) => {
      const source = readFileSync(file, 'utf8');
      return [realpathSync(file), { file, lines, source, ran: new Uint8Array(source.length), loads: 0 }];
    }),
  );
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.json')) continue;
    for (const script of JSON.parse(readFileSync(path.join(folder, name), 'utf8')).result) {
      if (!script.url.startsWith('file:')) continue;
      // The whole path has to fit. With `endsWith`, `run-sample.ts` would speak for `sample.ts`.
      const it = wanted.get(fileURLToPath(script.url.split('?')[0]));
      if (!it) continue;
      it.loads += 1;
      const here = new Uint8Array(it.source.length).fill(1);
      for (const { functionName, ranges } of script.functions.toSorted(
        (a, b) => a.ranges[0].startOffset - b.ranges[0].startOffset || b.ranges[0].endOffset - a.ranges[0].endOffset,
      ))
        for (const { startOffset, endOffset, count } of ranges)
          here.fill(count || functionName === 'assertNever' ? 1 : 0, startOffset, endOffset);
      for (let i = 0; i < here.length; i += 1) it.ran[i] |= here[i];
    }
  }
  const out = [];
  for (const { file, lines, source, ran, loads } of wanted.values()) {
    if (!loads) {
      if (!isOnlyTypes(source)) out.push({ file, line: 0, column: 0, text: 'no test loads this file' });
      continue;
    }
    let line = 1;
    let start = 0;
    for (let i = 0; i < source.length; i += 1) {
      if (source[i] === '\n') {
        line += 1;
        start = i + 1;
        continue;
      }
      if (ran[i]) continue;
      // One part ends where something ran, or at the end of the line, so that an old part never speaks for a new line inside it.
      let end = i;
      while (end < source.length && !ran[end] && source[end] !== '\n') end += 1;
      const text = source.slice(i, end);
      if ((lines === null || lines.has(line)) && !isIdle(text))
        out.push({ file, line, column: i - start + 1, text: text.trim().slice(0, 100) });
      i = end - 1;
    }
  }
  return out;
}

const SOURCE = /\.[mc]?tsx?$/;
const count = (file) => readFileSync(file, 'utf8').split('\n').length;
/** The changed lines of each file under `folders`: against `base`, with what is not committed and with new files (null: every line). Without a base it is where the branch began.
 *  What somebody has set up for `git diff` (prefixes, attributes, a program of their own) may not hide a file, so nothing of it is used. */
export function changed(root, base, folders) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))); // inside a git hook these point at another repository
  const git = (...args) => {
    const { status, stdout, stderr } = spawnSync('git', ['-C', root, ...args], { env, encoding: 'utf8', maxBuffer: 1e9 });
    if (status !== 0) throw new Error(`git ${args[0]}: ${stderr.trim().split('\n')[0]}`);
    return stdout;
  };
  const diff = (...args) => git('diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--no-relative', '--no-color', '--text', ...args);
  const from = git(
    'rev-parse',
    '--verify',
    '--end-of-options',
    `${base ?? git('merge-base', 'origin/main', 'HEAD').trim()}^{commit}`,
  ).trim();
  const top = git('rev-parse', '--show-toplevel').trim();
  const files = new Map();
  for (const file of diff('--name-only', '-z', '--diff-filter=AMT', from, '--', ...folders).split('\0'))
    if (SOURCE.test(file))
      files.set(
        path.join(top, file),
        new Set(
          [
            ...diff('-U0', '--inter-hunk-context=0', from, '--', `:(top,literal)${file}`).matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm),
          ].flatMap(([, first, n]) => Array.from({ length: Number(n ?? 1) }, (_, i) => Number(first) + i)),
        ),
      );
  for (const file of git('ls-files', '--others', '--exclude-standard', '-z', '--', ...folders).split('\0'))
    if (SOURCE.test(file)) files.set(path.join(realpathSync(root), file), null);
  return files;
}
/** The same as words for a command line, in a fixed order: ['state/page.ts:200-212', ...]. */
export function linesOf(web, base = null) {
  const src = path.join(realpathSync(web), 'src');
  const files = changed(web, base, ['src/core', 'src/state', 'src/transport']);
  return [...files]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .flatMap(([file, lines]) => {
      const ranges = lines === null ? [[1, count(file)]] : [];
      for (const line of [...(lines ?? [])].sort((a, b) => a - b))
        if (ranges.at(-1)?.[1] === line - 1) ranges.at(-1)[1] = line;
        else ranges.push([line, line]);
      return ranges.map(([low, high]) => `${path.relative(src, file)}:${low}-${high}`);
    });
}
/** And back: Map of the name below src/ -> Set of lines. A range that fits no line is a mistake, not a clean result. */
export function told(web, list) {
  const out = new Map();
  for (const one of list) {
    const [, name, low, high] = /^(.+):(\d+)-(\d+)$/.exec(one) ?? [];
    const file = name && path.join(web, 'src', name);
    if (!file || !existsSync(file) || !(Number(low) >= 1 && Number(low) <= Number(high) && Number(low) <= count(file)))
      throw new Error(`--lines ${one}: no such lines. It has to be <file below src/>:<first>-<last>`);
    if (!out.has(name)) out.set(name, new Set());
    for (let line = Number(low); line <= Math.min(Number(high), count(file)); line += 1) out.get(name).add(line);
  }
  return out;
}

if (import.meta.main) {
  const { values: o } = parseArgs({
    options: {
      cov: { type: 'string' },
      root: { type: 'string', default: '.' },
      base: { type: 'string' },
      lines: { type: 'string', multiple: true },
    },
  });
  try {
    const files = new Map(
      [...told(o.root, o.lines ?? linesOf(o.root, o.base))].map(([name, lines]) => [path.join(o.root, 'src', name), lines]),
    );
    const found = unrun(o.cov, files);
    for (const { file, line, column, text } of found)
      console.log(line ? `no test runs this: ${file}:${line}:${column} ${text}` : `${text}: ${file}`);
    console.log(`${files.size} changed files, ${found.length} parts that no test has run`);
    process.exitCode = found.length ? 1 : 0;
  } catch (error) {
    console.error(`FAIL: ${error.message}`);
    process.exitCode = 1;
  }
}
