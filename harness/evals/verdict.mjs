// What the answers of a paired eval show. Pure: the runner, the check of the records and the simulation in the tests
// call the same functions. A row is one case: { id, guard, old: [true, false, ...], new: [...] }, one entry per answer.
//
// Both texts are always treated alike. Every case is asked once with each text. A pair that differs is asked twice more
// with BOTH texts, and three answers decide by majority. So when the texts are equally good, "better" and "worse" are
// equally likely for each case, whatever its difficulty, and the sign test below is exact. If the new text is worse on a
// case, "worse" is the more likely one (proof: with a and b the chance of a right answer with the old and new text and
// d = a - b >= 0, P(worse) - P(better) = d * (4(1-a)b + d(2-d)) >= 0).

/** Chance of a wrong `better` and of a wrong `fixed` when the new text is no better on any case. Together at most 0.05. */
export const ALPHA = { better: 0.032, fixed: 0.018 };

/** P(at least `better` heads in `better + worse` fair flips): the exact one-sided McNemar test on the pairs that differ. */
export function signTest(better, worse) {
  if (![better, worse].every((count) => Number.isInteger(count) && count >= 0)) throw new RangeError('both counts must be whole numbers from 0');
  const n = better + worse;
  let ways = 0n;
  let choose = 1n; // C(n, k), from k = n down
  for (let k = n; k >= better; k -= 1) {
    ways += choose;
    choose = (choose * BigInt(k)) / BigInt(n - k + 1);
  }
  const cut = Math.max(0, ways.toString(2).length - 64); // 64 bits are more than a double holds
  return Math.max(Number.MIN_VALUE, Number(ways >> BigInt(cut)) * 2 ** (cut - n));
}

/**
 * Answers per text that prove one repaired case: old wrong and new right every time. If the new text is no better there,
 * that happens with at most 1/4 per run, so with n cases by luck at most n / 4^runs, however the case was picked.
 */
export const runsForFixed = (n) => Math.max(3, Math.ceil(Math.log(n / ALPHA.fixed) / Math.log(4) - 1e-9));

const right = (answers) => (answers.length < 3 ? answers[0] : answers.slice(0, 3).filter(Boolean).length >= 2);
const repaired = (row, runs) => row.old.length >= runs && !row.old.some(Boolean) && row.new.every(Boolean);

/** Ids that the new text gets right and the old one does not, the other way round, and the test on both counts. */
export function compare(rows) {
  const better = rows.filter((row) => right(row.new) && !right(row.old)).map(({ id }) => id);
  const worse = rows.filter((row) => right(row.old) && !right(row.new)).map(({ id }) => id);
  return { better, worse, p: signTest(better.length, worse.length) };
}

/** The questions still to ask as { id, arm, run }. Empty when the answers settle the result. */
export function nextRuns(rows) {
  const upTo = (count) => (row) => ['old', 'new'].flatMap((arm) => (
    Array.from({ length: Math.max(0, count - row[arm].length) }, (_, i) => ({ id: row.id, arm, run: row[arm].length + i }))));
  const first = rows.flatMap(upTo(1));
  if (first.length > 0) return first;
  const again = rows.filter((row) => row.old[0] !== row.new[0]).flatMap(upTo(3));
  if (again.length > 0) return again;
  const { worse, p } = compare(rows);
  if (p <= ALPHA.better || worse.length > 0) return [];
  return rows.filter((row) => repaired(row, 3)).flatMap(upTo(runsForFixed(rows.length)));
}

/**
 * `shorter`: the text got shorter, see isShorter in cases.mjs. `owner`: the owner asked for every added sentence. Both only need
 * that nothing got worse. A case that the new text always gets wrong is always found, one that it gets wrong half of the
 * time in 37 of 100 runs. So a rule that must not go needs several guards or a place in PROTECTED (lib/agent-text.mjs).
 */
export function verdictOf(rows, { shorter = false, owner = false } = {}) {
  const { better, worse, p } = compare(rows);
  const fixed = rows.filter((row) => repaired(row, runsForFixed(rows.length))).map(({ id }) => id);
  const guardLost = rows.some((row) => row.guard && worse.includes(row.id));
  let result = 'no effect';
  if (rows.length === 0 || nextRuns(rows).length > 0) result = 'stopped';
  else if (guardLost) result = 'worse';
  else if (p <= ALPHA.better) result = 'better';
  else if (worse.length > 0) result = 'worse';
  else if (fixed.length > 0) result = 'fixed';
  else if (shorter) result = 'shorter';
  else if (owner) result = 'owner';
  return { result, p, better, worse, fixed };
}

export const ACCEPTED = ['better', 'fixed', 'shorter', 'owner'];
