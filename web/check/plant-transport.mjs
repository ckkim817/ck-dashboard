// node web/check/plant-transport.mjs [harness]: every mistake planted into the part of the page that asks the server, one at a time, and the check that must notice it.
// CONTRACT: one answer decides, so check/contract.mjs finds it. SIMULATED: [name, file, from, to]. W is about when the page reads, A about what it makes of an answer, and check/simulate.mjs finds it with the seed in seeds.json.
// Each `from` stands exactly once in its file. A copy without a mistake has to pass both checks.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { bench } from './bench.mjs';
import { contract, loadServer } from './contract.mjs';
import { seedsOf } from './seeds.mjs';
import { REAL, simulate } from './simulate.mjs';
const SEND =
  "    const reply = await ask(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content) });\n";
const again = (when) => [
  SEND,
  SEND.replace('const reply', 'let reply') +
    `    if (${when}) reply = await ask(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(content) });\n`,
];
const NO_TIME = "(header !== null || (failure.ok && failure.value.error.code === 'linear_rate_limited') ? MINUTE : null)";
const MISFIT = '    if (!parsed.ok && isEnvelope(body)) misfit(parsed.at);\n';
export const CONTRACT = [
  // what an answer means
  [
    '503 shutting_down counts as refused',
    'return status >= 400 && status < 500 ?',
    "return (status >= 400 && status < 500) || code === 'shutting_down' ?",
  ],
  ['500 counts as refused', 'return status >= 400 && status < 500 ?', 'return status >= 400 && status <= 500 ?'],
  [
    'partial_failure counts as refused',
    "    if (code === 'partial_failure' && command.kind !== 'meta') {",
    "    if (code === 'partial_failure') return { at: 'refused', code };\n    if (code === 'partial_failure' && command.kind !== 'meta') {",
  ],
  [
    'an answer that cannot be read counts as done',
    "      return made.ok ? { at: 'done', created: made.value.identifier } : unknown();",
    "      return { at: 'done', created: made.ok ? made.value.identifier : null };",
  ],
  [
    'a 400 without a reason counts as refused',
    '    if (!failure.ok) return unknown();',
    "    if (!failure.ok) return status >= 400 && status < 500 ? { at: 'refused', code: 'internal' } : unknown();",
  ],
  [
    'a partial failure is taken without a look at its data',
    "      const missing = partial.ok ? partial.value.failed.map(({ kind, other }) => `${kind}:${other}`) : [];\n      return partial.ok && isNonEmpty(missing) ? { at: 'partial', created: partial.value.created.identifier, missing } : unknown();",
    "      const taken = data as { created?: { identifier?: string }; failed?: { kind: string; other: string }[] } | undefined;\n      return { at: 'partial', created: taken?.created?.identifier, missing: (taken?.failed ?? []).map(({ kind, other }) => `${kind}:${other}`) } as unknown as Answer;",
  ],
  // what is sent
  ['a write is sent again after shutting_down', ...again("JSON.stringify(reply?.body ?? null).includes('shutting_down')")],
  ['a write is sent again after partial_failure', ...again('reply?.status === 502')],
  ['a write is sent again when no answer came', ...again('reply === null')],
  ['an emptied text is sent as an empty text', "command.text === '' ? null : command.text", 'command.text'],
  ['a wrong address', "['POST', '/api/roadmaps',", "['POST', '/api/issues',"],
  ['no Content-Type', "headers: { 'Content-Type': 'application/json' }", 'headers: {}'],
  ['the tag of the overview is never sent', 'const headers = old?.etag ?', "const headers = old?.etag && request.do !== 'readRoadmaps' ?"],
  ['refresh=1 is forgotten', 'ask(refresh ? fresh(path) : path,', 'ask(path,'],
  ['the sample is asked for with refresh=1', "request.refresh && why !== 'poll' && path !== SAMPLE", "request.refresh && why !== 'poll'"],
  // reading. One more comes with the time of X-Roadmap-Generated-At: a 304 that loses it
  ['a 304 loses its time', 'generatedAt: reply.madeAt ?? old.content.generatedAt', 'generatedAt: old.content.generatedAt'],
  ['a 304 counts as a failure', 'reply?.status === 304 && old !== null', 'reply?.status === 305 && old !== null'],
  [
    'a result that does not fit the schema is taken',
    "    return read.ok\n      ? { board: scope.kind === 'sample' ? toSample(scope, read.value) : toBoard(scope, read.value), generatedAt: read.value.generatedAt }\n      : null;",
    "    const value = read.ok ? read.value : ((body as { result?: unknown } | null)?.result as never);\n    return { board: scope.kind === 'sample' ? toSample(scope, value) : toBoard(scope, value), generatedAt: '' };",
  ],
  [
    'an answer of another shape counts as a failed read',
    "if (content === null) return { at: 'misfit' };",
    "if (content === null) return { at: 'failed', wait: null };",
  ],
  ['nobody hears where the answer does not fit', MISFIT, "    if (!parsed.ok && isEnvelope(body)) misfit('');\n"],
  [
    'the page of a proxy counts as an answer of another shape',
    'if (reply?.status !== 200 || !isEnvelope(reply.body)) return {',
    "if (reply?.status === 200 && !isEnvelope(reply.body)) return { at: 'misfit' };\n    if (reply?.status !== 200 || !isEnvelope(reply.body)) return {",
  ],
  // Retry-After
  ['Retry-After has no upper limit', { ids: ['Math.min(Number(header), LONGEST)', 'Number(header)'] }],
  [
    'a negative Retry-After is taken',
    { ids: ['/^\\d+$/.test(header) && Number(header) > 0', '/^-?\\d+$/.test(header) && Number(header) !== 0'] },
  ],
  [
    'an endless Retry-After is taken',
    { ids: ['/^\\d+$/.test(header) && Number(header) > 0 ? (Math.min(Number(header), LONGEST)', 'Number(header) > 0 ? (Number(header)'] },
  ],
  [
    'no Retry-After counts as zero seconds',
    { ids: ['header !== null && /^\\d+$/.test(header) && Number(header) > 0 ?', '!(Number(header) < 0) ?'] },
  ],
  ['the answer to a write forgets Retry-After', 'retryAfter: left() }', 'retryAfter: null }'],
  ['a limit without a time is no pause', NO_TIME, '(header !== null ? MINUTE : null)'],
  ['a time that cannot be read is no pause', NO_TIME, "(failure.ok && failure.value.error.code === 'linear_rate_limited' ? MINUTE : null)"],
  ['every unclear write waits a minute', 'retryAfter: left() }', 'retryAfter: left() ?? MINUTE }'],
];
const HTTP = 'src/transport/http.ts';
const POLL = 'src/state/poll.ts';
const IDS = 'src/core/ids.ts';
const WAIT = '    if (wait !== null) {\n';
const HOLD = "while (why !== 'person' && quietUntil > now())";
const END = '    if (latest === request) {\n      isReading = false;\n';
const NEXT = '      const delay = isOld ? 0 : delayAfter(got);\n';
const STOP = "      if (got.at !== 'failed') misfitAt = got.at === 'misfit' ? path : null;\n";
const LOOK = '    if (!visible) return null;\n    if (held !== null) return quietUntil;\n';
const BACK = '      if (on && next !== null && isStale(now() - next.from, next.delay)) next = { from: now(), delay: 0 };\n      plan();\n';
export const SIMULATED = [
  ['W01 Retry-After is ignored', HTTP, WAIT, '    if (wait !== null && wait < 0) {\n'],
  [
    'W02 Retry-After counts only in the answer to a board read',
    HTTP,
    WAIT,
    "    if (wait !== null && init.method === 'GET' && !path.includes('refresh=1')) {\n",
  ],
  [
    'W03 a later, shorter pause cuts a longer one',
    HTTP,
    'quietUntil = Math.max(quietUntil, now() + wait * 1000);',
    'quietUntil = now() + wait * 1000;',
  ],
  ['W05 a good answer ends the pause', HTTP, WAIT, `    if (wait === null && reply.status === 200) quietUntil = 0;\n${WAIT}`],
  [
    'W06 the running timer does not hear of a later pause',
    HTTP,
    '      quietUntil = Math.max(quietUntil, now() + wait * 1000);\n      plan();\n',
    '      quietUntil = Math.max(quietUntil, now() + wait * 1000);\n',
  ],
  ['W07 the read after a write does not wait for the pause', HTTP, HOLD, HOLD.replace("why !== 'person'", "why === 'poll'")],
  ['W09 nothing is read again after a failure', HTTP, '      return retryDelay(got.wait);', '      return null;'],
  [
    'W10 the list of roadmaps is not read again after a failure',
    HTTP,
    NEXT,
    "      const delay = isOld ? 0 : got.at === 'failed' && request.do === 'readRoadmaps' ? null : delayAfter(got);\n",
  ],
  [
    'W11 a hidden tab goes on reading',
    HTTP,
    LOOK,
    '    if (!visible && held !== null) return null;\n    if (held !== null) return quietUntil;\n',
  ],
  ['W12 a tab that comes back never reads again', HTTP, BACK, '      if (!on) plan();\n'],
  ['W13 a tab that comes back waits for the old time', HTTP, BACK, '      plan();\n'],
  [
    'W14 a tab that comes back reads although a read runs',
    HTTP,
    BACK,
    `${BACK}      if (on && isReading) tell({ type: 'refreshed' }, 'poll');\n`,
  ],
  [
    'W15 a read that starts leaves the timer running',
    HTTP,
    '    if (path !== misfitAt) misfitAt = null;\n    plan();\n',
    '    if (path !== misfitAt) misfitAt = null;\n',
  ],
  ['W16 a read that was replaced plans the next one', HTTP, END, '    {\n      isReading = false;\n'],
  [
    'W17 a read that was replaced takes the next one away',
    HTTP,
    END,
    `    if (latest !== request) {\n      next = null;\n      plan();\n    }\n${END}`,
  ],
  [
    'W18 the sample is read again and again',
    HTTP,
    "'board' in got.content && got.content.board.kind === 'live' ?",
    "'board' in got.content ?",
  ],
  ['W21 the tag of a board is never sent', HTTP, "old?.etag ? { 'If-None-Match': old.etag } : {}", '{}'],
  ['W22 the tag of another board is sent', HTTP, 'last?.path === path ? last : null', 'last'],
  [
    'W23 a poll goes past the cache of the server',
    HTTP,
    "request.refresh && why !== 'poll' && path !== SAMPLE",
    'request.refresh && path !== SAMPLE',
  ],
  [
    'W24 the read after a write comes from the cache',
    HTTP,
    "request.refresh && why !== 'poll' && path !== SAMPLE",
    "request.refresh && why === 'person' && path !== SAMPLE",
  ],
  ['W25 the look after a lost write comes from the cache', HTTP, 'await ask(fresh(pathOf(where)),', 'await ask(pathOf(where),'],
  [
    'W26 a look that failed says that nothing is there',
    HTTP,
    ": { type: 'lookFailed', ticket };\n  }\n\n  return {",
    ": { type: 'looked', ticket, entries: [] };\n  }\n\n  return {",
  ],
  [
    'W27 what a pause has held back is not read after it',
    HTTP,
    "    if (answer.at === 'unknown' && answer.retryAfter !== null) {\n      isOld = true;",
    '    if (now() < 0) {\n      isOld = true;',
  ],
  ['W28 the click on refresh waits for the pause', HTTP, HOLD, 'while (quietUntil > now())'],
  [
    'W29 a large board is read as often as a small one',
    POLL,
    'Math.min(900, Math.max(60, 6 * (issues + 4))) * 1000',
    '(issues, 60) * 1000',
  ],
  [
    'W30 the pause comes on top of the normal time',
    HTTP,
    'const at = Math.max(from + delay, quietUntil);',
    'const at = from + delay + Math.max(0, quietUntil - now());',
  ],
  ['W32 the old timer survives a new plan', HTTP, '    if (timer !== null) clearTimer(timer);\n', ''],
  ['W33 a forgotten tab goes on reading every minute', HTTP, 'return delay === 0 ? at : putOff(at, activeAt, from);', 'return at;'],
  [
    'W34 somebody touches a forgotten tab, and it waits for the old time',
    HTTP,
    '      if (next !== null && dueAt(next) !== before) plan();\n',
    '      if (next !== null && before === null) plan();\n',
  ],
  [
    'W35 a forgotten tab puts off what a write is waiting for',
    HTTP,
    'return delay === 0 ? at : putOff(at, activeAt, from);',
    'return putOff(at, activeAt, from);',
  ],
  ['W36 a tab that comes back still counts as forgotten', HTTP, '      if (on) activeAt = now();\n', ''],
  [
    'W37 a write that meets a pause starts the clock again after an answer of another shape',
    HTTP,
    '      isOld = true;\n      if (!isReading',
    '      isOld = true;\n      misfitAt = null;\n      if (!isReading',
  ],
  [
    'W38 an answer of another shape does not count when a write met a pause meanwhile',
    HTTP,
    STOP,
    "      if (got.at !== 'failed') misfitAt = got.at === 'misfit' && !isOld ? path : null;\n",
  ],
  [
    'W39 a refresh that fails starts the clock again after an answer of another shape',
    HTTP,
    STOP,
    "      misfitAt = got.at === 'misfit' ? path : null;\n",
  ],
  ['W40 an answer that fits does not start the clock again', HTTP, STOP, "      if (got.at === 'misfit') misfitAt = path;\n"],
  ['W41 an answer of another shape stops the clock of other places too', HTTP, '    if (path !== misfitAt) misfitAt = null;\n', ''],
  [
    'W42 the read that waited for the end of the pause goes out of a hidden tab',
    HTTP,
    LOOK,
    '    if (held !== null) return quietUntil;\n    if (!visible) return null;\n',
  ],
  [
    'W43 the read that waited does not go out when somebody comes back',
    HTTP,
    BACK,
    BACK.replace('      plan();', '      if (!on || held === null) plan();'),
  ],
  [
    'W44 a read that waits keeps its timer when another one takes its place',
    HTTP,
    '      held = turn.resolve;\n      plan();\n',
    '      held = turn.resolve;\n      setTimer(turn.resolve, quietUntil - now());\n',
  ],
  [
    'A04 no connection counts as refused',
    HTTP,
    '    if (reply === null) return unknown();\n    const { status, body } = reply;',
    "    if (reply === null) return { at: 'refused', code: 'network' };\n    const { status, body } = reply;",
  ],
  ['A10 a body that is no JSON escapes', HTTP, 'await reply.json().catch(() => null);', 'await reply.json();'],
  [
    'A11 an answer without a reason escapes',
    HTTP,
    '    if (!failure.ok) return unknown();\n    const { code, data } = failure.value.error;',
    '    const { code, data } = failure.value.error;',
  ],
  [
    'A12 partial_failure counts as unknown',
    HTTP,
    "    if (code === 'partial_failure' && command.kind !== 'meta') {",
    "    if (code === 'partial failure' && command.kind !== 'meta') {",
  ],
  [
    'A13 the 404 of another program says that the roadmap was deleted',
    HTTP,
    'reply?.status === 404 && readFailure(reply.body).ok &&',
    'reply?.status === 404 &&',
  ],
];

const web = path.join(import.meta.dirname, '..');
const swap = (text, from, to, name) => {
  const places = text.split(from).length - 1;
  if (places !== 1) throw new Error(`${name}: ${places} places for ${from.slice(0, 60)}`);
  return text.replace(from, () => to);
};
if (import.meta.main) {
  const began = performance.now();
  let bad = 0;
  const wrong = (text) => {
    bad += 1;
    console.log(`WRONG ${text}`);
  };
  const read = (file) => readFileSync(path.join(web, file), 'utf8');
  const texts = {
    'src/transport/http.ts': read('src/transport/http.ts'),
    'src/core/ids.ts': read('src/core/ids.ts'),
    'src/state/poll.ts': read('src/state/poll.ts'),
  };
  const { put, remove } = bench(web);
  const server = await loadServer(process.argv[2] ?? path.join(web, '../harness'));
  /** The client with one file changed. The other files stay the ones of `src`. */
  const client = async (file, from, to, name) => {
    let http = texts['src/transport/http.ts'];
    if (file === 'src/transport/http.ts') http = swap(http, from, to, name);
    else if (file) {
      const [, folder, of] = file.split('/');
      http = http.replaceAll(`'../${folder}/${of}'`, `'../${folder}/${put(folder, of, swap(texts[file], from, to, name)).name}'`);
    }
    return import(put('transport', 'http.ts', http).url);
  };
  const rows = async (made) => {
    try {
      return await contract(made, server);
    } catch (error) {
      return [`threw ${error.message.split('\n')[0]}`];
    }
  };
  const isFound = (made) => async (n) => (await simulate({ ...REAL, createTransport: made.createTransport }, n)).broken !== null;
  try {
    const healthy = await client();
    const seeds = seedsOf(
      'simulation',
      SIMULATED.map(([name]) => name),
      wrong,
    );
    if ((await rows(healthy)).length || (await seeds.first(isFound(healthy))) !== null) wrong('the copy without a mistake already fails');
    else {
      for (const [name, first, second] of CONTRACT) {
        const args = first.ids ? ['src/core/ids.ts', ...first.ids] : ['src/transport/http.ts', first, second];
        if ((await rows(await client(...args, name))).length) console.log(`found ${name}: contract`);
        else wrong(`${name}: the contract test passes`);
      }
      for (const [name, file, from, to] of SIMULATED) await seeds.check(name, isFound(await client(file, from, to, name)));
    }
  } finally {
    remove();
  }
  console.log(
    `${bad ? 'FAIL' : 'ok'} ${CONTRACT.length + SIMULATED.length} planted, ${bad} wrong: ${CONTRACT.length} for the contract test and ${SIMULATED.length} for the simulation, ${((performance.now() - began) / 1000).toFixed(1)} s`,
  );
  process.exit(bad ? 1 : 0);
}
