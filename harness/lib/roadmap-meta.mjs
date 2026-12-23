// The `roadmap-meta` block at the end of a Linear issue body: parse, serialize, lossless upsert,
// plus everything derived from a body (acceptance criteria, summary, phase, badge, tone).
// Pure module: no I/O, no clock, no randomness. Bodies are untrusted, so reading never throws.

export const META_INFO = 'roadmap-meta';
export const UNASSIGNED_LANE = '미분류';
export const ISSUE_KEY_RE = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

const META_KEY_RE = /^[A-Za-z_][A-Za-z0-9_-]*$/;
const PHASE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const COMPLEXITIES = ['low', 'medium', 'high'];
const STANDARD_KEYS = [
  'roadmap', 'lanes', 'repo',
  'lane', 'code', 'phase', 'badge', 'complexity', 'domain', 'tentative', 'soft_deps', 'summary',
];
const SOFT_DEPS_ALIASES = new Set(['softDeps', 'soft-deps']);

const PHASES = {
  proposed: { badge: '잠정', tone: 'tentative' },
  backlog: { badge: '대기', tone: 'idle' },
  brainstorming: { badge: '브레인스토밍', tone: 'active' },
  'spec-review': { badge: 'spec 리뷰', tone: 'active' },
  implementing: { badge: '구현 중', tone: 'active' },
  reviewing: { badge: '리뷰/최적화', tone: 'active' },
  verifying: { badge: '검증 중', tone: 'active' },
  done: { badge: '완료', tone: 'done' },
  canceled: { badge: '취소', tone: 'canceled' },
};
const TONE_BY_STATUS = { done: 'done', canceled: 'canceled', active: 'active', todo: 'idle' };

export const canonicalKey = (key) => (SOFT_DEPS_ALIASES.has(key) ? 'soft_deps' : key);

// ---------------------------------------------------------------------------------------------
// Markdown block scan
// ---------------------------------------------------------------------------------------------

function splitLines(text) {
  const lines = [];
  for (let start = 0; start < text.length;) {
    const newline = text.indexOf('\n', start);
    const end = newline === -1 ? text.length : newline + 1;
    let textEnd = newline === -1 ? text.length : newline;
    if (textEnd > start && text[textEnd - 1] === '\r') textEnd -= 1;
    lines.push({ start, end, text: text.slice(start, textEnd), eol: text.slice(textEnd, end) });
    start = end;
  }
  return lines;
}

function indentWidth(text) {
  let width = 0;
  for (const char of text) {
    if (char === ' ') width += 1;
    else if (char === '\t') width += 4 - (width % 4);
    else break;
  }
  return width;
}

function closesFence(text, fence) {
  const marker = text.trim();
  return indentWidth(text) - fence.offset <= 3
    && marker.length >= fence.length
    && [...marker].every((char) => char === fence.char);
}

/**
 * One pass over a body with CommonMark fence rules. Marks lines that are code or HTML comment
 * (`hidden`), records root-level headings, and returns every fenced block and roadmap-meta comment.
 * List items are tracked so that a fence indented inside a list is still recognized as a fence.
 */
function scan(body) {
  const lines = splitLines(body);
  const blocks = [];
  const listOffsets = [];
  let fence = null;

  const endFence = (contentEnd, rangeEnd) => {
    blocks.push({ ...fence, form: 'fence', contentEnd, range: [fence.start, rangeEnd] });
    fence = null;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const blank = line.text.trim() === '';
    const indent = indentWidth(line.text);

    // A fence inside a list item also ends where the item ends.
    if (fence && !blank && indent < fence.offset) endFence(line.start, line.start);
    if (fence) {
      line.hidden = true;
      if (closesFence(line.text, fence)) endFence(line.start, line.end - line.eol.length);
      continue;
    }
    if (blank) continue;

    while (listOffsets.length && indent < listOffsets.at(-1)) listOffsets.pop();
    let offset = listOffsets.at(-1) ?? 0;
    let column = indent;
    let rest = line.text.trimStart();

    while (column - offset <= 3) {
      const open = /^(`{3,}|~{3,})(.*)$/.exec(rest);
      if (open && !(open[1][0] === '`' && open[2].includes('`'))) {
        line.hidden = true;
        fence = {
          start: line.start,
          offset,
          char: open[1][0],
          length: open[1].length,
          info: open[2].trim(),
          contentStart: line.end,
          eol: line.eol || '\n',
        };
        break;
      }
      const item = /^(?:[-*+]|\d{1,9}[.)])\s{1,4}(?=\S)/.exec(rest);
      if (!item) break;
      column += item[0].length;
      offset = column;
      listOffsets.push(offset);
      rest = rest.slice(item[0].length);
    }
    if (fence) continue;

    if (rest.startsWith('<!--') && column - offset <= 3) {
      const close = body.indexOf('-->', line.start + line.text.indexOf('<!--') + 4);
      if (close !== -1) {
        const open = /^<!--\s*roadmap-meta(?=\s|-->|$)/.exec(line.text);
        if (open) {
          blocks.push({
            form: 'comment',
            contentStart: line.start + open[0].length,
            contentEnd: close,
            range: [line.start, close + 3],
            eol: line.eol || '\n',
          });
        }
        while (lines[i].end < close + 3) lines[i++].hidden = true;
        lines[i].hidden = true;
        continue;
      }
    }

    const heading = offset === 0 && indent <= 3 ? /^(#{1,6})(?:\s+(.*))?$/.exec(rest) : null;
    if (heading) line.heading = { level: heading[1].length, text: headingText(heading[2] ?? '') };
  }

  const unclosed = fence;
  if (fence) endFence(body.length, body.length);
  return { lines, blocks, unclosed };
}

/** Heading text without closing hashes, emphasis or a leading section number. */
function headingText(raw) {
  let text = raw.trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === '#') end -= 1;
  if (end < text.length && (end === 0 || /\s/.test(text[end - 1]))) text = text.slice(0, end);
  return text.replace(/[*`]|__/g, '').trim().replace(/^\d+(?:\.\d+)*[.)]?\s+/, '');
}

function locateMeta(body) {
  const { blocks, unclosed } = scan(body);
  const fences = blocks.filter((b) => b.form === 'fence' && b.offset === 0 && b.info === META_INFO);
  const comments = blocks.filter((b) => b.form === 'comment');
  return {
    block: fences.at(-1) ?? comments.at(-1) ?? null,
    count: fences.length + comments.length,
    unclosed,
  };
}

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

const ok = (value) => ({ ok: true, value });
const fail = (message) => ({ ok: false, message });

function parseScalar(text) {
  if (text.startsWith('"')) {
    try {
      return ok(JSON.parse(text));
    } catch {
      return fail('invalid double-quoted string');
    }
  }
  if (text.startsWith("'")) {
    const quoted = /^'((?:[^']|'')*)'$/.exec(text);
    return quoted ? ok(quoted[1].replaceAll("''", "'")) : fail('invalid single-quoted string');
  }
  if (text === 'null' || text === '~') return ok(null);
  if (/^true$/i.test(text)) return ok(true);
  if (/^false$/i.test(text)) return ok(false);
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
    const number = Number(text);
    // An integer too large for a double would come back changed, so it stays text.
    if (text.includes('.') || Number.isSafeInteger(number)) return ok(number);
  }
  return ok(text);
}

function parseInlineArray(text) {
  const items = [];
  const last = text.length - 1;
  let i = 1;
  const skipSpace = () => {
    while (i <= last && /\s/.test(text[i])) i += 1;
  };

  skipSpace();
  while (text[i] !== ']') {
    const start = i;
    const quote = text[i];
    if (quote === '"') {
      for (i += 1; i <= last && text[i] !== '"'; i += 1) if (text[i] === '\\') i += 1;
      i += 1;
    } else if (quote === "'") {
      for (i += 1; i <= last && (text[i] !== "'" || text[i + 1] === "'"); i += 1) {
        if (text[i] === "'") i += 1;
      }
      i += 1;
    } else {
      while (i <= last && !',[]'.includes(text[i])) i += 1;
    }
    if (i > last) return fail('unterminated array');

    const token = text.slice(start, i).trim();
    if (token === '') return fail('empty or nested array element');
    const element = parseScalar(token);
    if (!element.ok) return element;
    items.push(element.value);

    skipSpace();
    if (text[i] === ',') {
      i += 1;
      skipSpace();
      if (i > last) return fail('unterminated array');
    } else if (text[i] !== ']') {
      return fail('expected "," or "]" in array');
    }
  }
  return i === last ? ok(items) : fail('unexpected text after "]"');
}

/** Parses one meta value: a scalar or an inline array. Never throws. */
export function parseMetaValue(input) {
  const text = String(input).trim();
  return text.startsWith('[') ? parseInlineArray(text) : parseScalar(text);
}

const isScalar = (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value);
const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Quotes, control characters and outer whitespace never survive as a bare string.
const isPlain = (text) => text !== '' && text.trim() === text && !/["\u0000-\u001f\u007f]/.test(text);

function formatScalar(value, inArray) {
  if (!isScalar(value)) throw new TypeError(`Unsupported roadmap-meta value: ${typeof value}`);
  if (typeof value !== 'string') return String(value);
  if (!isPlain(value) || (inArray && /[,[\]']/.test(value))) return JSON.stringify(value);
  const parsed = inArray ? parseScalar(value) : parseMetaValue(value);
  return parsed.ok && parsed.value === value ? value : JSON.stringify(value);
}

function formatValue(key, value) {
  if (Array.isArray(value)) return `[${value.map((item) => formatScalar(item, true)).join(', ')}]`;
  if (key === 'summary' && typeof value === 'string') return JSON.stringify(value);
  return formatScalar(value, false);
}

function formatLine(key, value) {
  if (!META_KEY_RE.test(key)) throw new TypeError(`Invalid roadmap-meta key: ${JSON.stringify(key)}`);
  return `${key}: ${formatValue(canonicalKey(key), value)}`;
}

/** One line inside a block. `null` for blank lines and `#` comments. */
function parseLine(text) {
  const trimmed = text.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  const colon = text.indexOf(':');
  const key = colon === -1 ? '' : text.slice(0, colon).trim();
  if (!META_KEY_RE.test(key)) return { key: null, ...fail('expected "key: value"') };
  const after = text.slice(colon + 1);
  const valueStart = colon + 1 + (after.length - after.trimStart().length);
  const valueText = after.trim();
  return { key, valueStart, valueEnd: valueStart + valueText.length, ...parseMetaValue(valueText) };
}

// ---------------------------------------------------------------------------------------------
// Block: parse, serialize, upsert, validate, normalize
// ---------------------------------------------------------------------------------------------

/**
 * Reads the roadmap-meta block of a body. `meta` keeps keys as written; when two lines resolve to
 * the same key the last one wins. `range` is the block's [start, end) and `raw` is that slice.
 */
export function parseRoadmapMeta(body) {
  const text = typeof body === 'string' ? body : '';
  const { block, count } = locateMeta(text);
  if (!block) return { found: false, form: null, meta: {}, raw: null, range: null, errors: [] };

  const errors = [];
  const lineAt = (position) => text.slice(0, position).split('\n').length;
  if (count > 1) {
    errors.push({
      code: 'meta_multiple_blocks',
      line: lineAt(block.range[0]),
      message: `meta_multiple_blocks: ${count} roadmap-meta blocks found, using the one on this line`,
    });
  }

  const values = new Map();
  const firstLine = lineAt(block.contentStart);
  splitLines(text.slice(block.contentStart, block.contentEnd)).forEach((line, index) => {
    const entry = parseLine(line.text);
    if (!entry) return;
    const report = (message) => errors.push({ code: 'meta_parse_error', line: firstLine + index, message });
    if (!entry.ok) {
      report(entry.key ? `${entry.key}: ${entry.message}` : entry.message);
      return;
    }
    const canonical = canonicalKey(entry.key);
    if (values.has(canonical)) report(`duplicate key "${entry.key}", the last value wins`);
    values.set(canonical, [entry.key, entry.value]);
  });

  return {
    found: true,
    form: block.form,
    meta: Object.fromEntries(values.values()),
    raw: text.slice(...block.range),
    range: block.range,
    errors,
  };
}

/** Fenced block with standard keys first, then the remaining keys in input order. */
export function serializeRoadmapMeta(meta) {
  const rank = (key) => {
    const index = STANDARD_KEYS.indexOf(canonicalKey(key));
    return index === -1 ? STANDARD_KEYS.length : index;
  };
  const lines = Object.entries(meta ?? {})
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([key, value]) => formatLine(key, value));
  return ['```' + META_INFO, ...lines, '```'].join('\n');
}

function appendBlock(body, block, unclosed) {
  let base = body.trimEnd();
  // Text after an unclosed fence would become part of that fence.
  if (unclosed && unclosed.offset === 0) base += `\n${unclosed.char.repeat(unclosed.length)}`;
  return base === '' ? block : `${base}\n\n${block}`;
}

function patchLines(content, changes, eol) {
  const pending = new Map(changes);
  const kept = [];
  for (const line of splitLines(content).reverse()) {
    const entry = parseLine(line.text);
    const key = entry?.key ? canonicalKey(entry.key) : null;
    if (key === null || !changes.has(key)) {
      kept.unshift(line.text + line.eol);
      continue;
    }
    const value = changes.get(key);
    // Only the last line of a key is live; earlier duplicates go away.
    const live = pending.delete(key);
    if (value === null || !live) continue;
    if (entry.ok && sameValue(entry.value, value)) {
      kept.unshift(line.text + line.eol);
      continue;
    }
    const bare = entry.valueStart === entry.valueEnd && line.text.trimEnd().endsWith(':')
      && !/\s$/.test(line.text);
    kept.unshift(line.text.slice(0, entry.valueStart) + (bare ? ' ' : '')
      + formatValue(key, value) + line.text.slice(entry.valueEnd) + line.eol);
  }

  let result = kept.join('');
  for (const [key, value] of pending) {
    if (value === null) continue;
    if (result !== '' && !result.endsWith('\n')) result += eol;
    result += formatLine(key, value) + eol;
  }
  return result;
}

/**
 * Applies a patch to the body's meta block and leaves every byte outside it alone.
 * `null` deletes a key, `undefined` is ignored, and a patch that changes nothing returns the input.
 * A comment-form block is rewritten as a fence at the end, because editors may drop HTML comments.
 */
export function upsertRoadmapMeta(body, patch) {
  const text = typeof body === 'string' ? body : '';
  const changes = new Map();
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === undefined) continue;
    if (!META_KEY_RE.test(key)) throw new TypeError(`Invalid roadmap-meta key: ${JSON.stringify(key)}`);
    changes.set(canonicalKey(key), value);
  }
  if (changes.size === 0) return text;

  const { block, unclosed } = locateMeta(text);
  if (!block) {
    const added = [...changes].filter(([, value]) => value !== null);
    return added.length ? appendBlock(text, serializeRoadmapMeta(Object.fromEntries(added)), unclosed) : text;
  }

  const content = text.slice(block.contentStart, block.contentEnd);
  const next = patchLines(content, changes, block.eol);
  if (next === content) return text;

  if (block.form === 'fence') {
    const head = text.slice(0, block.contentStart);
    return head + (head.endsWith('\n') ? '' : block.eol) + next + text.slice(block.contentEnd);
  }
  const inner = next.trim();
  const longestRun = Math.max(2, ...[...inner.matchAll(/^\s*(`+)/gm)].map((match) => match[1].length));
  const marker = '`'.repeat(longestRun + 1);
  return appendBlock(
    text.slice(0, block.range[0]) + text.slice(block.range[1]),
    [marker + META_INFO, ...(inner ? [inner] : []), marker].join('\n'),
    unclosed,
  );
}

const STRING_KEYS = new Set(['lane', 'code', 'badge', 'domain', 'summary', 'repo']);

function metaValueError(key, value) {
  switch (canonicalKey(key)) {
    case 'complexity':
      return COMPLEXITIES.includes(value) ? null : 'must be low, medium or high';
    case 'tentative':
    case 'roadmap':
      return typeof value === 'boolean' ? null : 'must be true or false';
    case 'soft_deps':
      return Array.isArray(value) && value.every((v) => typeof v === 'string' && ISSUE_KEY_RE.test(v))
        ? null : 'must be an array of issue keys, for example [DEMO-1]';
    case 'lanes':
      return Array.isArray(value) && value.every((v) => typeof v === 'string')
        ? null : 'must be an array of strings';
    case 'phase':
      return typeof value === 'string' && PHASE_RE.test(value) ? null : 'must be a kebab-case string';
    default:
      break;
  }
  if (STRING_KEYS.has(key)) {
    return typeof value === 'string' ? null : 'must be a string; quote values that look like another type';
  }
  const items = Array.isArray(value) ? value : [value];
  // The flat grammar has no exponent form, so such a number would come back as text.
  const storable = (v) => isScalar(v) && (typeof v !== 'number' || parseScalar(String(v)).value === v);
  return items.every(storable) ? null : 'must be a string, number, boolean or an array of those';
}

/** Strict check before a write. Returns `[{ key, message }]`; empty means valid. */
export function validateMetaPatch(patch) {
  return Object.entries(patch ?? {}).flatMap(([key, value]) => {
    if (!META_KEY_RE.test(key)) return [{ key, message: 'is not a valid key name' }];
    if (value === null || value === undefined) return [];
    const message = metaValueError(key, value);
    return message ? [{ key, message }] : [];
  });
}

function toText(value) {
  if (value === null || !['string', 'number', 'boolean'].includes(typeof value)) return null;
  return String(value).trim() || null;
}

const toFlag = (value) => value === true || (typeof value === 'string' && value.trim().toLowerCase() === 'true');

function softDepTokens(meta) {
  const entry = Object.entries(meta ?? {}).findLast(([key]) => canonicalKey(key) === 'soft_deps');
  const value = entry?.[1];
  if (value === null || value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map((token) => String(token).trim().toUpperCase());
}

/** soft_deps tokens that are not issue keys and are therefore dropped by normalizeMeta. */
export const invalidSoftDeps = (meta) => softDepTokens(meta).filter((token) => !ISSUE_KEY_RE.test(token));

/** Coerces untrusted meta into fixed types. Never throws. */
export function normalizeMeta(meta) {
  const source = meta !== null && typeof meta === 'object' ? meta : {};
  const complexity = toText(source.complexity)?.toLowerCase();
  let lanes = [];
  if (Array.isArray(source.lanes)) lanes = source.lanes.map(toText).filter((lane) => lane !== null);
  else if (typeof source.lanes === 'string' && source.lanes.trim()) lanes = [source.lanes.trim()];
  return {
    lane: toText(source.lane),
    code: toText(source.code),
    phase: toText(source.phase),
    badge: toText(source.badge),
    complexity: COMPLEXITIES.includes(complexity) ? complexity : null,
    domain: toText(source.domain),
    tentative: toFlag(source.tentative),
    softDeps: [...new Set(softDepTokens(source).filter((token) => ISSUE_KEY_RE.test(token)))],
    summary: toText(source.summary),
    roadmap: toFlag(source.roadmap),
    lanes,
    repo: toText(source.repo),
  };
}

// ---------------------------------------------------------------------------------------------
// Derived from the body
// ---------------------------------------------------------------------------------------------

/** Visible lines of the first section whose heading matches, or null when there is none. */
function sectionLines(lines, matches) {
  const start = lines.findIndex((line) => line.heading && matches(line.heading.text));
  if (start === -1) return null;
  const { level } = lines[start].heading;
  const length = lines.slice(start + 1).findIndex((line) => line.heading && line.heading.level <= level);
  return lines.slice(start + 1, length === -1 ? undefined : start + 1 + length);
}

const AC_HEADINGS = new Set(['acceptance criteria', '수용 기준', '인수 조건', '완료 조건']);

/** Counts task-list items in the acceptance-criteria section, or in the whole body without one. */
export function extractAcceptanceCriteria(body) {
  const { lines } = scan(typeof body === 'string' ? body : '');
  const scope = sectionLines(lines, (text) => AC_HEADINGS.has(text.toLowerCase())) ?? lines;
  const items = [];
  for (const line of scope) {
    if (line.hidden) continue;
    const match = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\](?:\s+(.*))?$/.exec(line.text);
    if (match) items.push({ text: (match[2] ?? '').trim(), checked: match[1] !== ' ' });
  }
  return { total: items.length, checked: items.filter((item) => item.checked).length, items };
}

function toProse(line) {
  if (line.hidden || line.heading) return '';
  // Only the start of a line can end up in a summary, so very long lines are cut before the regexes.
  const text = line.text.trim().slice(0, 2000)
    .replace(/^(?:>\s*)+/, '')
    .replace(/^(?:[-*+]|\d{1,9}[.)])\s+/, '')
    .replace(/^\[[ xX]\]\s+/, '');
  if (text.startsWith('|') || /^([-*_])(?:\s*\1){2,}$/.test(text)) return '';
  const prose = text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(?<!\\)(?:\*{1,3}|~~)(?=\S)|(?<=[^\s\\])(?:\*{1,3}|~~)/g, '')
    .replace(/(?<![\p{L}\p{N}\\])_{1,3}(?=\S)|(?<=[^\s\\])_{1,3}(?![\p{L}\p{N}])/gu, '')
    .replaceAll('`', '')
    .replace(/\\([\\*_{}[\]()#+\-.!~>|])/g, '$1')
    .trim();
  // A line that is only a parenthesis, ASCII or full-width, is a template placeholder.
  return /^[(\uff08][^()\uff08\uff09]*[)\uff09]$/.test(prose) ? '' : prose;
}

/** Card summary: meta.summary, else the first prose line of the Context section, of the body, or the title. */
export function summarize(body, meta, { title, maxLen = 140 } = {}) {
  const firstProse = (lines) => lines?.map(toProse).find(Boolean);
  let text = normalizeMeta(meta).summary;
  if (!text) {
    const { lines } = scan(typeof body === 'string' ? body : '');
    text = firstProse(sectionLines(lines, (heading) => /^context\b/i.test(heading)))
      ?? firstProse(lines) ?? title ?? '';
  }
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length > maxLen ? `${chars.slice(0, maxLen).join('').trimEnd()}…` : chars.join('');
}

// ---------------------------------------------------------------------------------------------
// Phase, badge, tone, tentative
// ---------------------------------------------------------------------------------------------

const toKebab = (value) => value
  .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1-$2')
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, '-')
  .replace(/^-|-$/g, '');

/** The phase written in meta as kebab-case, or null. */
export const metaPhase = (meta) => toKebab(normalizeMeta(meta).phase ?? '') || null;

/** Terminal phases come only from the Linear state; a terminal phase in meta alone is ignored. */
export function inferPhase({ meta, stateType, stateName } = {}) {
  if (stateType === 'completed') return 'done';
  if (stateType === 'canceled' || stateType === 'duplicate') return 'canceled';
  const phase = metaPhase(meta);
  if (phase && phase !== 'done' && phase !== 'canceled') return phase;
  if (normalizeMeta(meta).tentative) return 'proposed';
  if (stateType === 'started') return /review/i.test(stateName ?? '') ? 'reviewing' : 'implementing';
  return 'backlog';
}

const phaseInfo = (phase) => (Object.hasOwn(PHASES, phase) ? PHASES[phase] : null);

export const defaultBadge = (phase) => phaseInfo(phase)?.badge ?? phase;
export const inferBadge = (phase, meta) => normalizeMeta(meta).badge ?? defaultBadge(phase);
export const inferTone = (phase, status) => phaseInfo(phase)?.tone ?? TONE_BY_STATUS[status] ?? 'idle';

/** Only an open issue can be tentative: once done or canceled a proposal is an ordinary issue. */
export function inferTentative({ meta, phase, status }) {
  return (status === 'todo' || status === 'active') && (normalizeMeta(meta).tentative || phase === 'proposed');
}

// ---------------------------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------------------------

const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();

/** Section text that cannot leak an unclosed fence into the sections after it. */
function sectionText(text, placeholder) {
  const value = typeof text === 'string' ? text.trim() : '';
  if (!value) return placeholder;
  const { unclosed } = scan(value);
  return unclosed && unclosed.offset === 0 ? `${value}\n${unclosed.char.repeat(unclosed.length)}` : value;
}

const joinSections = (parts) => parts.filter((part) => part !== '').join('\n\n');

/** The standard four-section issue body with its meta block last. */
export function buildIssueBody({ context, spec, acceptanceCriteria, verification, meta } = {}) {
  const criteria = acceptanceCriteria ?? ['핵심 동작이 테스트로 검증됨', '엣지 케이스 및 에러 처리 확인'];
  return joinSections([
    '## 1. Context & Brainstorming',
    sectionText(context, '* 배경 및 목표 작성'),
    '## 2. Spec',
    sectionText(spec, '* 설계 및 변경 범위 작성'),
    '## 3. Acceptance Criteria',
    criteria.map((item) => `- [ ] ${oneLine(item)}`).join('\n'),
    '## 4. Verification & Delivery',
    sectionText(verification, '* 검증 결과 및 PR 링크 기록 예정'),
    serializeRoadmapMeta(meta),
  ]);
}

/** Roadmap parent body: overview, one bullet per swimlane, and `roadmap: true` meta. */
export function buildRoadmapBody({ overview, lanes = [], meta } = {}) {
  return joinSections([
    '## Roadmap Overview',
    sectionText(overview, '* 로드맵 개요 작성'),
    '## Swimlanes',
    lanes.map((lane) => `* **${oneLine(lane)}**`).join('\n') || '* (작성 예정)',
    serializeRoadmapMeta({ ...meta, roadmap: true, lanes }),
  ]);
}
