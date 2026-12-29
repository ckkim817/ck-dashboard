// The rules for PR text, commits and added lines that a machine can decide. Pure module: text in, problems out.
// The source is rules 9 to 11 of the worker-rules skill; test/kit.test.mjs compares the two.

import { BANNED_PUNCT, GUARDS } from './skills.mjs';

export const TYPES = ['feat', 'fix', 'refactor', 'test', 'docs', 'chore'];
export const HEADINGS = ['배경', '변경 사항', '범위', '트레이드오프', '영향도', '검증'];
export const MAX_LINES = 40;

/** Guards for added lines. The other guards hit invented data in fixtures and lockfiles, so a reviewer looks for those. */
const LINE_GUARDS = ['home_path', 'email', 'secret', 'orca_runtime_id'];
const TEXT_GUARDS = [...LINE_GUARDS, 'linear_workspace', 'uuid'];
/** Files that others wrote: they contain addresses and punctuation of their own. */
const THIRD_PARTY = /(?:^|\/)(?:licenses\/|(?:package-lock\.json|bun\.lock|pnpm-lock\.yaml|yarn\.lock)$)/;
const THIRD_PARTY_GUARDS = ['home_path', 'secret'];

const SUBJECT = new RegExp(`^(?:${TYPES.join('|')}): .*[가-힣]`);
/** GitHub adds ` (#12)` to the title of a squash commit. */
const TITLE = new RegExp(`${SUBJECT.source}.* \\([A-Z][A-Z0-9]*-\\d+\\)(?: \\(#\\d+\\))?$`);
const AI_LINE = /co-authored-by:|generated (?:with|by)\b|\u{1f916}/iu;
/** The second address is the committer of commits made on the GitHub website. */
const NOREPLY = /^(?:[^@\s]+@users\.noreply\.github\.com|noreply@github\.com)$/;
/** Opens or closes a code block, as in lib/loop.mjs. */
const FENCE = /^[ \t]*((?:(?:[*+-]|\d+[.)])[ \t]+)*)(`{3,}|~{3,})([^`]*)$/;
const PLAIN_STYLE = /(?<!니)다(?:[.!?](?=[\s)*_"']|$)|$)/;

const hits = (names, text) => names.filter((name) => GUARDS[name].test(text));

/** Lines of the body outside code blocks, as [line number, text]. */
function proseLines(lines) {
  const prose = [];
  let open = null;
  lines.forEach((line, index) => {
    const [, bullet, fence, info] = FENCE.exec(line) ?? [];
    if (!open && fence) open = fence;
    else if (open && fence?.startsWith(open) && !bullet && !info.trim()) open = null;
    else if (!open) prose.push([index + 1, line]);
  });
  return prose;
}

/**
 * `commits`: { sha, subject, message, emails, added } with the lines that one commit adds. `added`: the lines of the final diff.
 * Returns { code, where, message } for each problem. A guard or an address is only named, never quoted: this output ends up in comments.
 */
export function checkPr({ title, body, draft = false, commits = [], added = [] }) {
  const problems = [];
  const report = (code, where, message) => problems.push({ code, where, message });
  const checkText = (where, text) => {
    for (const name of hits(TEXT_GUARDS, text)) report('public_guard', where, `${name} must not become public`);
    if (BANNED_PUNCT.test(text)) report('banned_punct', where, 'em dash or middle dot: use a comma, slash, colon, parentheses or a new sentence');
    if (AI_LINE.test(text)) report('ai_line', where, 'no AI trailer, line or badge');
  };

  if (!TITLE.test(title)) report('title', 'title', `expected "<type>: <한국어 설명> (KEY-1)", type one of ${TYPES.join(', ')}`);
  if (draft) report('draft', 'pr', 'open it ready, not as a draft');
  checkText('title', title);

  const lines = body.replaceAll('\r', '').trimEnd().split('\n');
  if (lines.length > MAX_LINES) report('body_length', 'body', `${lines.length} lines, at most ${MAX_LINES}`);
  lines.forEach((line, index) => checkText(`body:${index + 1}`, line));

  const headings = [];
  for (const [number, line] of proseLines(lines)) {
    const heading = /^ {0,3}##\s+(.+?)\s*$/.exec(line);
    if (heading) headings.push(HEADINGS.indexOf(heading[1]));
    const sentence = line.replace(/`[^`]*`/g, 'x').replace(/[\s)*_"']+$/, '');
    if (!/^\s*[>|]/.test(line) && PLAIN_STYLE.test(sentence)) report('plain_style', `body:${number}`, '존댓말로 씁니다: `~합니다`, `~했습니다`');
  }
  if (!headings.length || headings.some((place, index) => place <= (headings[index - 1] ?? -1))) {
    report('headings', 'body', `only these "##" headings, in this order: ${HEADINGS.join(', ')}`);
  }

  // A pushed commit stays public even when a later one removes the line, so the guards look at every commit.
  // Punctuation can still be corrected, so only the final diff counts.
  for (const { sha, subject, message, emails, added: own = [] } of commits) {
    const where = sha.slice(0, 7);
    if (!SUBJECT.test(subject)) report('commit_subject', where, `expected "<type>: <한국어 설명>", type one of ${TYPES.join(', ')}`);
    if (!emails.every((email) => NOREPLY.test(email))) report('commit_email', where, 'the author or committer address is not a GitHub noreply address');
    checkText(where, message);
    for (const { file, line, text } of own) {
      const names = hits(THIRD_PARTY.test(file) ? THIRD_PARTY_GUARDS : LINE_GUARDS, text);
      for (const name of names) report('public_guard', `${where}:${file}:${line}`, `${name} must not become public`);
    }
  }
  for (const { file, line, text } of added) {
    if (!THIRD_PARTY.test(file) && BANNED_PUNCT.test(text)) report('banned_punct', `${file}:${line}`, 'em dash or middle dot in an added line');
  }
  return problems;
}

/** Added lines of a `git diff-tree -p -U0` patch as { file, line, text }. */
export function addedLines(patch) {
  const added = [];
  let file = null;
  let line = 0;
  // Rows left in this hunk. Counting them keeps an added line such as `++ b/x`, which looks like a header, apart from a header.
  let plus = 0;
  let minus = 0;
  for (const row of patch.split('\n')) {
    if (plus + minus > 0) {
      if (row.startsWith('+')) {
        added.push({ file, line, text: row.slice(1) });
        line += 1;
        plus -= 1;
      } else if (row.startsWith('-')) minus -= 1;
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk) [minus, line, plus] = [Number(hunk[1] ?? 1), Number(hunk[2]), Number(hunk[3] ?? 1)];
    // git ends the header with a tab when the name contains a space.
    else if (row.startsWith('+++ ')) file = row.slice('+++ '.length).replace(/^b\//, '').replace(/\t$/, '');
  }
  return added;
}
