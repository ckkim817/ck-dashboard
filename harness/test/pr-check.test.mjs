import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { HEADINGS, MAX_LINES, TYPES, addedLines, checkPr } from '../lib/pr-check.mjs';

// Joined or escaped, so that this file passes the rules it tests.
const EM_DASH = '\u2014';
const MIDDLE_DOT = '\u00b7';
const HOME = `/Users${'/'}someone/notes`;
const EMAIL = ['someone', 'corp.example.net'].join('@');
const TOKEN = `gh${'p_'}${'a1'.repeat(12)}`;
const NOREPLY = ['1+dev', 'users.noreply.github.com'].join('@');
const GITHUB = ['noreply', 'github.com'].join('@');
const RUNTIME_ID = `task${'_'}0123456789ab`;
const UUID = ['00000000', '0000', '4000', '8000', '000000000900'].join('-');

const WORKER_RULES = readFileSync(path.join(import.meta.dirname, '..', 'skills', 'worker-rules', 'SKILL.md'), 'utf8');
const SAMPLE_TITLE = /such as `([^`]+)`/.exec(WORKER_RULES)[1];

const commit = (extra = {}) => ({
  sha: 'abcdef1'.padEnd(40, '0'), subject: 'feat: 로그인 추가', message: 'feat: 로그인 추가\n\n본문입니다.\n', emails: [NOREPLY, NOREPLY], added: [], ...extra,
});
const BODY = '## 배경\n\n로그인이 없습니다.\n\n## 변경 사항\n\n- 로그인 화면을 추가했습니다.\n\n## 검증\n\n- `node --test`가 통과합니다.\n';
const pr = (extra = {}) => ({ title: SAMPLE_TITLE, body: BODY, draft: false, commits: [commit()], added: [], ...extra });
const withLine = (line) => ({ body: `${BODY}\n${line}\n` });
const withMessage = (line) => ({ commits: [commit({ message: `feat: 로그인 추가\n\n${line}\n` })] });
const withRow = (text, file = 'src/a.mjs') => ({ commits: [commit({ added: [{ file, line: 7, text }] })] });
const withFinalRow = (text, file = 'src/a.mjs') => ({ added: [{ file, line: 7, text }] });
const longBody = (count) => ({ body: `## 배경\n${'- 줄\n'.repeat(count - 1)}` });

/** name, what differs from a PR without problems, the codes it gets */
const TABLE = [
  ['nothing', {}, []],
  ['the title of a squash commit', { title: `${SAMPLE_TITLE} (#12)` }, []],
  ['a list that ends in nouns', withLine('- 새 화면\n- 테스트 3개 추가'), []],
  ['plain style in a code block', withLine('```text\n값을 바꾼다.\n```'), []],
  ['plain style in inline code', withLine('- 문구 `값을 바꾼다.`는 그대로입니다.'), []],
  ['plain style in a quote', withLine('> 값을 바꾼다.'), []],
  ['plain style in a table', withLine('| 전 | 값을 바꾼다 |'), []],
  ['exactly 40 lines', longBody(40), []],
  ['blank lines at the end', { body: `${longBody(40).body}\n \n\n` }, []],
  ['a commit made on the GitHub website', { commits: [commit({ emails: [NOREPLY, GITHUB] })] }, []],
  ['windows line ends', { body: BODY.replaceAll('\n', '\r\n') }, []],

  ['no issue key', { title: 'feat: 로그인 추가' }, ['title']],
  ['another type', { title: SAMPLE_TITLE.replace('feat', 'perf') }, ['title']],
  ['no Korean in the title', { title: 'feat: add login (DEMO-2)' }, ['title']],
  ['a draft', { draft: true }, ['draft']],
  ['41 lines', longBody(41), ['body_length']],
  ['headings in another order', { body: '## 변경 사항\n\n- 추가\n\n## 배경\n\n- 없음\n' }, ['headings']],
  ['a heading twice', { body: '## 배경\n\n- 하나\n\n## 배경\n\n- 둘\n' }, ['headings']],
  ['another heading', withLine('## 리뷰 포인트'), ['headings']],
  ['no heading', { body: '로그인을 추가했습니다.\n' }, ['headings']],
  ['an empty body', { body: '' }, ['headings']],
  ['a heading only in a code block', { body: '```md\n## 배경\n```\n' }, ['headings']],
  ['plain style', withLine('값을 바꾼다.'), ['plain_style']],
  ['plain style at the end of a line', withLine('- **값을 바꾼다**'), ['plain_style']],
  ['plain style in the middle of a line', withLine('값을 바꾼다. 그다음 저장합니다.'), ['plain_style']],
  ['plain style after a block with a fence inside', withLine('````md\n```\n````\n값을 바꾼다.'), ['plain_style']],
  ['plain style after a block that a list item opens', withLine('- ```sh\n  a\n  ```\n\n값을 바꾼다.'), ['plain_style']],
  ['plain style in a block that a list item opens', withLine('- ```text\n  값을 바꾼다.\n  ```'), []],
  ['an em dash in the body', withLine(`전 ${EM_DASH} 후`), ['banned_punct']],
  ['a middle dot in the body', withLine(`전${MIDDLE_DOT}후`), ['banned_punct']],
  ['an em dash in the title', { title: SAMPLE_TITLE.replace(' 추가', ` ${EM_DASH} 추가`) }, ['banned_punct']],
  ['an em dash in a commit message', withMessage(`전 ${EM_DASH} 후`), ['banned_punct']],
  ['a middle dot in a commit message', withMessage(`전${MIDDLE_DOT}후`), ['banned_punct']],
  ['an em dash in a line of the final diff', withFinalRow(`// 전 ${EM_DASH} 후`), ['banned_punct']],
  ['a middle dot in a line of the final diff', withFinalRow(`// 전${MIDDLE_DOT}후`), ['banned_punct']],
  ['an em dash that a later commit removed', withRow(`// 전 ${EM_DASH} 후`), []],
  ['a generated line', withLine('Generated with X'), ['ai_line']],
  ['a robot', withLine('\u{1f916}'), ['ai_line']],
  ['a trailer without an address', withMessage('Co-Authored-By: X'), ['ai_line']],
  ...Object.entries({ 'a home path': HOME, 'an address': EMAIL, 'a token': TOKEN, 'an Orca id': RUNTIME_ID }).flatMap(([name, value]) => [
    [`${name} in the body`, withLine(`- 값: ${value}`), ['public_guard']],
    [`${name} in a commit message`, withMessage(`값: ${value}`), ['public_guard']],
    [`${name} in a line of a commit`, withRow(`const x = '${value}';`), ['public_guard']],
  ]),
  ['a home path in the title', { title: SAMPLE_TITLE.replace(' 추가', ` ${HOME} 추가`) }, ['public_guard']],
  ['a UUID in the body', withLine(`- ${UUID}`), ['public_guard']],
  ['a UUID in a line of a commit, as in fixtures', withRow(UUID), []],
  ['an English commit subject', { commits: [commit({ subject: 'feat: add login' })] }, ['commit_subject']],
  ['a commit subject without a type', { commits: [commit({ subject: '로그인 추가' })] }, ['commit_subject']],
  ['a private author', { commits: [commit({ emails: [EMAIL, NOREPLY] })] }, ['commit_email']],
  ['a private committer', { commits: [commit({ emails: [NOREPLY, EMAIL] })] }, ['commit_email']],
  ['an address that only looks like noreply', { commits: [commit({ emails: [NOREPLY, `${NOREPLY}.example.net`] })] }, ['commit_email']],
  ['an address in a lockfile', withRow(EMAIL, 'web/bun.lock'), []],
  ['an em dash in a license', withFinalRow(`A ${EM_DASH} B`, 'web/licenses/x.txt'), []],
  ['a token in a lockfile', withRow(TOKEN, 'web/bun.lock'), ['public_guard']],
  ['a home path in a license', withRow(HOME, 'licenses/x.txt'), ['public_guard']],
  ['an address in a file that is only named like a lockfile', withRow(EMAIL, 'docs/not-bun.lock.md'), ['public_guard']],
];

test('each broken rule gives its own code and nothing else', () => {
  for (const [name, change, codes] of TABLE) {
    assert.deepEqual(checkPr(pr(change)).map(({ code }) => code), codes, name);
  }
});

test('a PR in the words of the worker-rules skill has no problem', () => {
  for (const type of TYPES) {
    const subject = `${type}: 로그인 추가`;
    assert.deepEqual(checkPr(pr({ title: `${subject} (DEMO-2)`, commits: [commit({ subject })] })), [], type);
  }
  const headings = [.../these `##` headings in order[^:]*: ([^.]*)\./.exec(WORKER_RULES)[1].matchAll(/`([^`]+)`/g)].map(([, heading]) => heading);
  assert.deepEqual(headings, HEADINGS);
  assert.deepEqual(checkPr(pr({ body: headings.map((heading) => `## ${heading}\n\n- 내용\n`).join('\n') })), []);
  assert.equal(MAX_LINES, 40);
});

test('a problem names the place and the rule, never the value', () => {
  const problems = checkPr(pr({
    title: `feat: ${HOME} 추가 (DEMO-2)`,
    body: `${BODY}\n${TOKEN}\n${EMAIL}\n`,
    commits: [commit({ message: `feat: 로그인\n\n${TOKEN}`, emails: [EMAIL, NOREPLY], added: [{ file: 'src/a.mjs', line: 7, text: EMAIL }] })],
    added: [{ file: 'src/b.mjs', line: 9, text: EM_DASH }],
  }));
  assert.deepEqual(problems.map(({ code, where }) => [code, where]), [
    ['public_guard', 'title'], ['public_guard', 'body:13'], ['public_guard', 'body:14'], ['commit_email', 'abcdef1'], ['public_guard', 'abcdef1'],
    ['public_guard', 'abcdef1:src/a.mjs:7'], ['banned_punct', 'src/b.mjs:9'],
  ]);
  const output = JSON.stringify(problems);
  for (const value of [HOME, TOKEN, EMAIL]) assert.equal(output.includes(value), false);
  assert.match(output, /secret must not become public/);
});

test('addedLines counts the lines of a hunk, so that content never passes for a header', () => {
  const patch = [
    'diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -0,0 +1,2 @@', '+++ b/fake', '+second',
    'diff --git a/한글 파일.txt b/한글 파일.txt', '--- a/한글 파일.txt\t', '+++ b/한글 파일.txt\t', '@@ -3 +3 @@ 머리글', '--- a/fake', '\\ No newline at end of file', '+새 줄',
    '@@ -9,2 +8,0 @@', '-one', '-two', '@@ -20,0 +19 @@', '+@@ -1 +1 @@',
    'diff --git a/gone.txt b/gone.txt', 'deleted file mode 100644', '--- a/gone.txt', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone',
    'diff --git a/x.bin b/x.bin', 'Binary files a/x.bin and b/x.bin differ', '',
  ].join('\n');
  assert.deepEqual(addedLines(patch), [
    { file: 'a.txt', line: 1, text: '++ b/fake' }, { file: 'a.txt', line: 2, text: 'second' },
    { file: '한글 파일.txt', line: 3, text: '새 줄' }, { file: '한글 파일.txt', line: 19, text: '@@ -1 +1 @@' },
  ]);
  assert.deepEqual(addedLines(''), []);
});
