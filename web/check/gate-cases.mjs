// What the gate says when somebody makes a mistake, weakens a setting, hides a file, or when a tool or the command line misbehaves. Every mistake is
// planted in a copy of the repository, and the real `gate.mjs 0` runs there with the real tools.
//   slot-lock --pool cpu -- node web/check/gate-cases.mjs [--only <word>] [--show]
// --only takes the cases with this word in their group or name, --show prints the short text of every gate. The last line is the verdict.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { POOLS } from '../../harness/lib/slot-lock.mjs';
import { gate, PARTS } from '../scripts/gate.mjs';
import { judge, readError, readLines, readMutants, readSkills, readSkipped, readStatic, readTests, report } from '../scripts/report.mjs';
import { settings } from '../scripts/static.mjs';
import { commit, edit, env, git, makeLab, run, WEB, write } from './lab.mjs';
import { BUGS, corpus } from './type-bugs.mjs';

// Inside of a slot a gate gives its parts no process group of their own. Here every gate is one that a person starts, also when gate 2 runs this file in a slot.
delete process.env.CK_SLOT;
const { only = '', show } = parseArgs({ options: { only: { type: 'string' }, show: { type: 'boolean' } } }).values;
const source = (file) => readFileSync(path.join(WEB, '..', file), 'utf8');
/** `<file>:<line>` of this text, as the gate has to write it. */
const placeOf = (file, text) => {
  const at = source(file).indexOf(text);
  if (at === -1) throw new Error(`${file} has no ${text}`);
  return new RegExp(`${RegExp.escape(`${file}:${source(file).slice(0, at).split('\n').length}`)}(?!\\d)`);
};
/** The line after the last one of a file. */
const afterLast = (file) => new RegExp(`${RegExp.escape(`${file}:${source(file).split('\n').length}`)}(?!\\d)`);
const swap = (file, from, to) => (at) => edit(at, file, (text) => text.replace(from, () => to));
const add = (file, text) => (at) => edit(at, file, (old) => `${old}${text}`);
const create = (file, text) => (at) => write(at, file, text);
const all =
  (...changes) =>
  (at) => {
    for (const change of changes) change(at);
  };

const [IDS, SCHEMA, PAGE, POLL] = ['core/ids.ts', 'core/schema.ts', 'state/page.ts', 'state/poll.ts'].map((file) => `web/src/${file}`);
/** knip names an export here that nobody uses. It cannot in the files that a test imports as a whole. */
const KEPT = 'web/src/state/promises.ts';
const [APP, TIME, MAIN] = ['ui/App.tsx', 'ui/time.ts', 'main.tsx'].map((file) => `web/src/${file}`);
const [BUNFIG, BASE, KNIP, PACKAGE] = ['bunfig.toml', 'tsconfig.base.json', 'knip.json', 'package.json'].map((file) => `web/${file}`);

const lab = makeLab((seed) => {
  // 218 places that read one field, in four files. Nothing in src/ makes or reads this field, so its new name is one cause and not three.
  for (const [i, count] of [55, 55, 54, 54].entries()) {
    const uses = Array.from(
      { length: count },
      (_, n) => `export const use${n} = (one: Snapshot['issues'][number]): string => one.keyLabel;`,
    );
    write(seed, `web/check/many${i}.ts`, `import type { Snapshot } from '../src/core/schema.ts';\n\n${uses.join('\n')}\n`);
  }
});

/** [group, name, (at) => what is wrong or null]. `at` is a repository that nobody else uses meanwhile. */
const CASES = [];
const define = (group, name, ask) => CASES.push([group, name, ask]);

// ---- mistakes, and what `gate.mjs 0` says about them ----
const lacks = (text, wanted) =>
  wanted
    .filter((pattern) => !pattern.test(text))
    .map((pattern) => String(pattern).replaceAll(/\\x([0-9a-f]{2})/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16))));
/** Exit 1, and at most `most` lines that name everything in `wanted`. With `isCut` also when only the first or only the last 20 of them are read. */
const isShown = ({ code, text }, wanted, { most, isCut }) => {
  const lines = text.split('\n');
  const lost = [lines, ...(isCut ? [lines.slice(0, 20), lines.slice(-20)] : [])].map((part) => lacks(part.join('\n'), wanted));
  const wrong = [
    ...(code === 1 ? [] : [`exit ${code}`]),
    ...(lines.length <= most ? [] : [`${lines.length} lines`]),
    ...['the short text', 'its first 20 lines', 'its last 20 lines'].flatMap((where, i) =>
      lost[i]?.length > 0 ? [`${where} does not name ${lost[i].join(' ')}`] : [],
    ),
    ...(text.includes(lab.root) ? ['a full path of this computer'] : []),
    ...(/^FAIL gate 0: \d+ causes?\. Fix first: ./.test(lines.at(-1)) ? [] : ['the last line is no verdict']),
  ];
  return wrong.length > 0 ? `${wrong.join('; ')}\n${text}` : null;
};
const gate0 = async (at, more = {}) => {
  const said = await run(at, 'node', ['web/scripts/gate.mjs', '0'], { more });
  if (show) console.log(`${said.text}\n`);
  return said;
};
const mistake = (group, name, plant, wanted, { most = 30, more = () => ({}), also = () => null } = {}) =>
  define(group, name, async (at) => {
    plant(at);
    const said = await gate0(at, more(at));
    return isShown(said, wanted, { most, isCut: group === 'mistakes' }) ?? also(at, said.text);
  });
const fine = (group, name, plant) =>
  define(group, name, async (at) => {
    plant(at);
    const { code, text } = await gate0(at);
    return code === 0 && /^ok gate 0: /.test(text) ? null : `exit ${code}\n${text}`;
  });
/** A `bun` before the real one in the PATH. */
const otherBun = (lines) => (at) => {
  const file = path.join(at, 'bin/bun');
  write(at, 'bin/bun', `#!/bin/sh\n${lines}\nPATH="\${PATH#*:}" exec bun "$@"\n`);
  chmodSync(file, 0o755);
};
const gate1 = (at) => run(at, 'node', ['web/scripts/gate.mjs', '1'], { more: SLOTS });
const withBin = (at) => ({ PATH: `${path.join(at, 'bin')}:${process.env.PATH}` });
const LAST = (text) => text.split('\n').at(-1);

fine('mistakes', 'nothing is wrong', () => {});
mistake(
  'mistakes',
  'a field has a new name, and 218 places read it',
  swap(SCHEMA, '  keyLabel: text,', '  keyName: text,'),
  [placeOf(SCHEMA, '  keyLabel: text,'), /: 1 cause\./, /\[218 places in 4 files, /],
  {
    most: 10,
    also: (at, text) => {
      const log = readFileSync(path.join(at, /^log: (.*)$/m.exec(text)[1]), 'utf8');
      const { size } = new Set(log.match(/^web\/check\/many\d\.ts:\d+/gm));
      return size === 218 ? null : `the log has ${size} of the 218 places`;
    },
  },
);
mistake('mistakes', 'an export is gone', swap(TIME, 'export function clockText', 'function clockText'), [
  placeOf(APP, 'import { clockText }'),
  /clockText/,
]);
mistake('mistakes', 'a bracket is missing', swap(APP, '{clockText(place.generatedAt, zone)}', '{clockText(place.generatedAt, zone)'), [
  /web\/src\/ui\/App\.tsx:\d+/,
]);
mistake('mistakes', '`jsx` is gone from a tsconfig', swap('web/tsconfig.ui.json', '"jsx": "react-jsx", ', ''), [
  /web\/tsconfig\.ui\.json.*jsx/,
]);
mistake('mistakes', 'a package that nobody has installed', swap(TIME, /^/, "import 'demo-none';\n"), [
  /web\/src\/ui\/time\.ts:1\b/,
  /demo-none/,
]);
mistake('mistakes', 'a typo in the path of an import', swap(APP, "'./time.ts'", "'./tme.ts'"), [
  placeOf(APP, 'import { clockText }'),
  /\.\/tme\.ts/,
]);
mistake(
  'mistakes',
  'a type has changed deep inside',
  swap(
    IDS,
    "readonly kind: 'parent' | 'team' | 'project'; readonly id: string; readonly workspace: string",
    "readonly kind: 'parent' | 'team' | 'project'; readonly id: string; readonly workspace: number",
  ),
  [placeOf(IDS, 'export type LiveScope'), /web\/src\/main\.tsx:\d+/, /Type 'string' is not assignable to type 'number'/],
);
mistake(
  'mistakes',
  'a union has a new value',
  swap(PAGE, "  | { readonly do: 'pushAddress' };", "  | { readonly do: 'pushAddress' }\n  | { readonly do: 'pause' };"),
  [/web\/src\/transport\/http\.ts:\d+/, /web\/src\/state\/promises\.ts:\d+/, /pause/],
);
mistake(
  'mistakes',
  'four mistakes in four files',
  all(
    swap(
      TIME,
      '  return format.format(new Date(sent));',
      "  const extra: number = 'x';\n  return format.format(Date.parse(sent) + extra);",
    ),
    swap(APP, '  return (', '  const unused = 1;\n  return ('),
    swap(MAIN, 'from={performance.now()}', 'from={performance.none()}'),
    swap(POLL, /;\n$/, ' ;\n'),
  ),
  [
    placeOf(TIME, '  return format.format(new Date(sent));'),
    placeOf(APP, '  return ('),
    placeOf(MAIN, 'from={performance.now()}'),
    /web\/src\/state\/poll\.ts .*`bun fmt src check scripts e2e`/,
  ],
);
mistake('mistakes', 'the settings of the linter are broken', add(BUNFIG, '\n[lint\n'), [/bunfig\.toml/]);
mistake('mistakes', 'knip is not there', (at) => rmSync(path.join(at, 'web/node_modules/knip'), { recursive: true }), [/\bknip\b/]);
mistake('mistakes', 'the type check dies halfway', otherBun('[ "$1" = check ] && kill -9 $$'), [/bun check/], { more: withBin });
mistake('mistakes', 'a typo in an option of a tsconfig', swap('web/tsconfig.core.json', '"tsBuildInfoFile"', '"tsBuildInfoFil"'), [
  /web\/tsconfig\.core\.json.*tsBuildInfoFil\b/,
]);
mistake('mistakes', 'a tsconfig that others name is gone', (at) => rmSync(path.join(at, 'web/tsconfig.transport.json')), [
  /tsconfig\.transport\.json/,
]);
mistake(
  'mistakes',
  'a hint of knip next to an export that nobody uses',
  all((at) => rmSync(path.join(at, 'web/src/fonts.css')), add(KEPT, 'export const planted = 1;\n')),
  [/web\/knip\.json .*src\/fonts\.css/, /web\/src\/state\/promises\.ts:\d+ .*'planted'/],
);
mistake(
  'mistakes',
  'nobody has run `bun ci`',
  (at) => rmSync(path.join(at, 'web/node_modules'), { recursive: true }),
  [/not run because of this: static/],
  {
    also: (_, text) => (/rm -rf node_modules && bun ci/.test(LAST(text)) ? null : `the last line does not say \`bun ci\`\n${text}`),
  },
);

// ---- answers of the gate ----
let count = 0;
/** Runs a gate with parts that are made up: { name: { does: its code, read, ...more } }. */
const gateOf = (tools, options = {}) => {
  const home = path.join(lab.root, `made-up-${(count += 1)}`);
  const parts = Object.entries(tools).map(([name, { does, read = () => [], ...more }]) => {
    write(home, `${name}.mjs`, does);
    return [name, { tier: 0, step: 0, run: [path.join(home, `${name}.mjs`)], read, ...more }];
  });
  return gate('0', { parts: Object.fromEntries(parts), logs: path.join(home, 'logs'), ...options });
};
const answer = (name, ask) => define('answers', name, ask);
const problem = (more) => ({ part: 'demo', file: 'web/a.ts', line: 1, code: 'failed', text: 'bad', ...more });
/** The short text of a gate that has these problems. */
const said = (problems) => report({ tier: '0', problems, changed: new Map(), again: () => 'again', log: 'x.log' }).text;
const type = (code, text, line = 1) => problem({ part: 'type', file: 'web/src/a.ts', line, code, text });
const unfinished = (part) => problem({ part, file: null, line: 0, code: 'broken', text: 'the tool did not finish' });
const names = ({ text = '', wanted }) =>
  lacks(text, wanted).length === 0 ? null : `it does not name ${lacks(text, wanted).join(' ')}\n${text}`;

answer('a tool fails and nobody can read a problem out of it', async () => {
  const { code, text } = await gateOf({ demo: { does: 'console.log("new words of a new version"); process.exitCode = 1' } });
  return code === 1 && /demo\s+broken: .*exit 1.*new words/.test(text) ? null : `${code} ${text}`;
});
answer('a tool names a problem and ends as if all were well', async () => {
  const { code, text } = await gateOf({ demo: { does: '', read: () => [problem()] } });
  return code === 1 && text.includes('bad') ? null : `${code} ${text}`;
});
answer('a tool is killed, ends with 3 or does not start', async () => {
  const { code, text } = await gateOf({
    killed: { does: 'process.kill(process.pid, "SIGKILL")' },
    three: { does: 'process.exitCode = 3' },
    broken: { does: 'import "./none.mjs"' },
  });
  return code === 1
    ? names({ text, wanted: [/^\d\. killed\s+broken: /m, /^\d\. three\s+broken: /m, /^\d\. broken\s+broken: /m] })
    : `${code} ${text}`;
});
const PLANTED = { does: 'console.log("found one: demo\\nfound two: demo\\nok 2 planted, 0 wrong")', read: readLines('demo') };
answer('--verbose shows the output of a gate that has passed, and the verdict comes last', async () => {
  const [short, long] = [await gateOf({ demo: PLANTED }), await gateOf({ demo: PLANTED }, { isVerbose: true })];
  const wanted = /^## output of demo\nfound one: demo\nfound two: demo\nok 2 planted, 0 wrong\n\nok gate 0: .*$/;
  const isShort = short.code === 0 && /^ok gate 0: .*$/.test(short.text) && short.log === '';
  return isShort && long.code === 0 && wanted.test(long.text) && long.log === '' ? null : `${short.text}\n${long.code} ${long.text}`;
});
answer('what a planted bug has found is no problem when another one is missed', async () => {
  const does = 'console.log("found one: demo\\nWRONG two: nobody notices it\\nFAIL 2 planted, 1 wrong"); process.exitCode = 1';
  const { code, text } = await gateOf({ demo: { ...PLANTED, does } });
  return code === 1 && /: 1 cause\./.test(text) && !text.includes('found one') ? null : `${code} ${text}`;
});
answer('the output cannot be read at all', async () => {
  const { code, text } = await gateOf({ demo: { does: 'console.log("{")', read: (out) => [problem({ text: JSON.parse(out).text })] } });
  return code === 1 && /demo\s+broken: nobody can read its output/.test(text) ? null : `${code} ${text}`;
});
const command = (args, wanted = /^FAIL: .*$/) =>
  answer(`the command line ${JSON.stringify(args)}`, async () => {
    const { code, text } = await run(WEB, 'node', ['scripts/gate.mjs', ...args]);
    return code === 2 && wanted.test(text) && !text.includes('\n') ? null : `${code} ${text}`;
  });
for (const args of [
  [''],
  [],
  ['3'],
  ['0x1'],
  ['0', '--only'],
  ['0', '--only', 'nothing'],
  ['0', '--onyl', 'static'],
  ['0', 'rules'],
  ['1', '--wait', 'x'],
  ['merge', 'HEAD', 'main'],
  ['merged', 'HEAD'],
])
  command(args);
// Whoever gives an option that a gate does not know expects something that it does not do.
for (const [args, name] of [
  [['1', '--full'], 'full'],
  [['0', '--base', 'HEAD'], 'base'],
  [['1', '--base', 'HEAD'], 'base'],
  [['mutants', '--full'], 'full'],
  [['2', '--ci'], 'ci'],
  [['mutants', '--ci'], 'ci'],
  [['merge', '--ci'], 'ci'],
  [['merge', '--only', 'harness'], 'only'],
  [['merge', '--full'], 'full'],
  [['merge', '--verbose'], 'verbose'],
  [['2', '--swapped'], 'swapped'],
  [['2', '--json'], 'json'],
])
  command(args, new RegExp(`^FAIL: gate ${args[0]} takes no --${name}\\. Use: `));
command(['2', '--base', 'nothing'], /^FAIL: no commit is called 'nothing'\. /);
answer('the help names every gate and option, and nothing that only our own scripts use', async () => {
  const { text } = await run(WEB, 'node', ['scripts/gate.mjs']);
  const isWhole = ['<0|1|2|corpus|rules|mutants>', 'merge [<commit>]', '--only', '--verbose', '--wait', '--full', '--base', '--ci'].every(
    (one) => text.includes(one),
  );
  return isWhole && !/merged|--swapped|--json/.test(text) ? null : text;
});
answer('gate 2 in a repository without origin/main', async () => {
  const at = lab.clone('no-main');
  git(at, 'update-ref', '-d', 'refs/remotes/origin/main');
  const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', '2'], { more: SLOTS });
  return code === 2 && /^FAIL: origin\/main is not there, /.test(text) && !text.includes('\n') ? null : `${code} ${text}`;
});
answer('the newest log stays, although the clock has begun a new day', async () => {
  const logs = path.join(lab.root, 'midnight');
  for (let i = 10; i < 30; i += 1) write(logs, `20261226T2359${i}-0-7.log`, 'yesterday');
  const { text } = await gateOf({ demo: { does: 'process.exitCode = 1', read: () => [problem()] } }, { logs });
  const name = path.basename(/^log: (.*)$/m.exec(text)?.[1] ?? '');
  const left = readdirSync(logs);
  return left.includes(name) && left.length === 20 ? null : `${name} is ${left.includes(name) ? 'there' : 'gone'}, ${left.length} logs`;
});
const FIVE = ['alpha', 'beta', 'gamma', 'delta', 'epsilon'];
answer('five names that do not exist', () =>
  names({
    text: said(FIVE.map((name, i) => type('TS2304', `Cannot find name '${name}'.`, i + 1))),
    wanted: FIVE.map((name) => new RegExp(name)),
  }),
);
answer('five exports that one module has lost', () =>
  names({
    text: said(FIVE.map((name, i) => type('TS2305', `Module '"./words.ts"' has no exported member '${name}'.`, i + 1))),
    wanted: FIVE.map((name) => new RegExp(name)),
  }),
);
answer('a syntax error and two tools that did not finish', () =>
  names({
    text: said([
      { ...type('parse', "'}' expected."), part: 'lint' },
      type('TS1005', "'}' expected."),
      unfinished('knip'),
      unfinished('lockfile'),
    ]),
    wanted: [/knip/, /lockfile/, /: 3 causes/],
  }),
);
const MISFIT = type('TS2322', "Type 'string' is not assignable to type 'number'.", 9);
answer('a tool that did not finish hides no type error', () => names({ text: said([unfinished('knip'), MISFIT]), wanted: [/TS2322/] }));
answer('TS1484 is no syntax error, so it hides no type error', () =>
  names({ text: said([type('TS1484', "'Issue' is a type and must be imported using a type-only import"), MISFIT]), wanted: [/TS2322/] }),
);
answer('the place of an error behind a link', () => {
  const [real, link] = [path.join(lab.root, 'real'), path.join(lab.root, 'link')];
  mkdirSync(path.join(real, 'web/check'), { recursive: true });
  symlinkSync(real, link);
  const error = Object.assign(new Error('boom'), {
    stack: `Error: boom\n    at demo (${pathToFileURL(path.join(real, 'web/check/a.test.ts')).href}:7:3)`,
  });
  const { file, line } = readError('tests', 'demo', error, link);
  return file === 'web/check/a.test.ts' && line === 7 ? null : `${file}:${line}`;
});
// ---- what a gate says about a part that has passed, and what is no cause ----
const saying = (...lines) => `console.log(${JSON.stringify(lines.join('\n'))});`;
const { client, page } = PARTS;
const LEFT_OUT = [
  'walk: same input passed at 2026-01-20T08:00:00.000Z (8123 ms then, 4 ms to look)',
  'unrun: no line of core, state or transport has changed',
  'seeds: seed 4711 fails in the base too: demo rule at 900 ms',
  '  ok 812 tests, 1 only at the second try: a slow one',
];
answer('what was left out is said although the gate has passed', async () => {
  const silent = ['types: passed in 9 ms. ok 6', 'seeds: passed in 9 ms. Nothing here is new', '  found one: demo', 'ok, 30 ms'];
  const { code, text } = await gateOf({ client: { does: saying(...LEFT_OUT, ...silent), read: client.read, tells: client.tells } });
  const lines = text.split('\n');
  return code === 0 && isDeepStrictEqual(lines.slice(0, -1), LEFT_OUT) && lines.at(-1).startsWith('ok gate 0: ') ? null : `${code} ${text}`;
});
answer('no more than 20 of these lines, and how many more there are', async () => {
  const many = Array.from({ length: 23 }, (_, i) => `seeds: seed ${200 + i} fails in the base too: demo rule at 900 ms`);
  const { code, text } = await gateOf({ client: { does: saying(...many, 'ok, 3 ms'), read: client.read, tells: client.tells } });
  const lines = text.split('\n');
  return code === 0 && lines.length === 22 && lines[20] === '... and 3 more' ? null : `${code} ${text}`;
});
answer('the whole list of `mutants` is said', async () => {
  const list = Array.from({ length: 50 }, (_, i) => `survived core/ids.ts:${i + 1}:1 demo`);
  const last = 'ok 50 mutants: compiler 0, noticed 0, survived 50, not reached 0';
  const { code, text } = await gateOf({ mutants: { does: saying(...list, last), read: PARTS.mutants.read, tells: PARTS.mutants.tells } });
  return code === 0 && isDeepStrictEqual(text.split('\n').slice(0, -1), [...list, last]) ? null : `${code} ${text}`;
});
const CHANGED = [
  'changed web/.cache/looks/{base,head}/board.aria.txt: - - text: one | + - text: two',
  'changed web/.cache/looks/{base,head}/board.png',
];
answer('a picture that has changed is said, and it is no cause', async () => {
  const part = { read: page.read, tells: page.tells };
  const fine = await gateOf({
    page: { does: saying(...CHANGED, 'same the commit 1234567 has no web/', 'ok 8 files: flows 1.0'), ...part },
  });
  const isShown =
    fine.code === 0 && isDeepStrictEqual(fine.text.split('\n').slice(0, 2), CHANGED) && fine.text.includes('\nsame the commit');
  if (!isShown) return `${fine.code} ${fine.text}`;
  const logs = path.join(lab.root, 'page-logs');
  const does = `${saying(...CHANGED, 'web/e2e/flows.mjs  WRONG demo: seen', 'FAIL 8 files: flows 1.0')} process.exitCode = 1;`;
  const { code, text } = await gateOf({ page: { does, ...part } }, { logs });
  const log = readFileSync(path.join(logs, readdirSync(logs)[0]), 'utf8');
  const isRight = code === 1 && /^1\. web\/e2e\/flows\.mjs {2}failed: WRONG demo: seen$/m.test(text) && /: 1 cause\./.test(text);
  return isRight && !text.includes('changed web/') && CHANGED.every((line) => log.includes(line)) ? null : `${code} ${text}\n${log}`;
});
answer('the reason of exit 75 is the line that says so, and no planted bug with `load` in its name', async () => {
  const why = 'walk: NO RESULT in 9 ms: only 3 of 4 walks (no result, load 9.1 on 10 cores)';
  const does = `${saying(why, '  only 3 of 4 walks', '  found a page that loads forever: demo', 'NO RESULT, 9 ms')} process.exitCode = 75;`;
  const { code, text } = await gateOf({ client: { does, read: client.read } });
  return code === 75 && text.startsWith(`client: NO RESULT, neither passed nor failed. ${why}\n`) ? null : `${code} ${text}`;
});
answer('many parts in one slot have a short name and a whole reason, and all of them run again', () => {
  const all = Object.keys(PARTS).slice(0, 13);
  const text = `no cpu slot within 600 s; loadavg 31.22 28.10 22.71 on 10 cores`;
  const again = (list) => `gate 2 --only ${list.join(',')}`;
  const short = report({ tier: '2', problems: [], changed: new Map(), missing: [{ part: all.join(','), text }], again, log: '' }).text;
  const [first, second, last] = short.split('\n');
  return first.endsWith(text) && / and 10 more: NO RESULT, /.test(first) && second === `again: ${again(all)}` && last.length < 220
    ? null
    : short;
});
answer('a line that is cut has no temporary folder in it, not even half of one', () => {
  const file = `${tmpdir()}/merged/web/src/demo.ts`;
  // On Linux the whole name is often `/tmp`, shorter than a piece.
  const size = Math.min(8, tmpdir().length);
  const pieces = Array.from({ length: tmpdir().length - size + 1 }, (_, i) => tmpdir().slice(i, i + size));
  const wrong = [];
  for (let before = 0; before < 260; before += 1) {
    const text = `error: ${'x'.repeat(before)} ${file} and ${'more '.repeat(20)}`;
    for (const list of [[problem({ text })], judge('demo', { code: 3, text }, () => [], WEB)]) {
      const short = said(list);
      if (pieces.some((piece) => short.includes(piece))) wrong.push(`after ${before}: ${short.split('\n')[0]}`);
    }
  }
  return wrong.length === 0 ? null : `${wrong.length} lines\n${wrong.slice(0, 5).join('\n')}`;
});
answer('a temporary folder behind a link is hidden under both of its names', () => {
  const [folder, link] = [path.join(lab.root, 'temp-real'), path.join(lab.root, 'temp-link')];
  mkdirSync(folder);
  symlinkSync(folder, link);
  const real = realpathSync(folder);
  const text = `error: ${real}/a.ts and ${link}/b.ts`;
  const before = process.env.TMPDIR;
  // Other cases run at the same time and read this too, so nothing may wait before it is back.
  try {
    process.env.TMPDIR = link;
    const wrong = [[problem({ text })], judge('demo', { code: 3, text }, () => [], WEB)]
      .map(said)
      .filter((short) => !short.includes('error: <temp>/a.ts and <temp>/b.ts') || short.includes(real) || short.includes(link));
    return wrong.length === 0 ? null : wrong.join('\n');
  } finally {
    if (before === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = before;
  }
});
/** Every reason of check/mutate.mjs. Without a place the whole reason has to be there. */
const REASONS = (file) => [
  [`nobody checks ${file}: write it into check/judges.mjs`, `web/src/${file}`],
  ['the unchanged copy does not compile: src/core/ids.ts(3,1): error TS2322: demo'],
  [`the check contract does not accept the unchanged ${file}: demo reason`],
  ['the planted type error was not reported'],
  ['a message without a mutant: error TS5083: demo'],
  [`no test runs this: ${file}:3:14 "return m * 2;" -> ""`, `web/src/${file}:3`],
  [`--lines ${file}:9-9: no such lines. It has to be <file below src/>:<first>-<last>`],
];
for (const file of ['core/ids.ts', 'core/a-b.ts', 'core/a b.ts'])
  answer(`every reason why mutants fails, with ${file}`, async () => {
    const wrong = [];
    for (const [reason, place = 'mutants'] of REASONS(file)) {
      const last = 'FAIL 0 mutants: compiler 0, noticed 0, survived 0, not reached 0';
      const does = `${saying(`survived ${file}:1:1 demo`, `WRONG ${reason}`, last)} process.exitCode = 1;`;
      const { code, text } = await gateOf({ mutants: { does, read: readMutants } });
      const [first] = text.split('\n');
      const isWhole = reason.startsWith('no test') ? first.endsWith('no test runs this: "return m * 2;" -> ""') : first.endsWith(reason);
      const isRight = code === 1 && first.startsWith(`1. ${place}  `) && isWhole && /: 1 cause\./.test(text);
      if (!isRight) wrong.push(`${code} ${text}`);
    }
    return wrong.length === 0 ? null : wrong.join('\n');
  });
answer('a file with a blank in its name is one of the changed files', async (at) => {
  write(at, 'web/src/core/a b.ts', 'export const one = 1;\n');
  commit(at);
  edit(at, 'web/src/core/a b.ts', (text) => `${text}const two: number = 'x';\n`);
  const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', '0', '--only', 'static']);
  git(at, 'reset', '-q', '--hard', 'origin/main');
  return code === 1 && /web\/src\/core\/a b\.ts:2 /.test(text) ? null : `${code} ${text}`;
});

// A script that ends without its last line has not said that it has done its work, and one that says `ok` and fails has not either.
for (const [reader, read, bad, good = 'ok: 1 file'] of [
  ['readLines', readLines('demo'), 'web/a.ts:3  bad\\nFAIL 1 wrong'],
  ['readStatic', readStatic, 'src/a.ts:3 bad\\nFAIL 1: 1 file'],
  [
    'readTests',
    readTests('demo'),
    String.raw`{\"test\":\"web/a.ts:3 bad\",\"error\":{\"message\":\"bad\",\"stack\":\"\"}}\nFAIL 1 of 1 tests`,
  ],
  ['readSkipped', readSkipped, 'walk: FAILED in 9 ms: web/a.ts:3 is bad\\nFAIL, 9 ms'],
  ['readMutants', readMutants, 'WRONG no test runs this: core/a.ts:3:1 bad\\nFAIL 1 mutants: compiler 0'],
  ['readSkills', readSkills('harness/skills'), 'skills-ctl: 1 problem in skills [skills_invalid]\\ndemo/a.ts:3: bad [demo]', 'ok 1 skill'],
])
  for (const [name, does, wanted] of [
    ['no verdict and exit 0', '', /demo\s+broken: exit 0, but it printed no verdict/],
    ['half of the work and exit 0', 'console.log("working")', /demo\s+broken: exit 0, but it printed no verdict/],
    ['no verdict and exit 1', 'process.exitCode = 1', /demo\s+broken: exit 1, but it printed no verdict/],
    ['`ok` and exit 1', `console.log("${good}"); process.exitCode = 1`, /demo\s+broken: exit 1, and its output names no problem/],
    ['`FAIL` and exit 0', `console.log("${bad}")`, /a\.ts:3 .*\bbad/],
  ])
    answer(`${reader}: ${name}`, async () => {
      const { code, text } = await gateOf({ demo: { does, read } });
      return code === 1 && wanted.test(text) ? null : `${code} ${text}`;
    });
answer('a line that only begins like a verdict is none', () => {
  const isVerdict = (text) => judge('demo', { code: 0, text }, readLines('demo'), WEB).length === 0;
  const wrong = [
    ...['ok', 'ok 3 cases', 'ok: demo', 'ok, 12 ms'].filter((line) => !isVerdict(line)),
    ...['ok.ts: half a line', 'ok-demo', 'okay', 'FAIL-demo', 'FAIL.ts: demo'].filter((line) => {
      const [first] = judge('demo', { code: 0, text: line }, readLines('demo'), WEB);
      return !first?.text.includes('it printed no verdict');
    }),
  ];
  return wrong.length === 0 ? null : wrong.join('\n');
});
const processes = async (word) =>
  (await run(WEB, 'ps', ['-A', '-ww', '-o', 'command='])).text.split('\n').filter((line) => line.includes(word));
const isSoon = async (is) => {
  for (let i = 0; i < 100; i += 1) {
    if (await is()) return true;
    await delay(50);
  }
  return false;
};
answer('a part that never ends: no result, the load, and no process left', async () => {
  const child = path.join(lab.root, 'never-ends.mjs');
  writeFileSync(child, 'setInterval(() => {}, 1000)');
  const does = `import { spawn } from 'node:child_process';\nspawn(process.execPath, [${JSON.stringify(child)}]);\nsetInterval(() => {}, 1000)`;
  const { code, text } = await gateOf({ slow: { does, limit: 1 } });
  const isGone = await isSoon(async () => (await processes(child)).length === 0);
  return code === 75 && /^slow: NO RESULT, .*no answer in 1 s; loadavg [\d. ]+ on \d+ cores/.test(text) && isGone
    ? null
    : `${code} ${text}`;
});
answer('SIGTERM: exit 143, and no process and no temporary folder is left', async (at) => {
  const temp = path.join(lab.root, 'signal');
  mkdirSync(temp);
  otherBun('[ "$1" = check ] && exec sleep 60')(at); // so the gate is surely in the middle of its work
  const child = spawn('node', ['web/scripts/gate.mjs', '0', '--only', 'static'], {
    cwd: at,
    stdio: 'ignore',
    env: { ...process.env, ...withBin(at), TMPDIR: temp },
  });
  const ended = new Promise((resolve) => child.once('close', resolve));
  /** The part has a process group of its own, with every tool that it has started. */
  let group = null;
  const members = async () => {
    const all = (await run(at, 'ps', ['-A', '-ww', '-o', 'ppid=,pgid=,command='])).text.split('\n').map((line) => line.trim().split(/\s+/));
    group ??= all.find(([parent]) => parent === String(child.pid))?.[1] ?? null;
    return all.filter(([, one]) => one === group).map(([, , ...words]) => words.join(' '));
  };
  const hasBegun = await isSoon(async () => (await members()).includes('sleep 60'));
  child.kill();
  const code = await ended;
  // The system needs some milliseconds to put a dead process away. What the gate has forgotten would sleep for a minute.
  await isSoon(async () => (await members()).length === 0);
  const left = [...(await members()), ...readdirSync(temp)];
  return hasBegun && code === 143 && left.length === 0 ? null : `begun: ${hasBegun}, exit ${code}, left: ${left.join(', ') || 'nothing'}`;
});

// ---- slots and limits. These gates have slots of their own, because this script may hold one of the slots of this machine ----
const SLOTS = { SLOT_LOCK_DIR: path.join(lab.root, 'slots') };
answer('--ci has no limit: a gate whose parts have 1 ms passes with it, and has no result without it', async (at) => {
  edit(at, 'web/scripts/gate.mjs', (text) =>
    text.replaceAll(/\blimit: 30\b/g, 'limit: 0.001').replace(/(?<=^const LIMIT = ).*(?=;$)/m, '{ 0: 0.001, 1: 0.001 }'),
  );
  const [ci, here] = [await run(at, 'node', ['web/scripts/gate.mjs', '1', '--ci'], { limit: 240 }), await gate1(at)];
  return ci.code === 0 && /^ok gate 1: /.test(LAST(ci.text)) && here.code === 75 && /no answer in 0\.001 s; loadavg /.test(here.text)
    ? null
    : `with --ci: ${ci.code} ${ci.text}\nwithout it: ${here.code} ${here.text}`;
});
answer('--wait 1 when nobody gives a slot back: no result within 3 s, and the load', async (at) => {
  const more = { SLOT_LOCK_DIR: path.join(at, 'web/.cache/slots') };
  const holds = ['cpu', '--wait', '0', '--', 'node', '-e', "console.log('held'); setInterval(() => {}, 1000)"];
  const holders = Array.from({ length: POOLS.cpu }, () =>
    spawn('node', ['harness/bin/slot-lock.mjs', '--pool', ...holds], { cwd: at, env: { ...env, ...more } }),
  );
  try {
    await Promise.all(holders.map(({ stdout }) => new Promise((resolve) => stdout.once('data', resolve))));
    const wrong = [];
    for (const args of [['1'], ['corpus', '--only', 'types']]) {
      const { code, text, seconds } = await run(at, 'node', ['web/scripts/gate.mjs', ...args, '--wait', '1'], { more });
      const isRight = code === 75 && seconds < 3 && /no cpu slot within 1 s\b.*loadavg [\d. ]+ on \d+ cores/.test(text);
      if (!isRight) wrong.push(`${args.join(' ')}: ${code} in ${seconds.toFixed(1)} s, ${text}`);
    }
    return wrong.length === 0 ? null : wrong.join('\n');
  } finally {
    await Promise.all(holders.map((child) => new Promise((resolve) => child.once('close', resolve).kill())));
  }
});
answer('SIGKILL in the middle of a part with a slot: nothing of the part is left after 2 s', async (at) => {
  const child = spawn('node', ['web/scripts/gate.mjs', 'corpus', '--only', 'types'], {
    cwd: at,
    stdio: 'ignore',
    env: { ...env, ...SLOTS },
  });
  const table = async () =>
    (await run(at, 'ps', ['-A', '-ww', '-o', 'pid=,ppid=,pgid=,stat=,command='])).text.split('\n').map((line) => {
      const [pid, parent, group, state, ...words] = line.trim().split(/\s+/);
      return { pid, parent, group, state, command: words.join(' ') };
    });
  /** The part has a process group of its own, which slot-lock has made. */
  let group = null;
  const members = async () => {
    const all = await table();
    const lock = all.find(({ parent, command }) => parent === String(child.pid) && command.includes('slot-lock.mjs'));
    group ??= all.find(({ parent, pid }) => parent === lock?.pid && pid !== lock.pid)?.group ?? null;
    return all.filter((one) => one.group === group && !/[EZ]/.test(one.state)).map(({ command }) => command);
  };
  const hasBegun = await isSoon(async () => (await members()).some((command) => /\bknip|\btsc\b|\bbun\b/.test(command)));
  child.kill('SIGKILL');
  const killed = performance.now();
  await isSoon(async () => (await members()).length === 0);
  const seconds = (performance.now() - killed) / 1000;
  const left = await members();
  return hasBegun && seconds < 2 && left.length === 0
    ? null
    : `begun: ${hasBegun}, ${seconds.toFixed(1)} s, left: ${left.join('\n') || 'nothing'}`;
});

answer('`again:` repeats the same command, with its options', async (at) => {
  add(POLL, 'const planted: number = 1;\n')(at);
  const words = ['--full', '--base', 'HEAD', '--wait', '30'];
  const first = await run(at, 'node', ['web/scripts/gate.mjs', '2', '--only', 'static', ...words], { more: SLOTS });
  const [, again] = /^again: node (.*)$/m.exec(first.text) ?? [];
  if (first.code !== 1 || again !== `web/scripts/gate.mjs 2 --only static ${words.join(' ')}`) return `${first.code} ${first.text}`;
  const second = await run(at, 'node', again.split(' '), { more: SLOTS });
  const causesOf = ({ text }) => text.split('\n').filter((line) => /^\d+\. |^FAIL/.test(line));
  if (second.code !== 1 || !isDeepStrictEqual(causesOf(first), causesOf(second))) return `again: ${second.code} ${second.text}`;
  edit(at, 'web/scripts/gate.mjs', (text) => text.replace(/(?<=^const LIMIT = ).*(?=;$)/m, '{ 0: 0.001, 1: 0.001 }'));
  const open = await run(at, 'node', ['web/scripts/gate.mjs', '2', '--only', 'worlds-1', ...words], { more: SLOTS });
  return open.code === 75 && open.text.includes(`\nagain: node web/scripts/gate.mjs 2 --only worlds-1 ${words.join(' ')}\n`)
    ? null
    : `${open.code} ${open.text}`;
});

// ---- which parts gate 2 has. It names them when it gets a wrong one, and runs nothing then ----
const partsAt = async (at, ...words) => {
  const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', '2', ...words, '--only', '?']);
  if (code !== 2) throw new Error(`${code} ${text}`);
  return /Its parts: (.*)$/.exec(text)[1].split(', ');
};
const ALWAYS = Object.keys(PARTS).filter((name) => PARTS[name].tier <= 2 && !PARTS[name].isNeeded);
const isSame = (one, other) => isDeepStrictEqual(one.toSorted(), other.toSorted());
/** [file, the parts that only run because of it] */
const WATCHED = {
  'web/src/core/ids.ts': [],
  'web/check/new.test.ts': [],
  'harness/lib/dag.mjs': [],
  'web/bunfig.toml': ['settings'],
  'web/knip.json': ['settings'],
  'web/package.json': ['settings'],
  'web/tsconfig.ui.json': ['settings'],
  'web/tsconfig.new.json': ['settings'],
  'web/rules/samples/new.ts': ['settings'],
  'web/scripts/static.mjs': ['settings', 'base-cases'],
  'web/scripts/gate.mjs': ['gate-cases', 'merge-cases', 'stop-cases'],
  'web/scripts/report.mjs': ['gate-cases'],
  'web/scripts/merge.mjs': ['merge-cases', 'stop-cases'],
  'web/scripts/skip.mjs': ['skip-cases'],
  'web/scripts/unrun.mjs': ['skip-cases'],
  'web/scripts/base.mjs': ['base-cases'],
  'web/e2e/looks.mjs': ['base-cases'],
  'web/e2e/run.mjs': ['gate-cases'],
  'web/scripts/lockfile.mjs': ['lockfile-cases', 'stop-cases'],
  'web/scripts/build.mjs': ['build-cases'],
  'web/check/explore.ts': ['explorer-cases'],
  'web/scripts/slot.mjs': ['slot-cases', 'stop-cases'],
  'web/scripts/part.mjs': ['slot-cases', 'stop-cases'],
  'web/scripts/shell.mjs': ['slot-cases', 'probe-cases'],
  'web/e2e/probes.mjs': ['probe-cases'],
  'web/e2e/probe-pages.mjs': ['probe-cases'],
  'web/bun.lock': ['probe-cases'],
  'web/check/lab.mjs': Object.keys(PARTS).filter((name) => name.endsWith('-cases')),
  ...Object.fromEntries(
    ['merge', 'gate', 'stop', 'skip', 'lockfile', 'base', 'build', 'explorer', 'slot'].map((name) => [
      `web/check/${name}-cases.mjs`,
      [`${name}-cases`],
    ]),
  ),
  'web/e2e/probe-cases.mjs': ['probe-cases'],
  // The built page is committed as soon as one of its files is there.
  'harness/dashboard/public/app.js': ['committed'],
  'harness/dashboard/public/third-party-notices.txt': ['committed'],
};
answer('gate 2 has the tests of what this branch changes', async (at) => {
  const wrong = [];
  const none = await partsAt(at);
  if (!isSame(none, ALWAYS)) wrong.push(`nothing has changed: ${none.join(', ')}`);
  for (const [file, wanted] of Object.entries(WATCHED)) {
    const real = path.join(at, file);
    const before = existsSync(real) ? readFileSync(real) : null;
    write(at, file, `${before ?? ''}\n`);
    const found = await partsAt(at);
    if (before === null) rmSync(real);
    else writeFileSync(real, before);
    if (!isSame(found, [...ALWAYS, ...wanted])) wrong.push(`${file}: ${found.filter((name) => !ALWAYS.includes(name)).join(', ')}`);
  }
  return wrong.length === 0 ? null : wrong.join('\n');
});
answer('a change that is committed counts as well, against the commit that --base names', async (at) => {
  edit(at, 'web/scripts/build.mjs', (text) => `${text}\n`);
  commit(at);
  const [branch, none] = [await partsAt(at), await partsAt(at, '--base', 'HEAD')];
  git(at, 'reset', '-q', '--hard', 'origin/main');
  return isSame(branch, [...ALWAYS, 'build-cases']) && isSame(none, ALWAYS) ? null : `${branch.join(', ')}\n${none.join(', ')}`;
});
answer('when git cannot say what has changed, everything runs', () => {
  const left = Object.entries(PARTS).filter(
    ([name, { isNeeded }]) => /-cases$|^settings$/.test(name) && !isNeeded({ base: 'f'.repeat(40) }),
  );
  return left.length === 0 ? null : left.map(([name]) => name).join(', ');
});

// ---- e2e/run.mjs with tests that only say when they begin and end ----
const madeUp = (home, { slow = {}, more = {} } = {}) => {
  for (const file of ['e2e/run.mjs', 'scripts/tied.mjs', 'scripts/busy.mjs']) write(home, file, source(`web/${file}`));
  const does = (name, wait) => `import { appendFileSync } from 'node:fs';
const test = async (body) => body();
const say = (what) => appendFileSync(${JSON.stringify(path.join(home, 'times'))}, \`${name} \${what} \${process.argv.length}\\n\`);
say('begins');
await test(() => new Promise((resolve) => setTimeout(resolve, ${wait})));
say('ends');
console.log('ok 1 checks, 0 wrong');
`;
  const names = ['access', 'faults', 'flows', 'libraries', 'looks', 'probe-cases', 'remount', 'shell-cases', 'speed'];
  for (const name of names) write(home, `e2e/${name}.mjs`, more[name] ?? does(name, slow[name] ?? 20));
  for (const [name, text] of Object.entries(more)) if (!names.includes(name)) write(home, `e2e/${name}.mjs`, text);
  return () => readFileSync(path.join(home, 'times'), 'utf8').trim().split('\n');
};
const runAt = (home, ...words) => run(home, 'node', ['e2e/run.mjs', ...words]);
answer('e2e/run.mjs: every test once, two at a time, and `libraries` after `access`', async () => {
  const home = path.join(lab.root, 'e2e-order');
  const timesOf = madeUp(home, { slow: { access: 900, faults: 100 } });
  const { code, text } = await runAt(home, '--base', 'demo');
  const times = timesOf();
  const begun = times.filter((line) => line.includes(' begins ')).map((line) => line.replace(' begins', ''));
  // The number says how many arguments a test got: only the second `looks` gets --base.
  const wanted = ['access 2', 'faults 2', 'flows 2', 'libraries 2', 'looks 2', 'looks 4', 'remount 2', 'shell-cases 2'];
  let [open, most] = [0, 0];
  for (const line of times) most = Math.max(most, (open += line.includes(' begins ') ? 1 : -1));
  const isAfter = times.indexOf('libraries begins 2') > times.indexOf('access ends 2');
  return code === 0 && isSame(begun, wanted) && most === 2 && isAfter && /^ok 8 files: /.test(LAST(text))
    ? null
    : `${code} ${text}\n${times.join('\n')}`;
});
answer('e2e/run.mjs: a test that nobody has written into it', async () => {
  const home = path.join(lab.root, 'e2e-lost');
  madeUp(home, { more: { 'new-one': 'await test(async () => {});\n', helper: '// await test(\nexport const one = 1;\n' } });
  const { code, text } = await runAt(home);
  const lost = text.split('\n').filter((line) => line.startsWith('web/e2e/'));
  return code === 1 && lost.length === 1 && lost[0].startsWith('web/e2e/new-one.mjs  is a test that nobody runs')
    ? null
    : `${code} ${text}`;
});
answer('e2e/run.mjs: what it says about a test that fails, has no result or has news', async () => {
  const home = path.join(lab.root, 'e2e-words');
  const ending = (code, ...lines) => `${saying(...lines)} process.exitCode = ${code};\n`;
  const looks = ending(0, CHANGED[0], 'other words', 'ok 1 checks, 0 wrong');
  const busy = ending(75, 'NO RESULT the base is not built (no result, load 9.1 on 10 cores)');
  madeUp(home, { more: { looks, remount: busy } });
  const open = await runAt(home);
  const lines = open.text.split('\n');
  const isSaid =
    lines.includes(CHANGED[0]) && lines.some((line) => line.startsWith('web/e2e/remount.mjs  NO RESULT the base is not built'));
  const isOpen = open.code === 75 && isSaid && lines.length === 3 && LAST(open.text).startsWith('NO RESULT 7 files: ');
  if (!isOpen) return `${open.code} ${open.text}`;
  madeUp(home, {
    more: {
      looks: ending(1, CHANGED[0], 'other words', 'WRONG demo: seen', 'FAIL 1 checks, 1 wrong'),
      remount: busy,
      flows: 'throw new Error("demo");\n',
    },
  });
  const { code, text } = await runAt(home);
  const isRight = text.split('\n').includes('web/e2e/looks.mjs  WRONG demo: seen') && text.split('\n').includes(CHANGED[0]);
  return code === 1 && isRight && /^web\/e2e\/flows\.mjs {2}/m.test(text) && !text.includes('other words') ? null : `${code} ${text}`;
});
answer('e2e/run.mjs is killed: its tests end too', async () => {
  const home = path.join(lab.root, 'e2e-killed');
  madeUp(home, { slow: { faults: 60_000, access: 60_000 } });
  const child = spawn('node', ['e2e/run.mjs'], { cwd: home, stdio: 'ignore', env });
  const mine = async () => (await processes(path.join(home, 'e2e/'))).filter((line) => !line.includes('run.mjs'));
  const hasBegun = await isSoon(async () => (await mine()).length === 2);
  child.kill('SIGKILL');
  const isGone = await isSoon(async () => (await mine()).length === 0);
  return hasBegun && isGone ? null : `begun: ${hasBegun}, left: ${(await mine()).join(', ')}`;
});

// ---- settings: the name and both values ----
const setting = (file, from, to, name, is) =>
  mistake('settings', `${file.slice(4)}: ${name} is ${is}`, swap(file, from, to), [
    new RegExp(`${RegExp.escape(file)}.* ${RegExp.escape(name)} is ${RegExp.escape(is)}, rules/settings\\.json says `),
  ]);
for (const flag of [
  ...['strict', 'noUncheckedIndexedAccess', 'exactOptionalPropertyTypes', 'noPropertyAccessFromIndexSignature', 'noImplicitReturns'],
  ...['noFallthroughCasesInSwitch', 'noImplicitOverride', 'noUnusedLocals', 'noUnusedParameters', 'erasableSyntaxOnly'],
  ...['verbatimModuleSyntax', 'isolatedModules', 'allowImportingTsExtensions'],
])
  setting(BASE, `"${flag}": true`, `"${flag}": false`, flag, 'false');
setting(BASE, '"skipLibCheck": false', '"skipLibCheck": true', 'skipLibCheck', 'true');
setting(BASE, '"module": "nodenext"', '"module": "preserve"', 'module', '"preserve"');
setting(BASE, '"lib": ["es2026"]', '"lib": ["esnext"]', 'lib', '["esnext"]');
for (const [from, to, name, is] of [
  ['env = false', 'env = true', 'env', 'true'],
  ['exact = true', 'exact = false', 'install exact', 'false'],
  ['ignoreScripts = true', 'ignoreScripts = false', 'install ignoreScripts', 'false'],
  ['minimumReleaseAge = "7d"', 'minimumReleaseAge = "1d"', 'install minimumReleaseAge', '"1d"'],
  ['linker = "hoisted"', 'linker = "isolated"', 'install linker', '"isolated"'],
  ['scanner = "./scripts/lockfile.mjs"', 'scanner = "./scripts/report.mjs"', 'install security scanner', '"./scripts/report.mjs"'],
  ['dir = "~/Library/Caches/ck-dashboard-gate/bun"', 'dir = "/tmp/demo"', 'install cache dir', '"/tmp/demo"'],
  ['typeCheck = true', 'typeCheck = false', 'lint typeCheck', 'false'],
  ['inlineConfig = false', 'inlineConfig = true', 'lint inlineConfig', 'true'],
  ['maxWarnings = 0', 'maxWarnings = 9', 'lint maxWarnings', '9'],
  ['singleQuote = true', 'singleQuote = false', 'fmt singleQuote', 'false'],
  ['printWidth = 140', 'printWidth = 100', 'fmt printWidth', '100'],
  ['\nconfig = false', '\nconfig = true', 'fmt config', 'true'],
  ['editorconfig = false', 'editorconfig = true', 'fmt editorconfig', 'true'],
  ['ignorePath = ["/dev/null"]', 'ignorePath = [".gitignore"]', 'fmt ignorePath', '[".gitignore"]'],
  [/(?<=\[fmt\][^]*)ignorePatterns = .*/, 'ignorePatterns = ["/src/"]', 'fmt ignorePatterns', '["/src/"]'],
  // One more exception makes a rule weaker, and no sample would show it.
  [
    'checksVoidReturn = { attributes = true }',
    'checksVoidReturn = { attributes = false }',
    'lint rules @typescript-eslint/no-misused-promises',
    '["error",{"checksVoidReturn":{"attributes":false}}]',
  ],
])
  setting(BUNFIG, from, to, name, is);
setting(KNIP, '"check/**/*.{ts,mjs}", ', '', 'project', '["src/**/*.{ts,tsx,css}","e2e/**/*.{ts,tsx,mjs}","scripts/**/*.mjs"]');
mistake(
  'settings',
  'the copy of a list in one override has lost Select',
  swap(BUNFIG, /(?<=files = \["src\/ui\/hooks\/\*\*"\][^]*?)\{ name = "@base-ui\/react\/select"[^}]*\}, /, ''),
  [/web\/bunfig\.toml .*override src\/ui\/hooks\/\*\*, no-restricted-imports lost/],
);

/** Every rule that is on, switched off and lowered to a warning, for all files and in each override. The comparison alone has to notice. */
define('lowered rules', 'every rule, everywhere', async () => {
  const toml = await run('/', 'bun', ['-e', 'process.stdout.write(JSON.stringify(Bun.TOML.parse(await Bun.stdin.text())))'], {
    input: source(BUNFIG),
  });
  const config = JSON.parse(toml.text);
  const spots = [{ files: ['every file'], rules: config.lint.rules }, ...config.lint.overrides];
  const levelOf = (value) => [value].flat()[0];
  const on = new Set(spots.flatMap(({ rules }) => Object.keys(rules).filter((rule) => levelOf(rules[rule]) !== 'off')));
  const missed = settings(WEB, config);
  let tried = 0;
  for (const { files, rules } of spots) {
    const before = { ...rules };
    for (const rule of on)
      for (const level of ['off', 'warn'].filter((one) => one !== levelOf(before[rule]))) {
        rules[rule] = level === 'warn' && Array.isArray(before[rule]) ? before[rule].with(0, level) : level;
        tried += 1;
        if (settings(WEB, config).length === 0) missed.push(`${files.join(' ')}: ${rule} is ${level}`);
        if (Object.hasOwn(before, rule)) rules[rule] = before[rule];
        else delete rules[rule];
      }
    if (!isDeepStrictEqual(rules, before)) missed.push(`${files.join(' ')}: this case has not put everything back`);
  }
  if (on.size < 50 || spots.length < 12) missed.push(`only ${on.size} rules in ${spots.length} places`);
  console.log(`${tried} times a rule was lowered: ${on.size} rules in ${spots.length} places`);
  return missed.length === 0 ? null : missed.join('\n');
});

// ---- files that hide an error, and files that may not be there ----
const HIDDEN = 'export const planted = (): number => Math.random();\n';
/** The file is there, and still the lint error and the export that nobody uses are both named. */
const hides = (file, text) =>
  mistake('files', `${file} hides nothing`, all(create(`web/${file}`, text), add(KEPT, HIDDEN)), [
    new RegExp(`${afterLast(KEPT).source}.*no-restricted-properties`),
    /'planted'/,
  ]);
hides('.oxlintrc.json', '{}\n');
hides('.gitignore', 'src\n');
hides('eslint-suppressions.json', '{ "src/state/promises.ts": { "no-restricted-properties": { "count": 1 } } }\n');
hides('.knip-suppressions.json', '{ "exports": { "src/state/promises.ts": ["planted"] } }\n');
// bunfig.toml says nothing about `semi`, so a formatter that reads this file finds nothing wrong in a file without semicolons.
const NO_SEMI = '{ "overrides": [{ "files": "e2e/plants.tsx", "options": { "semi": false } }] }\n';
for (const [file, text] of [
  ['.prettierrc', NO_SEMI],
  ['.prettierignore', 'e2e\n'],
])
  mistake(
    'files',
    `${file} hides nothing`,
    all(create(`web/${file}`, text), (at) => edit(at, 'web/e2e/plants.tsx', (old) => old.replaceAll(/;$/gm, ''))),
    [/web\/e2e\/plants\.tsx {2}format: not formatted/],
  );
mistake(
  'files',
  '`preload` in bunfig.toml',
  all(
    create('web/scripts/first.mjs', "console.log('first');\n"),
    swap(BUNFIG, 'env = false', 'env = false\npreload = ["./scripts/first.mjs"]'),
  ),
  [/web\/bunfig\.toml .*preload is \["\.\/scripts\/first\.mjs"\], rules\/settings\.json says nothing/],
);
const link = (file, to) => (at) => symlinkSync(to, path.join(at, 'web', file));
/** The file and the reason, because knip may name the same file for another one. */
const forbidden = (file, plant, why) =>
  mistake('files', `${file} may not be there`, plant, [new RegExp(RegExp.escape(`web/${file}  setting: ${why}`))]);
for (const [file, to] of [
  ['src/ui/link.ts', './time.ts'],
  ['check/link.mjs', '../scripts/report.mjs'],
  ['scripts/link.mjs', './report.mjs'],
  ['e2e/link.mjs', './open.mjs'],
])
  forbidden(file, link(file, to), 'a link. The rules follow the path');
for (const folder of ['src', 'check', 'scripts', 'e2e'])
  forbidden(`${folder}/tsconfig.json`, create(`web/${folder}/tsconfig.json`, '{}\n'), 'settings and packages lie in web/ only');
for (const file of ['tool.mjs', 'tools/tool.mjs'])
  forbidden(file, create(`web/${file}`, 'console.log(1);\n'), 'no rule reads code outside of src/');
for (const [file, why] of [
  ['src/sneaky.tsx', 'belongs to no layer'],
  ['src/extra/a.ts', 'belongs to no layer'],
  ['src/state/old.js', 'the rules and knip.json name only .ts'],
  ['src/state/more.d.ts', 'nobody checks what a .d.ts says'],
])
  forbidden(
    file,
    create(`web/${file}`, file.endsWith('.d.ts') ? 'export declare const planted: number;\n' : 'export const planted = 1;\n'),
    why,
  );
mistake(
  'files',
  '`imports` in package.json',
  swap(PACKAGE, '  "type": "module",', '  "type": "module",\n  "imports": { "#demo": "./src/core/ids.ts" },'),
  [/web\/package\.json .*imports is \{"#demo":/],
);
mistake(
  'files',
  '`knip` in package.json',
  swap(PACKAGE, '  "type": "module",', '  "type": "module",\n  "knip": { "ignore": ["src/**"] },'),
  [/web\/package\.json .*knip is \{"ignore":/],
);
// The lockfile part refuses it first. The rules know a package by its name, so they have to refuse it too.
define('files', 'an alias of a package', async (at) => {
  swap(PACKAGE, '"valibot": "1.6.0"', '"valibot": "npm:demo-valibot@1.6.0"')(at);
  const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', '0', '--only', 'static']);
  const isNamed = /web\/package\.json .*valibot is npm:demo-valibot@1\.6\.0\. The rules know a package by its own name/.test(text);
  return code === 1 && isNamed ? null : `exit ${code}\n${text}`;
});
fine(
  'files',
  'a folder of ui/ may be called web/',
  all(
    create('web/src/ui/web/panel.tsx', 'export const Panel = () => <p>로드맵</p>;\n'),
    swap(APP, "import { clockText } from './time.ts';", "import { clockText } from './time.ts';\nimport { Panel } from './web/panel.tsx';"),
    swap(APP, '로드맵</h1>', '로드맵</h1>\n      <Panel />'),
  ),
);
fine(
  'files',
  'a .md file may show a regular expression',
  create('web/NOTES.md', 'The pattern `/\\b7/` finds a seven at the start of a word, and so does /\\b7/.\n'),
);

// ---- signs and comments that are forbidden. None of them may be written out here ----
const POINTS = [0x2013, 0x2014, 0x2015, 0xb7, 0x2022, 0x2219, 0x22c5, 0x2027, 0x30fb, 0x318d, 0xff65];
const [DASH, HEX] = [String.fromCodePoint(0x2014), (0x2014).toString(16)];
const IGNORE = ['prettier', 'ignore'].join('-');
const signed = (what, file, plant, line, why = 'use a comma') =>
  mistake('texts', `${what} in ${path.basename(file)}`, plant, [new RegExp(RegExp.escape(`${file}:${line}  setting: ${why}`))]);
const css = source('web/src/app.css').split('\n').length;
signed('a dash', 'web/src/app.css', add('web/src/app.css', `/* a ${DASH} b */\n`), css);
signed('the number of a dash', 'web/src/app.css', add('web/src/app.css', `main::after {\n  content: '\\${HEX}';\n}\n`), css + 1);
signed('a comment for the formatter', 'web/src/app.css', add('web/src/app.css', `/* ${IGNORE} */\n`), css, 'rules are not switched off');
for (const [kind, wrap] of [
  ['html', (text) => `<!doctype html>\n<p>${text}</p>\n`],
  ['svg', (text) => `<svg xmlns="http://www.w3.org/2000/svg">\n  <title>${text}</title>\n</svg>\n`],
  ['md', (text) => `# Notes\n${text}\n`],
]) {
  const file = `web/notes.${kind}`;
  signed('a dash', file, create(file, wrap(`a ${DASH} b`)), 2);
  signed('the name of a dash', file, create(file, wrap(`a ${['&', 'mdash', ';'].join('')} b`)), 2);
  signed('the number of a dash', file, create(file, wrap(`a ${['&', '#x', HEX, ';'].join('')} b`)), 2);
  signed('a comment for the formatter', file, create(file, wrap(`<!-- ${IGNORE} -->`)), 2, 'rules are not switched off');
}
signed('a dash', 'web/notes.json', create('web/notes.json', `{\n  "a": "${DASH}"\n}\n`), 2);
signed('the number of a dash', 'web/notes.json', create('web/notes.json', `{\n  "a": "\\u${HEX}"\n}\n`), 2);
mistake(
  'texts',
  'each of the 11 signs in a .md file',
  create('web/notes.md', `# Notes\n${POINTS.map((point) => `a ${String.fromCodePoint(point)} b`).join('\n')}\n`),
  [/11 places/],
  {
    also: (at, text) =>
      names({
        text: readFileSync(path.join(at, /^log: (.*)$/m.exec(text)[1]), 'utf8'),
        wanted: POINTS.map((_, i) => new RegExp(`^web/notes\\.md:${i + 2}\\b`, 'm')),
      }),
  },
);
/** One more line at the end of a file. The gate names that line and the rule, because knip may name the line for the export that nobody uses. */
const coded = (name, line, why, file = POLL) =>
  mistake('comments and code', name, add(file, `${line}\n`), [new RegExp(`${afterLast(file).source}  ${RegExp.escape(why)}`)]);
const [SIGN, OFF] = ['bun/no-restricted-text: Use a comma', 'bun/no-restricted-text: Rules are not switched off'];
coded('a dash in a text', `export const planted = 'a ${DASH} b';`, SIGN);
coded('the number of a dash in a text', `export const planted = 'a \\u${HEX} b';`, SIGN);
for (const comment of [
  ...['eslint-disable-next-line', 'oxlint-disable-next-line', IGNORE, '@ts-ignore', '@ts-expect-error', '@ts-nocheck'],
  ...['@public', '@beta', '@alias', '@internal'],
])
  coded(`the comment ${comment}`, `/** ${comment} */\nexport const planted = 1;`, OFF);
const syntax = (words) => `no-restricted-syntax: ${words}`;
coded('a cast to a branded type', 'export const planted = (raw: number): Seconds => raw as Seconds;', 'bun/no-cast-to-brand: ');
coded('a type predicate by hand', 'export const planted = (raw: unknown): raw is Seconds => raw !== null;', syntax('A type predicate'));
coded('a type predicate in an alias', 'export type Planted = (raw: unknown) => raw is Seconds;', syntax('A type predicate'));
coded(
  'a type predicate in a namespace',
  'export declare namespace Planted { type Is = (raw: unknown) => raw is Seconds }',
  syntax('A type predicate'),
);
coded(
  'a type predicate with a type that has another name here',
  "import type { Seconds as Other } from '../core/ids.ts'; export const planted = (raw: unknown): raw is Other => raw !== null;",
  syntax('A type predicate'),
);
coded('a namespace', 'export declare namespace Planted { type Is = Seconds }', syntax('A declared name hides'));
coded('a declared value', 'declare const planted: Seconds;', syntax('A declared name hides'));
coded(
  'a method that takes more than it says',
  'export type Planted = { put(value: number): void };',
  '@typescript-eslint/method-signature-style: ',
);
coded('a class that is no error boundary', 'export class Planted {}', syntax('Write functions and plain objects'));
coded('v.any()', 'export const planted = v.any();', syntax('Nobody checks the type'), SCHEMA);
coded('v.custom()', 'export const planted = v.custom<string>();', syntax('Nobody checks the type'), SCHEMA);

// ---- another Bun, bad items of the corpus, the clock ----
mistake(
  'another bun',
  'the revision is not the one that the rules were checked with',
  otherBun('[ "$1" = --revision ] && echo 1.5.1+0000000 && exit 0'),
  [/1\.5\.1\+0000000.*1\.5\.0\+9749a871a/],
  { more: withBin },
);
const U3 = BUGS.find(({ name }) => name.startsWith('U3 '));
define('bad corpus items', 'nothing to replace, two places, another reason, nobody notices', async () => {
  const items = [
    { ...U3, name: 'none', from: 'this text is nowhere' },
    { ...U3, name: 'twice', from: "at: 'locating', read }" },
    { ...U3, name: 'other', code: 'TS9999' },
    { ...U3, name: 'unseen', to: U3.from.replace('[]', '[ ]') },
  ];
  const wrong = await corpus(items, WEB);
  const wanted = [
    /^none: the text to replace is in src\/state\/page\.ts 0 times/m,
    /^twice: the text to replace is in src\/state\/page\.ts \d times/m,
    /^other: it fails for another reason than TS9999 .*TS2322/m,
    /^unseen: nobody notices it/m,
  ];
  return wrong.length === 4 ? names({ text: wrong.join('\n'), wanted }) : `${wrong.length} answers\n${wrong.join('\n')}`;
});
define('bad corpus items', 'the unchanged copy fails already', async (at) => {
  swap(SCHEMA, '  keyLabel: text,', '  keyName: text,')(at);
  return names({
    text: (await corpus([U3], path.join(at, 'web'))).join('\n'),
    wanted: [/^the unchanged copy: it fails before anything is planted: check\/many0\.ts:\d+ TS2339/],
  });
});
define('bad corpus items', '`gate.mjs corpus` names the item and ends with 1', async (at) => {
  swap(PAGE, U3.from, "place: { at: 'choosing', fresh: false, roadmaps: [] }")(at);
  const { code, text } = await run(at, 'node', ['web/scripts/gate.mjs', 'corpus', '--only', 'types'], { more: SLOTS });
  return code === 1 && /U3 .*the text to replace/.test(text) ? null : `exit ${code}\n${text}`;
});
for (const [TZ, LC_ALL] of [
  ['Asia/Seoul', 'ko_KR.UTF-8'],
  ['America/Los_Angeles', 'de_DE.UTF-8'],
])
  define('the clock', `TZ=${TZ} LC_ALL=${LC_ALL} change nothing in ui/time.ts`, async () => {
    const code = `import { clockText } from ${JSON.stringify(pathToFileURL(path.join(WEB, 'src/ui/time.ts')).href)};
      for (const sent of ['2026-01-01T00:05:00.000Z', '2026-07-01T15:00:00.000Z'])
        for (const zone of ['Asia/Seoul', 'America/New_York']) console.log(clockText(sent, zone));`;
    const { text } = await run(WEB, 'node', ['--input-type=module', '-e', code], { more: { TZ, LC_ALL, LANG: LC_ALL } });
    return text === '09:05\n19:05\n00:00\n11:00' ? null : text;
  });

// ---- run ----
const chosen = CASES.filter(([group, name]) => `${group}: ${name}`.includes(only));
const queue = [...chosen];
const bad = [];
const lane = async (_, i) => {
  const at = lab.clone(`lane${i}`);
  for (let next = queue.shift(); next; next = queue.shift()) {
    const [group, name, ask] = next;
    if (show) console.log(`== ${group}: ${name}`);
    const wrong = await Promise.resolve(at)
      .then(ask)
      .catch((error) => error.stack);
    if (wrong !== null) bad.push(`${group}: ${name}\n    ${wrong.trim().split('\n').slice(0, 40).join('\n    ')}`);
    lab.reset(at);
    if (!existsSync(path.join(at, 'web/node_modules/knip'))) lab.packages(at);
  }
};
// Every gate starts four tools at once, and some of them take several cores.
await Promise.all(Array.from({ length: show ? 1 : Math.max(1, Math.min(5, Math.floor(availableParallelism() / 2))) }, lane));
lab.remove();
if (bad.length > 0) console.log(bad.join('\n'));
console.log(`${bad.length === 0 ? 'ok' : 'FAIL'} ${chosen.length} cases, ${bad.length} wrong`);
process.exitCode = bad.length === 0 ? 0 : 1;
