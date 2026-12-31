// Bugs that the type checker has to find. Each one is planted in a copy of web/ of its own, and `tsc`, `bun check` and `bun lint --type-check` have to
// report the same file, line and code. This is the part of `gate.mjs corpus`. The last line is the verdict.
//   node web/check/type-bugs.mjs
import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';

const WEB = path.join(import.meta.dirname, '..');
const PAGE = 'src/state/page.ts';
/** `from` is in the file exactly once. `code` is what every tool has to say, and nothing else. */
export const BUGS = [
  {
    name: 'U1 a hover without a board',
    file: PAGE,
    from: "return [{ ...state, next, place: { at: 'locating', read } }",
    to: "return [{ ...state, next, place: { at: 'locating', read, hover: { at: 'none' } } }",
    code: 'TS2353',
  },
  {
    name: 'U2 a dialog without a roadmap',
    file: PAGE,
    from: "return parent === undefined ? stay : [{ ...state, form: { at: 'issue', parent } }, []];",
    to: "return [{ ...state, form: { at: 'issue', parent } }, []];",
    code: 'TS2322',
  },
  {
    name: 'U3 a list of roadmaps that is not there',
    file: PAGE,
    from: "place: { at: 'choosing', roadmaps: [], fresh: false }",
    to: "place: { at: 'choosing', roadmaps: null, fresh: false }",
    code: 'TS2322',
  },
  {
    name: 'U6 a draft on the sample',
    file: PAGE,
    from: "place.at === 'showing' && place.board.kind === 'live' && place.open !== null\n    ? (drafts.get(",
    to: "place.at === 'showing' && place.open !== null\n    ? (drafts.get(",
    code: 'TS2345',
  },
  {
    name: 'H4 a number that nobody has checked is no Seconds',
    file: 'src/core/ids.ts',
    from: '(Math.min(Number(header), LONGEST) as Seconds)',
    to: 'Math.min(Number(header), LONGEST)',
    code: 'TS2322',
  },
  { name: 'a state that nobody handles', file: PAGE, from: "    case 'failed':\n      return place;\n", to: '', code: 'TS2345' },
];

const run = (cwd, file, args) =>
  new Promise((resolve) => {
    const child = spawn(file, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let [out, err] = ['', ''];
    child.stdout.setEncoding('utf8').on('data', (some) => (out += some));
    child.stderr.setEncoding('utf8').on('data', (some) => (err += some));
    child.once('error', (error) => resolve({ code: null, out, text: error.message }));
    child.once('close', (code) => resolve({ code, out, text: `${out}${err}` }));
  });
/** `file:line code` for every error of `tsc` or `bun check`. */
const errorsIn = (text) =>
  [...text.matchAll(/^(.+?)\((\d+),\d+\): error (TS\d+): /gm)].map(([, file, line, code]) => `${file}:${line} ${code}`);
/** The type errors of the linter. The other rules have samples of their own. */
const errorsOf = (web, text) => {
  const home = realpathSync(web);
  return JSON.parse(text).flatMap(({ filePath, messages }) =>
    messages
      .map(({ line, ruleId }) => ({ line, code: /\b(TS\d+)$/.exec(ruleId ?? 'parse')?.[1] }))
      .filter(({ code }) => code !== undefined)
      .map(({ line, code }) => `${path.relative(home, realpathSync(filePath))}:${line} ${code}`),
  );
};
/** Each tool and what it reports: a list, or what it said when it did not do its work. */
const TOOLS = {
  tsc: async (web) => {
    const { code, text } = await run(web, 'node_modules/.bin/tsc', ['-b', '--force', '--pretty', 'false']);
    const found = errorsIn(text);
    return (code === 0) === (found.length === 0) ? found : `exit ${code} ${text}`;
  },
  'bun check': async (web) => {
    const { code, text } = await run(web, 'bun', ['check', '-b', '--force', '--no-script', '--no-pretty', '--all']);
    const found = errorsIn(text);
    return (code === 0) === (found.length === 0) ? found : `exit ${code} ${text}`;
  },
  'bun lint': async (web) => {
    const args = ['lint', '--type-check', '--flavor=eslint', '--no-script', '--no-ignore', '-f', 'json', 'src', 'check', 'scripts', 'e2e'];
    const { code, out, text } = await run(web, 'bun', args);
    try {
      return errorsOf(web, out);
    } catch {
      return `exit ${code} ${text}`;
    }
  },
};
const listOf = (found) => [...new Set(found)].toSorted().join(', ') || 'nothing';
const short = (text) => text.trim().replaceAll(/\s+/g, ' ').slice(0, 300);

/** Why the three tools do not all report `code` in `file` and nothing else, or null. Without a `code` they have to report nothing. */
async function wrongWith(web, { file = null, code = null }) {
  const answers = await Promise.all(Object.entries(TOOLS).map(async ([tool, ask]) => [tool, await ask(web)]));
  const broken = answers.find(([, found]) => typeof found === 'string');
  if (broken) return `${broken[0]} did not do its work: ${short(broken[1])}`;
  const said = answers.map(([tool, found]) => `${tool}: ${listOf(found)}`);
  if (new Set(answers.map(([, found]) => listOf(found))).size > 1) return `the tools do not agree. ${short(said.join('; '))}`;
  const found = answers[0][1];
  if (code === null) return found.length === 0 ? null : `it fails before anything is planted: ${short(listOf(found))}`;
  if (found.length === 0) return `nobody notices it, and ${code} should be there`;
  const isRight = found.every((one) => one.startsWith(`${file}:`) && one.endsWith(` ${code}`));
  return isRight ? null : `it fails for another reason than ${code} in ${file}: ${short(listOf(found))}`;
}
/**
 * Without the two names that Valibot takes from the DOM, each layer that has no DOM has to fail on its own: a project that only repeats the error of
 * another one would say nothing about itself.
 */
async function withoutGlobals(web) {
  const gone = 'src/core/valibot-globals.d.ts';
  rmSync(path.join(web, gone));
  const base = path.join(web, 'tsconfig.base.json');
  const { files, ...rest } = JSON.parse(readFileSync(base, 'utf8'));
  writeFileSync(base, JSON.stringify({ ...rest, files: files.filter((file) => file !== gone) }));
  const counts = [];
  for (const layer of ['core', 'state', 'transport']) {
    const { text } = await run(web, 'node_modules/.bin/tsc', ['-b', '--force', '--pretty', 'false', `tsconfig.${layer}.json`]);
    const all = [...text.matchAll(/ error (TS\d+): /g)].map(([, code]) => code);
    // `-b` builds the layers below too, so every layer has to add errors of its own.
    if (all.some((code) => code !== 'TS2304') || all.length <= (counts.at(-1) ?? 0))
      return `${layer}: ${short(text) || 'nobody notices it'}`;
    counts.push(all.length);
  }
  return null;
}

/** Plants every item in a copy of `web` of its own and resolves with `<name>: <why>` for each one that is not found as it should be. */
export async function corpus(items, web) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'ck-type-bugs-')));
  const isSource = (from) => !/^(node_modules|\.cache|dist)$/.test(path.relative(web, from));
  /** The rules know a layer by its path, so the folder has to be called web/ here as well. */
  const copy = (name) => {
    const at = path.join(root, name, 'web');
    cpSync(web, at, { recursive: true, filter: isSource });
    symlinkSync(realpathSync(path.join(web, 'node_modules')), path.join(at, 'node_modules'));
    return at;
  };
  const ask = async ({ name, file, from, to, code }, i) => {
    const text = readFileSync(path.join(web, file), 'utf8');
    const count = text.split(from).length - 1;
    if (count !== 1) return `${name}: the text to replace is in ${file} ${count} times, not once`;
    const at = copy(String(i));
    writeFileSync(
      path.join(at, file),
      text.replace(from, () => to),
    );
    const why = await wrongWith(at, { file, code });
    return why && `${name}: ${why}`;
  };
  try {
    const plain = await wrongWith(copy('plain'), {});
    if (plain) return [`the unchanged copy: ${plain}`];
    const queue = [...items.entries()];
    const out = [];
    const lane = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) out.push(await ask(next[1], next[0]));
    };
    // Each of the tools takes several cores for itself.
    await Promise.all([
      ...Array.from({ length: Math.min(3, availableParallelism()) }, lane),
      withoutGlobals(copy('globals')).then((why) => out.push(why && `without valibot-globals.d.ts: ${why}`)),
    ]);
    return out.filter(Boolean).toSorted();
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (import.meta.main && process.argv.includes('--submitted')) {
  const why = await wrongWith(WEB, {});
  if (why) console.log(why);
  console.log(why ? 'FAIL' : 'ok 3 tools, no error');
  process.exitCode = why ? 1 : 0;
} else if (import.meta.main) {
  const wrong = await corpus(BUGS, WEB);
  for (const line of wrong) console.log(`WRONG ${line}`);
  for (const { name, code, file } of BUGS)
    if (!wrong.some((line) => line.startsWith(`${name}: `))) console.log(`found ${name}: ${code} in ${file}`);
  console.log(
    `${wrong.length > 0 ? 'FAIL' : 'ok'} ${BUGS.length} planted, ${wrong.length} wrong: each is found by three tools at the same line, and valibot-globals.d.ts is needed in three layers`,
  );
  process.exitCode = wrong.length > 0 ? 1 : 0;
}
