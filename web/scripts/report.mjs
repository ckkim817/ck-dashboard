// What the gate says: at most 30 lines with the causes first, and a log with everything. No tool is started here, gate.mjs does that.
// Claude Code hands an agent about 10,000 characters of a failed command (head and tail, no path to the rest), Codex about 10,000 tokens. So the
// full text goes to a file first, and the short text names the file and the line in it.
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

export const LIMIT = { lines: 30, width: 220 };

/** Our own scripts print `ok ...` or `FAIL ...` at the end. Without that line nobody knows whether they have done their work, whatever the exit code says. */
const VERDICT = /^(ok|FAIL)(?=[ :,]|$)/;
const NO_VERDICT = 'it printed no verdict';
const needVerdict = (lines, verdict = VERDICT) => {
  if (!lines.some((line) => verdict.test(line))) throw new Error(NO_VERDICT);
};

// ---- readers: the output of a tool as problems, { part, file, line, code, text, name, deep }. Every file is named from the root of the repository ----
/** A folder has two names behind a link: on a Mac /tmp is /private/tmp, and tools print either one. */
const namesOf = (root) => {
  try {
    return [...new Set([realpathSync(root), root])].toSorted((a, b) => b.length - a.length);
  } catch {
    return [root];
  }
};
/** The temporary folder of a gate is gone when somebody reads this. It has to go before a line is cut, because nobody finds half of a path. */
const hide = (text) => namesOf(tmpdir()).reduce((rest, name) => rest.replaceAll(name, '<temp>'), text);
const strip = (text, root) => hide(namesOf(root).reduce((rest, name) => rest.replaceAll(`${name}/`, ''), text));
/** `bun check` and `tsc`. `deep` is the last line of a nested explanation, where TypeScript puts the exact reason. */
export function readCheck(text, root) {
  const out = [];
  for (const line of text.split('\n')) {
    if (/^Found \d+ error/.test(line)) break;
    const [, file, at, code, what] = /^(.+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(line) ?? /^()()error (TS\d+): (.*)$/.exec(line) ?? [];
    if (code) out.push({ part: 'type', file: file ? `web/${file}` : null, line: Number(at), code, text: strip(what, root) });
    else if (/^( {2,}|note: )\S/.test(line) && out.length > 0) out.at(-1).deep = strip(line.trim(), root);
  }
  return out;
}
const readFormat = (text) => [
  ...text
    .split('\n\n')[0]
    .split('\n')
    .filter((line) => /^\S+\.\w+$/.test(line))
    .map((file) => ({
      part: 'fmt',
      file: `web/${file}`,
      line: 0,
      code: 'format',
      text: 'not formatted. `bun fmt src check scripts e2e` in web/ repairs it',
    })),
  ...[...text.matchAll(/^error: (.+)\n\s+at (.+?):(\d+):\d+$/gm)].map(([, what, file, line]) => ({
    part: 'fmt',
    file: `web/${file}`,
    line: Number(line),
    code: 'parse',
    text: what,
  })),
];
const readKnip = (text) => {
  let title = null;
  return text.split('\n').flatMap((line) => {
    const head = /^(\S.*) \(\d+\)$/.exec(line);
    if (head) title = head[1];
    else if (title === 'Configuration hints' && line.trim() !== '')
      return [{ part: 'knip', file: 'web/knip.json', line: 0, code: 'setting', text: line.trim().replace(/\s{2,}/, ': ') }];
    const [, name, file, at] = /^(?:(.*?)\s{2,}(?:\w+\s+)?)?(\S+?)(?::(\d+))?(?::\d+)?$/.exec(line) ?? [];
    if (head || !title || !file) return [];
    return [{ part: 'knip', file: `web/${file}`, line: Number(at ?? 0), code: 'unused', text: name ? `${title}: '${name}'` : title }];
  });
};
/** The other lines of static.mjs: a lint report, a sample, a setting, a rule about files. */
const readLine = (line) => {
  const [, place, at, said] = /^((?:[\w@.-]+\/)*[\w@.-]+\.\w+)(?::(\d+))?:? (.*)$/.exec(line) ?? [];
  const problem = { part: 'static', file: place ? `web/${place}` : null, line: Number(at ?? 0), code: 'setting', text: said ?? line };
  if (/^bun lint: exit /.test(line)) return { ...problem, part: 'lint', code: 'broken' };
  if (place?.startsWith('rules/samples/')) return { ...problem, part: 'rules', code: 'sample' };
  const rule = at && !/^(use a comma, |rules are not switched off$)/.test(said) ? / (@?[\w-]+(?:\/[\w-]+)*)$/.exec(said) : null;
  if (!rule) return problem;
  const text = said.slice(0, -rule[0].length).replace(/^Parsing error: /, '');
  return { ...problem, part: 'lint', code: rule[1].replace(/^typescript\/(?=TS)/, ''), text };
};
const TOOLS = { 'bun check': readCheck, 'bun fmt': readFormat, 'knip-bun': readKnip };
/** static.mjs prints one line per problem, and for a tool that failed `<tool>: exit <n>` with its output below, two spaces to the right. */
export function readStatic(text, root) {
  const out = [];
  const lines = text.trimEnd().split('\n');
  needVerdict(lines);
  for (let i = 0; i < lines.length; i += 1) {
    const [, tool, exit] = /^(bun check|bun fmt|knip-bun)\b.*: exit (\S+)$/.exec(lines[i]) ?? [];
    if (!tool) {
      if (lines[i] && !/^(ok|FAIL \d+): /.test(lines[i])) out.push(readLine(strip(lines[i], root)));
      continue;
    }
    const said = [];
    while (lines[i + 1]?.startsWith('  ')) said.push(lines[(i += 1)].slice(2));
    const found = TOOLS[tool](said.join('\n'), root);
    out.push(...(found.length > 0 ? found : [broken(tool, `exit ${exit}, and its output names no problem`, said.join('\n'))]));
  }
  return out;
}
/** Our own scripts print one line per problem and the verdict last. How many more problems lockfile.mjs has is no problem of its own. */
export const readLines =
  (part, news = null) =>
  (text) => {
    const lines = text
      .trimEnd()
      .split('\n')
      .filter((line) => line.trim() !== '' && !/^(found .*| {2}\.\.\. and \d+ more like the last one)$/.test(line) && !news?.test(line));
    needVerdict(lines);
    const end = lines.findLastIndex((line) => VERDICT.test(line));
    if (lines[end].startsWith('ok')) return [];
    const said = end === 0 ? [lines[0].replace(/^FAIL\S*:? /, '')] : lines.slice(0, end);
    return said.map((line) => {
      const [, file, at, what] = /^((?:[\w@.-]+\/)+[\w@.-]+\.\w+|web\/node_modules)(?::(\d+))?(?::\d+)? {1,2}(.*)$/.exec(line) ?? [];
      return { part, file: file ?? null, line: Number(at ?? 0), code: 'failed', text: what ?? line.trim() };
    });
  };
/** An error of a test: its message, the innermost cause, and the first place in it that is a file of ours. */
export function readError(part, name, error, root) {
  let inner = error;
  const seen = new Set();
  while (inner?.cause && !seen.has(inner)) {
    seen.add(inner);
    inner = inner.cause;
  }
  const homes = namesOf(root);
  const places = `${inner?.stack ?? ''}\n${error?.stack ?? ''}`.split('\n').flatMap((line) => {
    const [, url, at] = /(?:\(|\bat (?:async )?)((?:file:\/)?\/[^()]*?):(\d+):\d+\)?$/.exec(line.trim()) ?? [];
    if (!url) return [];
    const file = url.startsWith('file:') ? fileURLToPath(url) : url;
    const home = homes.find((x) => file.startsWith(`${x}/`));
    return home && !file.includes('/node_modules/') ? [{ file: file.slice(home.length + 1), line: Number(at) }] : [];
  });
  const first = (it) =>
    String(it?.message ?? it)
      .split('\n')
      .find((line) => line.trim() !== '')
      ?.trim() ?? '';
  const deep = inner === error ? {} : { deep: first(inner) };
  return { part, ...(places[0] ?? { file: null, line: 0 }), code: 'failed', name, text: first(error), ...deep };
}
/** tests.mjs prints every failure as one line of JSON. */
export const readTests = (part) => (text, root) => {
  const lines = text.split('\n');
  needVerdict(lines);
  return lines
    .filter((line) => line.startsWith('{"test":'))
    .map((line) => JSON.parse(line))
    .map(({ test, error }) => readError(part, test, error, root));
};

/** skip.mjs prints one line per part of its own, and with --verbose the whole output of a failed one below, two spaces to the right. */
export function readSkipped(text, root) {
  needVerdict(text.split('\n'));
  const out = [];
  let part = null;
  for (const line of text.split('\n')) {
    if (part !== null && line.startsWith('  {"test":')) {
      const { test, error } = JSON.parse(line);
      out.push(readError(part, test, error, root));
    } else if (!line.startsWith('  ')) {
      const [, name, why] = /^(\w+): (?:FAILED(?: in \d+ ms)?:? |(?=the input changed))(.*)$/.exec(line) ?? [];
      part = name ?? null;
      if (part) out.push({ part, file: null, line: 0, code: 'failed', text: why });
    }
  }
  // The line of the part says the same as its tests, only shorter.
  return out.filter((one) => one.name !== undefined || !out.some((other) => other.part === one.part && other.name !== undefined));
}
/** `skills-ctl check` names files from the folder that it looks through, and it ends with `ok ...` or `skills-ctl: 2 problems in ...`. */
export const readSkills = (folder) => (text) => {
  needVerdict(text.split('\n'), /^(ok |skills-ctl: \d+ problems?\b)/);
  return [...text.matchAll(/^(\S+?):(\d+): (.*)$/gm)].map(([, file, line, what]) => ({
    part: 'skills',
    file: `${folder}/${file}`,
    line: Number(line),
    code: 'skill',
    text: what,
  }));
};
/** check/mutate.mjs prints every reason as one line with `WRONG`. A name of a file may have blanks in it. The survivors are a list for people. */
export const readMutants = (text) => {
  needVerdict(text.split('\n'));
  return [...text.matchAll(/^WRONG (.*)$/gm)].map(([, said]) => {
    const [, why, unrun, line, what, nobody] =
      /^(no test runs this): (.+?):(\d+):\d+ (.*)$|^nobody checks (.+): write it into /.exec(said) ?? [];
    const file = unrun ?? nobody;
    return {
      part: 'mutants',
      file: file ? `web/src/${file}` : null,
      line: Number(line ?? 0),
      code: unrun ? 'unrun' : 'failed',
      text: unrun ? `${why}: ${what}` : said,
    };
  });
};

// ---- a tool that did not do its work ----
const reasonIn = (text) => {
  const lines = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
  return (
    lines.find((line) => /error|cannot|not found|could not|VIOLATION|WRONG/i.test(line)) ??
    lines.at(-1) ??
    'It printed nothing'
  ).slice(0, 200);
};
const broken = (part, why, text) => ({ part, file: null, line: 0, code: 'broken', text: `${why}. ${reasonIn(text)}` });
/** The problems of a part. An exit code that does not fit to what was read is a problem too, or a tool that fails in a new way would count as passed. */
export function judge(part, { code, text, why = null }, read, root) {
  let found = [];
  let odd = why;
  try {
    found = read(text, root);
  } catch (error) {
    odd ??=
      error.message === NO_VERDICT ? `exit ${code}, but ${NO_VERDICT}` : `nobody can read its output (${error.message.split('\n')[0]})`;
  }
  if (code !== 0 && found.length === 0) odd ??= `exit ${code}, and its output names no problem`;
  if (code === 0 && found.length > 0) odd ??= `exit 0, but its output names ${found.length} ${found.length === 1 ? 'problem' : 'problems'}`;
  if (code !== 0 && code !== 1) odd ??= `exit ${code}, so it did not finish`;
  // Without the path of this checkout, before the line is cut: half of a path is found by nobody.
  return odd === null ? found : [...found, broken(part, strip(odd, root), strip(text, root))];
}

// ---- causes ----
const isCompiler = ({ code }) => code.startsWith('TS') || code.includes('no-unsafe-');
/** TypeScript 1000 to 1999 is not only syntax: TS1484 asks for `import type`. The linter calls a file that nobody can parse `parse`. */
const syntaxOf = (problems) => {
  const files = new Set(problems.filter(({ code }) => code === 'parse').map(({ file }) => file));
  return ({ file, code }) => code === 'parse' || (files.has(file) && /^TS1\d{3}$/.test(code));
};
/** Earlier ranks make later ones: 1 a file that nobody can parse, 2 a wrong project setting or a tool that did not finish, 3 a missing name, 4 and 5 ordinary, 6 unknown types that spread. */
const rankOf = ({ code, file }) => {
  if (code === 'broken' || /^TS(5\d{3}|6142|17004|18003)$/.test(code) || (!file && code.startsWith('TS'))) return 2;
  if (/^TS(2304|2305|2307|2459|2552|2613|2614|2724|7016)$/.test(code)) return 3;
  if (/^TS(70\d\d|1804[6-9]|2571|2531|2532)$/.test(code)) return 6;
  if (/no-unsafe-(argument|assignment|call|member-access|return)$/.test(code)) return 6;
  return code.startsWith('TS') ? 4 : 5;
};
/** What two problems have in common when they have one cause. */
const keyOf = (problem, isSyntax) => {
  const { code, file, text, part } = problem;
  if (isSyntax(problem)) return `syntax ${file}`;
  if (code === 'broken') return `broken ${part}`;
  if (/^TS(5\d{3}|6142|17004)$/.test(code)) return code;
  const name = /^Cannot find name '([^']+)'/.exec(text);
  if (name) return `name ${name[1]}`;
  const module = /^Module '([^']+)' (?:has no exported member|declares|was resolved)/.exec(text);
  return module ? `${code} ${module[1].replace(/^.*\//, '')}` : `${code} ${text}`;
};
const TYPE_WORDS = /^(any|string|number|boolean|undefined|null|unknown|never|object)$/;
const quoted = (text) =>
  [...text.matchAll(/['"`]([A-Za-z_$][\w$]*)['"`]/g)].map(([, name]) => name).filter((name) => !TYPE_WORDS.test(name));

/** Problems with one cause become one entry. `changed` is Map(file -> Map(line -> text, removed text included)) of this branch. */
export function causes(problems, changed = new Map()) {
  const isSyntax = syntaxOf(problems);
  const place = ({ file, line, code }) => `${file}:${line} ${code}`;
  const typed = new Set(problems.filter(({ part }) => part === 'type').map(place));
  const groups = new Map();
  const once = new Set();
  for (const problem of problems) {
    const same = `${problem.part} ${place(problem)} ${problem.name ?? ''} ${problem.text}`;
    if ((problem.part !== 'type' && typed.has(place(problem))) || once.has(same)) continue; // the linter repeats what the type checker says
    once.add(same);
    const key = keyOf(problem, isSyntax);
    if (groups.has(key)) groups.get(key).places.push(problem);
    else groups.set(key, { ...problem, rank: isSyntax(problem) ? 1 : rankOf(problem), places: [problem] });
  }
  const list = [...groups.values()];
  const hasSyntax = list.some(({ rank }) => rank === 1);
  const hasSetting = list.some((group) => group.rank === 2 && isCompiler(group));
  const hasType = list.some((group) => group.rank < 6 && isCompiler(group));
  for (const group of list) {
    const texts = [...new Set(group.places.map(({ text }) => text))];
    group.files = new Set(group.places.map(({ file }) => file)).size;
    group.kinds = texts.length;
    const names = new Set(texts.flatMap(quoted));
    // Five exports that one module has lost are one cause, and all five names count.
    group.members = texts.length > 1 ? [...new Set(texts.map((text) => quoted(text).at(-1)).filter(Boolean))] : [];
    group.origin = null;
    for (const [file, lines] of changed)
      for (const [line, text] of lines) {
        const isNamed = [...names].some((name) => new RegExp(`(?<![\\w$])${name.replaceAll('$', '\\$')}(?![\\w$])`).test(text));
        if (!group.origin && isNamed && !group.places.some((x) => x.file === file && x.line === line))
          group.origin = { file, line, text: text.trim() };
      }
    const mine = group.places.find(({ file, line }) => changed.get(file)?.has(line));
    if (mine) group.places = [mine, ...group.places.filter((x) => x !== mine)];
    group.near = Boolean(mine ?? group.origin);
    // Only the compiler repeats one mistake in many places. A tool that did not finish always counts by itself.
    group.follows = isCompiler(group) && ((hasSyntax && group.rank > 1) || (hasSetting && group.rank > 2) || (hasType && group.rank === 6));
  }
  return list.toSorted(
    (a, b) =>
      a.follows - b.follows ||
      a.rank - b.rank ||
      b.near - a.near ||
      b.places.length - a.places.length ||
      (a.places[0].file ?? '').localeCompare(b.places[0].file ?? '') ||
      a.places[0].line - b.places[0].line,
  );
}

// ---- the text ----
const cut = (text, width = LIMIT.width) => {
  const line = hide(text)
    .replaceAll(/\u001B\[[0-9;]*m/g, '')
    .replaceAll(/[\r\n\t]+/g, ' ');
  return line.length <= width ? line : `${line.slice(0, Math.ceil(width * 0.6) - 2)} .. ${line.slice(2 - Math.floor(width * 0.4))}`;
};
/** Without a file it is the part that failed. The compiler speaks of the whole project then. */
const where = ({ file, line, part, code = '' }) => (file ? `${file}${line ? `:${line}` : ''}` : code.startsWith('TS') ? 'web' : part);
const sum = (list) => list.reduce((count, group) => count + group.places.length, 0);

const headOf = (group, number) => {
  const { places, files, names, no } = group;
  const tests = `${names.length} tests: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ' ..' : ''}`;
  const spread = names.length > 1 ? tests : `${places.length} places in ${files} ${files === 1 ? 'file' : 'files'}`;
  const name = names.length === 1 ? `${names[0]}: ` : '';
  return cut(
    `${number}. ${where(places[0])}  ${group.code}: ${name}${places[0].text}${places.length > 1 ? `  [${spread}, log line ${no}]` : ''}`,
  );
};
/** What a cause says when there is room for more than one line. */
const moreOf = ({ places, origin, members }) => {
  const others = [...new Set(places.slice(1).map(where))].filter((x) => x !== where(places[0]));
  return [
    ...(origin ? [`   changed: ${where(origin)}  ${origin.text}`] : []),
    ...(members.length > 1 ? [`   names: ${members.join(', ')}`] : []),
    ...(places[0].deep ? [`   exactly: ${places[0].deep}`] : []),
    ...(others.length > 0 ? [`   also: ${others.slice(0, 3).join('  ')}`] : []),
  ].map((line) => cut(line));
};
const logOf = (title, list, raw) => {
  const full = [title, ''];
  for (const [i, group] of list.entries()) {
    group.names = [...new Set(group.places.map(({ name }) => name).filter(Boolean))];
    group.no = full.length + 1;
    full.push(`## ${i + 1}. ${group.code}: ${group.text}${group.follows ? ' (probably follows from an earlier cause)' : ''}`);
    if (group.origin) full.push(`changed: ${where(group.origin)}  ${group.origin.text}`);
    for (const place of group.places)
      full.push([where(place), place.name, group.kinds > 1 ? place.text : null, place.deep].filter(Boolean).join('  '));
    full.push('');
  }
  for (const [name, text] of Object.entries(raw)) full.push(`## output of ${name}`, text.trimEnd(), '');
  return full.join('\n');
};

/** Parts that shared one slot have one reason, and it has to fit into the line too. */
const partly = (part) => {
  const names = part.split(',');
  return names.length <= 4 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
};
/**
 * `raw` holds the whole output of the parts that failed, `notRun` the parts that had to wait for a failed one, and `missing` those without a result:
 * [{ part, text }]. `again` makes the command for a list of parts. Returns the exit code too: a failure counts more than a missing result.
 */
export function report({ tier, only = null, problems, changed, raw = {}, notRun = [], missing = [], again, log, took = '' }) {
  const isPart = only === null ? '' : ` (only ${only.join(', ')})`;
  const list = causes(problems, changed);
  const lost = missing.map(({ part, text }) => cut(`${partly(part)}: NO RESULT, neither passed nor failed. ${text}`));
  if (list.length === 0 && missing.length > 0) {
    const names = missing.map(({ part }) => part);
    const last = `NO RESULT gate ${tier}${isPart}: ${names.map(partly).join(', ')}. Everything else has passed. Run only that again when less is running`;
    const rest = notRun.length > 0 ? [cut(`not run because of this: ${notRun.join(', ')}`)] : [];
    return { code: 75, text: [...lost, ...rest, `again: ${again([...names, ...notRun])}`, last].join('\n'), full: '' };
  }
  if (list.length === 0) {
    const text =
      only === null
        ? `ok gate ${tier}: ${took}`
        : `ok, but only ${only.join(', ')}. That is a part of gate ${tier}, not the gate (${took})`;
    return { code: 0, text, full: '' };
  }
  const full = logOf(`gate ${tier}${isPart}: ${list.length} causes, ${sum(list)} problems`, list, raw);
  const own = list.filter((group) => !group.follows);
  const tail = list.slice(own.length);
  const [first] = list;
  const fix = `${where(first.origin ?? first.places[0])}  ${first.places[0].deep ?? first.places[0].text}`;
  const last = [
    ...(tail.length > 0 ? [`${sum(tail)} more problems probably follow from these, log line ${tail[0].no}`] : []),
    ...(notRun.length > 0 ? [cut(`not run because of this: ${notRun.join(', ')}`)] : []),
    ...lost,
    `log: ${log}`,
    `again: ${again(only)}`,
    cut(`FAIL gate ${tier}${isPart}: ${own.length} ${own.length === 1 ? 'cause' : 'causes'}. Fix first: ${fix}`, 320),
  ];
  // Every cause gets its first line before any cause gets a second one. Only the change that the first cause comes from has its line in any case.
  const room = LIMIT.lines - last.length;
  const heads = room - (first.origin ? 1 : 0);
  const shown = own.slice(0, own.length > heads ? heads - 1 : heads);
  const isCut = own.length > shown.length;
  let spare = room - shown.length - (isCut ? 1 : 0);
  const lines = shown.flatMap((group, i) => {
    const extra = moreOf(group).slice(0, spare);
    spare -= extra.length;
    return [headOf(group, i + 1), ...extra];
  });
  if (isCut) lines.push(`... ${own.length - shown.length} more causes, log line ${own[shown.length].no}`);
  return { code: 1, text: [...lines, ...last].join('\n'), full };
}
