// Is the schema exactly as wide as the data? Too narrow: a real answer is refused, or a way that the schema allows is never used. Too wide: a wrong value is accepted.
// The wrong values are made from the real answers and not from the schema, because a schema that says `string` where the engine has four words would only ask for a string.
import * as v from 'valibot';

/** Every way that a schema allows, as text. A kind that this does not know is an error, so that a new one cannot pass as covered. */
export function ways(schema, at = '', out = new Set()) {
  switch (schema.type) {
    case 'object':
    case 'loose_object':
    case 'strict_object':
      for (const [key, inner] of Object.entries(schema.entries)) ways(inner, at ? `${at}.${key}` : key, out);
      break;
    case 'array':
      if (!schema.pipe?.some(({ type }) => type === 'min_length')) out.add(`${at} empty`);
      if (schema.item.type !== 'never') {
        out.add(`${at} filled`);
        ways(schema.item, `${at}[]`, out);
      }
      break;
    case 'nullable':
      out.add(`${at} null`);
      ways(schema.wrapped, at, out);
      break;
    case 'optional':
    case 'exact_optional':
      out.add(`${at} missing`).add(`${at} there`);
      ways(schema.wrapped, at, out);
      break;
    case 'union':
      schema.options.forEach((option, i) => {
        out.add(`${at} choice ${i + 1} (${option.type})`);
        if (option.type !== 'null') ways(option, `${at}|${i + 1}`, out);
      });
      break;
    case 'picklist':
      for (const word of schema.options) out.add(`${at} ${JSON.stringify(word)}`);
      break;
    case 'literal':
      out.add(`${at} ${JSON.stringify(schema.literal)}`);
      break;
    case 'boolean':
      out.add(`${at} true`).add(`${at} false`);
      break;
    case 'string':
    case 'number':
    case 'custom':
    case 'unknown':
    case 'record':
      out.add(`${at} value`);
      break;
    case 'never':
      break;
    default:
      throw new Error(`${at}: ways() does not know ${schema.type}`);
  }
  return out;
}
export function use(schema, value, hits, at = '') {
  switch (schema.type) {
    case 'object':
    case 'loose_object':
    case 'strict_object':
      for (const [key, inner] of Object.entries(schema.entries)) {
        const where = at ? `${at}.${key}` : key;
        if (!(key in value)) {
          if (inner.type === 'optional' || inner.type === 'exact_optional') hits.add(`${where} missing`);
          continue;
        }
        use(inner, value[key], hits, where);
      }
      break;
    case 'array':
      hits.add(`${at} ${value.length ? 'filled' : 'empty'}`);
      for (const item of value) use(schema.item, item, hits, `${at}[]`);
      break;
    case 'nullable':
      if (value === null) hits.add(`${at} null`);
      else use(schema.wrapped, value, hits, at);
      break;
    case 'optional':
    case 'exact_optional':
      hits.add(`${at} there`);
      use(schema.wrapped, value, hits, at);
      break;
    case 'union': {
      const i = schema.options.findIndex((option) => v.safeParse(option, value).success);
      hits.add(`${at} choice ${i + 1} (${schema.options[i].type})`);
      if (schema.options[i].type !== 'null') use(schema.options[i], value, hits, `${at}|${i + 1}`);
      break;
    }
    case 'picklist':
      hits.add(`${at} ${JSON.stringify(value)}`);
      break;
    case 'literal':
      hits.add(`${at} ${JSON.stringify(value)}`);
      break;
    case 'boolean':
      hits.add(`${at} ${value}`);
      break;
    case 'string':
    case 'number':
    case 'custom':
    case 'unknown':
    case 'record':
      hits.add(`${at} value`);
      break;
    default:
      throw new Error(`${at}: use() does not know ${schema.type}`);
  }
}

const kindOf = (value) => (value === null ? 'null' : Array.isArray(value) ? 'list' : typeof value);
const KEY = /^[A-Z][A-Z0-9]*-[0-9]+$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d/;
/** What the answers hold at every place: kinds, words, and a sample that has something there. Inside `open` places any key and value may stand. */
export function places(list, open) {
  const seen = new Map();
  const objects = new Map();
  const holders = new Map();
  const visit = (value, at, root, steps) => {
    const kind = kindOf(value);
    const it = seen.get(at) ?? seen.set(at, { kinds: new Set(), words: new Set(), many: 0, whole: true, first: null }).get(at);
    it.kinds.add(kind);
    if (kind !== 'null') {
      it.first ??= { root, steps };
      it.many += 1;
    }
    if (kind === 'string' && it.words.size < 40) it.words.add(value);
    if (kind === 'number' && !(Number.isInteger(value) && value >= 0)) it.whole = false;
    if (open.includes(at)) return;
    if (kind === 'list') value.forEach((item, i) => visit(item, `${at}[]`, root, [...steps, i]));
    if (kind === 'object') {
      objects.set(at, (objects.get(at) ?? 0) + 1);
      for (const [key, inner] of Object.entries(value)) {
        const where = at ? `${at}.${key}` : key;
        holders.set(where, [at, (holders.get(where)?.[1] ?? 0) + 1]);
        visit(inner, where, root, [...steps, key]);
      }
    }
  };
  for (const one of list) visit(one, '', one, []);
  for (const [where, [parent, times]] of holders) if (times < objects.get(parent)) seen.get(where).kinds.add('missing');
  return seen;
}
/** Is this place in the list? `*` stands for the rest of one or more steps. An entry that is asked for counts as needed. */
const listed = (list = {}, needed = new Set()) => {
  const all = Object.keys(list).map((name) => [
    name,
    new RegExp(
      `^${name
        .split('*')
        .map((part) => part.replace(/[.[\]]/g, '\\$&'))
        .join('.+')}$`,
    ),
  ]);
  return (at) => {
    const hit = all.find(([, pattern]) => pattern.test(at));
    if (hit) needed.add(hit[0]);
    return Boolean(hit);
  };
};
/** [[place, name, wrong answer]]: a real answer with one thing changed that no real answer ever has. `word` marks the ones that a `free` place may take. */
function* wrongs(seen, more = {}) {
  const change = ({ root, steps }, edit) => {
    const copy = structuredClone(root);
    let at = copy;
    for (const step of steps.slice(0, -1)) at = at[step];
    edit(at, steps.at(-1));
    return copy;
  };
  for (const [at, { kinds, words, many, whole, first }] of seen) {
    if (!at || !first) continue;
    const put = (name, value, word = false) => ({
      at,
      name: `${at} ${name}`,
      word,
      answer: change(first, (parent, key) => {
        parent[key] = value;
      }),
    });
    const real = [...kinds].filter((kind) => kind !== 'null' && kind !== 'missing');
    const texts = [...words];
    if (!kinds.has('null')) yield put('is null', null);
    if (!at.endsWith('[]') && !kinds.has('missing'))
      yield {
        at,
        name: `${at} is missing`,
        word: false,
        answer: change(first, (parent, key) => {
          delete parent[key];
        }),
      };
    for (const kind of real) yield put(`is no ${kind}`, { string: 7, number: '7', boolean: 'true', list: 'none', object: 'none' }[kind]);
    if (more[at] !== undefined) yield put(`is ${JSON.stringify(more[at])}`, more[at]);
    if (real[0] === 'number') yield put('is Infinity', Infinity); // JSON.parse('1e999')
    if (real[0] === 'number' && whole) {
      yield put('is -1', -1, true);
      yield put('is 1.5', 1.5, true);
      if (/percent$/i.test(at)) yield put('is 101', 101);
    }
    if (!texts.length) continue;
    if (texts.every((text) => KEY.test(text))) yield put('is no issue key', '../x');
    else if (texts.every((text) => TIME.test(text))) yield put('is no time', 'yesterday');
    else if (texts.length <= 24 && (many < 20 || texts.length * 2 <= many) && texts.every((text) => /^[A-Za-z][\w-]*$/.test(text)))
      yield put('is an unknown word', 'bogus', true);
  }
}
/** Small answers first, so that the wrong answers, which are copies of the first that fits, are small too. */
const small = (list) =>
  list
    .map((one) => [JSON.stringify(one).length, one])
    .sort(([a], [b]) => a - b)
    .map(([, one]) => one);
/** Version 1 may gain keys, and the page ignores those that it does not know. So these are a few of the answers with one more key in every object. */
function tomorrow(list, open) {
  const seen = new Set();
  return list.flatMap((one) => {
    const before = seen.size;
    const grow = (value, at) => {
      if (value === null || typeof value !== 'object' || open.includes(at)) return value;
      if (Array.isArray(value)) return value.map((item) => grow(item, `${at}[]`));
      seen.add(at);
      return {
        ...Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, grow(inner, at ? `${at}.${key}` : key)])),
        'key of tomorrow': 1,
      };
    };
    const grown = grow(one, '');
    return seen.size > before ? [grown] : [];
  });
}
/** Nothing of the schema goes into the wrong answers, so they are made once for each list. */
const made = new WeakMap();
function wrongsOf(list, open, more) {
  const old = made.get(list);
  if (old !== undefined) return old;
  const answers = small(list);
  const seen = places(answers, open);
  const all = { bad: [...wrongs(seen, more)], seen, grown: tomorrow(answers, open) };
  made.set(list, all);
  return all;
}
/** All that is wrong with one schema, as text, one at a time. `answers` are the ones that it must accept: all of them, or a few that use every way. */
export function* complaints(schema, list, rules = {}, answers = list) {
  const hits = new Set();
  const all = ways(schema);
  const open = Object.keys(rules.open ?? {});
  const { bad, seen, grown } = wrongsOf(list, open, rules.wrong);
  const known = new Set();
  const names = (inner, at) => {
    known.add(at);
    if (inner.wrapped) names(inner.wrapped, at);
    if (inner.item) names(inner.item, `${at}[]`);
    if (inner.type === 'union') for (const one of inner.options) names(one, at);
    if (inner.entries) for (const [key, one] of Object.entries(inner.entries)) names(one, at ? `${at}.${key}` : key);
  };
  names(schema, '');
  for (const at of seen.keys()) if (!known.has(at)) yield `not in the schema: ${at}`;
  for (const one of answers) {
    const result = v.safeParse(schema, one);
    if (!result.success) {
      const [issue] = result.issues;
      yield `refused: ${v.getDotPath(issue)}: ${issue.message}`;
      return;
    }
    use(schema, one, hits);
  }
  for (const one of grown) {
    const { issues: [issue] = [] } = v.safeParse(schema, one);
    if (issue) yield `refuses a new key: ${v.getDotPath(issue)}: ${issue.message}`;
  }
  const needed = new Set();
  const unused = listed(rules.unused, needed);
  const free = listed(rules.free, needed);
  for (const way of all) if (!hits.has(way) && !unused(way)) yield `never used: ${way}`;
  for (const { at, name, word, answer } of bad) if (v.safeParse(schema, answer).success && !(word && free(at))) yield `accepted: ${name}`;
  for (const at of [
    ...[...open, ...Object.keys(rules.wrong ?? {})].filter((name) => !seen.has(name)),
    ...[...Object.keys(rules.free ?? {}), ...Object.keys(rules.unused ?? {})].filter((name) => !needed.has(name)),
  ])
    yield `nobody needs the rule: ${at}`;
}
export const judge = (schema, list, rules, answers) => [...complaints(schema, list, rules, answers)];
/** Few and small answers that use every way of a schema, for whoever has to judge often. */
export const few = (schema, list) => {
  const used = new Set();
  return small(list).filter((one) => {
    const before = used.size;
    use(schema, one, used);
    return used.size > before;
  });
};
