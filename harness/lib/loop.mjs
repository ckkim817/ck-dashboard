// Review comments of one issue -> what the orchestrator does next.
// Pure module: comments are untrusted data, and the answer is only a recommendation.

export const ACTIONS = ['none', 'fix', 'relay', 'upgrade', 'ask-owner', 'unreadable'];
export const MAX_FAILS = 3;

const UPGRADED = /^[\s*_#]*\[medium 승격\]/;
/** Opens or closes a code block. A list item can open one on its first line. The info string has no backtick, else the line is inline code. */
const FENCE = /^[ \t]*((?:(?:[*+-]|\d+[.)])[ \t]+)*)(`{3,}|~{3,})([^`]*)$/;
/** Reports from before the format was fixed, such as `VERDICT: APPROVE`. Prose about a verdict goes on after the word and does not count. */
const OLD_FORMAT = /^[ \t*_`#-]*verdict[ \t*_`:]+(?:approve|request_changes|revise|pass|fail)[ \t*_`.]*(?:$|\()/im;
const NOTE = String.raw`(?: *\((?:[^()]|\([^()]*\))*\))?`;
const NUMBER = String.raw`#?[1-9]\d*번?${NOTE}`;
const REPEATED = new RegExp(`^${NUMBER}(?: *, *${NUMBER})*\\.?$`);
const NOT_REPEATED = /^(?:$|(?:none|0[건개]?|(?:해당 )?없음)(?![\p{L}\p{N}]))/iu;

/** The part of a comment that can be a report. A code block counts only as a `text` block right below the title. */
function reportText(body) {
  const kept = [];
  let block = null;
  let above = 0;
  for (const line of body.replaceAll('\r', '').split('\n')) {
    const [, bullet, fence, info] = FENCE.exec(line) ?? [];
    if (!block && fence) block = { fence, isReport: above <= 1 && !bullet && info.trim() === 'text' };
    else if (block && fence?.startsWith(block.fence) && !bullet && !info.trim()) block = null;
    else if (!block || block.isReport) kept.push(line);
    if (line.trim()) above += 1;
  }
  return kept.join('\n');
}

/** Values of the lines `Name: value`. `pass | fail` is the template, not a value. */
const valuesOf = (text, name) => [...text.matchAll(new RegExp(`^(?:[*-] )?${name}:(.*)$`, 'gm'))]
  .map(([, value]) => value.replace(/[`*]/g, '').trim()).filter((value) => !value.includes('|'));

/** What `read` makes of every value, or null when there is none, one is unclear, or they differ. */
function agreed(values, read) {
  const found = new Set(values.map(read));
  return found.size === 1 ? [...found][0] : null;
}
const oneOf = (...words) => (value) => new RegExp(`^(${words.join('|')})(?: *\\(.*)?$`).exec(value)?.[1] ?? null;
const shaIn = (value) => agreed(value.match(/\b[0-9a-f]{40}\b/g) ?? [], (sha) => sha);

function readRepeated(value) {
  if (value === null) return null;
  if (NOT_REPEATED.test(value)) return false;
  return REPEATED.test(value) || null;
}

/** `null`: not a review. `{ readable: false }`: meant as one, but a line it needs is missing or unclear. */
export function readVerdict(body) {
  const text = reportText(body);
  const verdicts = valuesOf(text, 'Verdict');
  if (!verdicts.length) return OLD_FORMAT.test(text) ? { readable: false } : null;
  const verdict = agreed(verdicts, oneOf('pass', 'fail'));
  const mode = agreed(valuesOf(text, 'Mode'), oneOf('spec', 'change'));
  const of = mode === 'change' ? agreed(valuesOf(text, 'Head'), shaIn) : agreed(valuesOf(text, 'Reviewed'), (value) => value || null);
  if (!verdict || !mode || !of) return { readable: false };
  return { readable: true, verdict, mode, of, repeated: readRepeated(agreed(valuesOf(text, 'Repeated'), (value) => value)) };
}

function nextAction(reviews, complexity) {
  const last = reviews.at(-1);
  const fails = reviews.length - 1 - reviews.findLastIndex(({ verdict }) => verdict === 'pass');
  if (!fails) return { fails, action: 'none' };
  if (complexity === 'low' && fails >= 2) return { fails, action: 'upgrade' };
  if (fails >= MAX_FAILS) return { fails, action: 'ask-owner' };
  return { fails, action: fails === MAX_FAILS - 1 && last.repeated ? 'relay' : 'fix' };
}

const byTime = (a, b) => (a.createdAt < b.createdAt ? -1 : Number(a.createdAt > b.createdAt));

/** `comments` as Orca returns them, in any order. Spec and code are separate loops; the one of the newest review counts. */
export function readLoop(comments, { complexity } = {}) {
  let loops = { spec: [], change: [] };
  let last = null;
  for (const { id, createdAt, body } of [...comments].sort(byTime)) {
    if (UPGRADED.test(body)) {
      loops = { spec: [], change: [] };
      last = null;
      continue;
    }
    const review = readVerdict(body);
    if (!review) continue;
    last = { id, createdAt, ...review };
    if (!review.readable) continue;
    const loop = loops[review.mode];
    // Two reviews of the same head or the same spec text are one attempt, and the later one counts.
    if (loop.at(-1)?.of === review.of) loop.pop();
    loop.push(last);
  }
  const mode = last?.mode ?? null;
  const next = last && !last.readable ? { fails: null, action: 'unreadable' } : nextAction(loops[mode] ?? [], complexity);
  return { mode, ...next, last, reviews: { spec: loops.spec.length, change: loops.change.length } };
}

// ---------------------------------------------------------------------------------------------
// What to do. The procedures are here and not in a skill, so they are read only when they are needed.
// ---------------------------------------------------------------------------------------------

const NO_LEFTOVERS = 'No notes, summary or temp files of the old session.';
const RELAY = {
  change: ({ of }) => [
    `Run \`gh pr view <n> --json headRefName,headRefOid\`. If headRefOid is not ${of}, there is a push nobody reviewed: ask the old worker and do not relay.`,
    'Send the old worker nothing more, and leave its worktree as it is until the PR is merged.',
    'Run `git fetch origin <headRefName>`. Then start one new worker with --worktree new-child --base-branch origin/<headRefName> and startFlags.impl. Do not use --retry-of: it takes the old worktree again.',
    `Its task names only the issue, the PR URL, that head and the links of the fail comments. ${NO_LEFTOVERS}`,
    'The new worker first checks that its HEAD is that head. Then it writes down the cause of the repeated findings itself, before it reads the fix comments of the old one.',
    'It pushes to the same PR, always by HEAD: the old worktree still owns the local branch, so a push by name would publish the old commits. `git push origin HEAD:refs/heads/<headRefName>`',
    'Only after a rebase, with the reviewed head as <last pushed SHA> until its own first push: `git push --force-with-lease=refs/heads/<headRefName>:<last pushed SHA> origin HEAD:refs/heads/<headRefName>`',
    'Stacked PR: the old parent head for rules 3 and 4 of the stacked-pr skill is the `Base:` of the newest fail comment. Use it only if `git merge-base --is-ancestor <Base> HEAD` succeeds, else ask. The new branch has no PR of its own, so name the number: `gh pr edit <n> --base main`.',
    'Post `[Relay] change, <Head>, <numbers of the repeated findings>` on the issue. The same reviewer reviews again.',
  ],
  spec: () => [
    'Send the old author nothing more. The issue body is the handover.',
    'Start one new author with --worktree new-child from the default base and startFlags.brainstorm.',
    `Its task names only the issue and the links of the fail comments. ${NO_LEFTOVERS}`,
    'The new author checks the disputed facts itself, before it reads the fix comments, and changes only the sections the findings name.',
    'Post `[Relay] spec, <Reviewed>, <numbers of the repeated findings>` on the issue. The same reviewer reviews again.',
  ],
};
const ASK_REPEATED = 'This is the second fail in a row, but its `Repeated:` line is missing or unclear. First ask the reviewer to put `none` or only finding numbers such as `1, 3` there, then run this again.';

/** The steps for people and agents. Takes what readLoop returns. */
export function stepsFor({ action, mode, fails, last }) {
  switch (action) {
    case 'fix': return [
      ...(fails === MAX_FAILS - 1 && last.repeated === null ? [ASK_REPEATED] : []),
      'Send the findings to the worker who did the work.',
      `Only if that session was compacted several times: send it nothing more and start a new worker in the same worktree with --worktree path:<that worktree>. Its task names only the issue, the PR and the links of the fail comments. ${NO_LEFTOVERS}`,
    ];
    case 'relay': return RELAY[mode](last);
    case 'upgrade': return [`${fails} fails in a row on a low issue: upgrade it as rule 10 of the low-triage skill says.`];
    case 'ask-owner': return [`${fails} fails in a row: ask the owner, with the open findings and the option you recommend.`];
    case 'unreadable': return [
      `Comment ${last.id} is meant as a review, but it needs exactly one clear value for each of these lines: \`Verdict:\` (pass or fail), \`Mode:\` (spec or change), and \`Head:\` with the full SHA (change) or \`Reviewed:\` (spec). Ask its author to correct it.`,
      'Then run this again.',
    ];
    default: return ['No fail is open. There is nothing to do.'];
  }
}
