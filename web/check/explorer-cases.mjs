// node web/check/explorer-cases.mjs: does the explorer notice a part of the state that its key lacks? Then two different states would look like one, and nothing behind the second one would ever be visited.
// Each case is a copy of the explorer with one mistake. The compiler has to refuse it in check/explore.ts, or the run has to stop and name the field. The last line is the verdict.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const web = path.join(import.meta.dirname, '..');
const [EXPLORER, PAGE, RUN] = ['check/explore.ts', 'src/state/page.ts', 'check/worlds-run.mjs'];
/** One more field of the dialog, in its type and where the dialog opens. */
const field = (type, value) => [
  [PAGE, "{ readonly at: 'issue'; readonly parent: IssueKey }", `{ readonly at: 'issue'; readonly parent: IssueKey; readonly ${type} }`],
  ...(value === undefined ? [] : [[PAGE, "form: { at: 'issue', parent } }", `form: { at: 'issue', parent, ${value} } }`]]),
];
/** [name, the changes, does it compile?, what one small world has to say with which exit code] */
const CASES = [
  ['no mistake', [], true, { status: 0, says: /^ok: 1 worlds/m }],
  [
    'a field of the dialog is left out in one of its kinds',
    [
      [
        EXPLORER,
        '      doubts: numbersOf(',
        "      form: rest.form.at === 'issue' ? { at: rest.form.at } : rest.form,\n      doubts: numbersOf(",
      ],
    ],
    false,
  ],
  ['a field that may be missing', field('dirty?: boolean'), false],
  ['a ticket that nobody renumbers', field('asked: Ticket', 'asked: state.next'), false],
  ['a Map, which JSON writes as {}', field('tags: ReadonlyMap<string, string>', 'tags: new Map()'), false],
  [
    'the open card is always the same in the key',
    [
      [
        EXPLORER,
        '              board: numberOf(place.board),',
        '              board: numberOf(place.board),\n              open: place.open && K(2),',
      ],
    ],
    true,
    { status: 1, says: /the key does not say what the world holds: state\.place\.open/ },
  ],
  ['only 100 states are visited', [[RUN, '1_500_000', '100']], true, { status: 1, says: /cut off$[\s\S]*^FAIL 1 of 1 worlds/m }],
];

const began = performance.now();
const work = mkdtempSync(path.join(realpathSync(tmpdir()), 'ck-explorer-'));
process.once('exit', () => rmSync(work, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));
symlinkSync(realpathSync(path.join(web, 'node_modules')), path.join(work, 'node_modules'));
writeFileSync(path.join(work, 'package.json'), '{"type":"module"}');
const folderOf = (index) => path.join(work, `case-${index}`);
CASES.forEach(([name, changes], index) => {
  const dir = folderOf(index);
  mkdirSync(path.join(dir, 'check'), { recursive: true });
  cpSync(path.join(web, 'src'), path.join(dir, 'src'), { recursive: true });
  for (const file of [EXPLORER, RUN, 'check/worlds.ts']) cpSync(path.join(web, file), path.join(dir, file));
  for (const [file, from, to] of changes) {
    const text = readFileSync(path.join(dir, file), 'utf8');
    const places = text.split(from).length - 1;
    if (places !== 1) throw new Error(`${name}: ${places} places for ${from.trim().slice(0, 60)}`);
    writeFileSync(
      path.join(dir, file),
      text.replace(from, () => to),
    );
  }
});
// The settings are those of the project, and one run of the compiler answers for all copies.
writeFileSync(
  path.join(work, 'tsconfig.json'),
  JSON.stringify({
    extends: path.join(web, 'tsconfig.base.json'),
    compilerOptions: { composite: false, emitDeclarationOnly: false, noEmit: true, rootDir: null, outDir: null, types: ['node'] },
    include: ['case-*/check/explore.ts'],
  }),
);
const { stdout } = spawnSync(path.join(web, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.json', '--pretty', 'false'], {
  cwd: work,
  encoding: 'utf8',
});
const errors = stdout.split('\n').filter((line) => / error TS\d+: /.test(line));

let wrong = 0;
CASES.forEach(([name, , compiles, run], index) => {
  const mine = errors.filter((line) => line.startsWith(`case-${index}/`)).map((line) => line.slice(`case-${index}/`.length));
  const problems = mine.filter((line) => !line.startsWith(EXPLORER)).map((line) => `the copy is broken elsewhere: ${line}`);
  if (compiles !== (mine.length === 0)) problems.push(compiles ? `does not compile: ${mine[0]}` : 'compiles');
  let said = mine[0] ?? 'compiles';
  if (run) {
    const {
      status,
      stdout: out,
      stderr,
    } = spawnSync(process.execPath, [RUN, 'SMALL', 'navigation'], { cwd: folderOf(index), encoding: 'utf8' });
    const found = run.says.exec(`${out}${stderr}`);
    said = `${said}, exit ${status}: ${found?.[0].split('\n').at(-1) ?? ''}`;
    if (status !== run.status || found === null)
      problems.push(`exit ${status} and not ${run.status} with ${run.says}: ${`${out}${stderr}`.slice(-300)}`);
  }
  if (problems.length > 0) wrong += 1;
  console.log(problems.length > 0 ? `WRONG ${name}: ${problems.join('; ')}` : `ok ${name}: ${said.slice(0, 200)}`);
});
const strangers = errors.filter((line) => !line.startsWith('case-'));
if (strangers.length > 0) {
  wrong += 1;
  console.log(`WRONG an error in no copy: ${strangers[0]}`);
}
console.log(`${wrong > 0 ? 'FAIL' : 'ok'} ${CASES.length} cases, ${wrong} wrong, ${((performance.now() - began) / 1000).toFixed(1)} s`);
process.exitCode = wrong > 0 ? 1 : 0;
