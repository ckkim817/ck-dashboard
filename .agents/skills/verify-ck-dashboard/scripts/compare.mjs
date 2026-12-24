// Tells whether the API, the command line and the page show the same roadmap.
//   node compare.mjs <api.json> <cli.json> [<page.json>]
// api.json is the answer of /api/snapshot, cli.json the output of `status --json`, and page.json the
// output of `orca eval --json` for the expression in features/live-roadmap.md.
// Exit code: 0 they match, 1 they differ, 2 wrong arguments or files.

import { readFileSync } from 'node:fs';

const ISSUE_FIELDS = ['title', 'status', 'phase', 'badge', 'lane', 'col', 'row'];
const PAGE_KPIS = ['progress', 'done', 'active', 'ready', 'tentative', 'ac'];

const sorted = (values) => [...values].sort();

/**
 * Everything that two reads of the same roadmap share, by name. `generatedAt`, `orca`, `orcaSession` and
 * both `inFlight` are left out, because they change on their own while workers run.
 */
function factsOf({ roadmap, lanes, issues, edges, dag, stats, warnings }) {
  const { inFlight, ...steady } = stats;
  return {
    roadmap: roadmap?.identifier ?? null,
    lanes: lanes.map(({ name }) => name),
    edges: sorted(edges.map(({ id }) => id)),
    order: dag.order,
    warnings: sorted(warnings.map(({ code }) => code)),
    ...Object.fromEntries(Object.entries(steady).map(([name, value]) => [`stats.${name}`, value])),
    ...Object.fromEntries(issues.flatMap(({ identifier, ac, ...issue }) => [
      ...ISSUE_FIELDS.map((field) => [`${identifier} ${field}`, issue[field]]),
      [`${identifier} ac`, [ac.checked, ac.total]],
    ])),
  };
}

/** What the page has to show for a snapshot. */
function expectedPage({ lanes, issues, edges, dag, stats }) {
  const onBoard = new Set(issues.map(({ identifier }) => identifier));
  // The rule of planRoutes in the dashboard: a hard prerequisite outside the board still gets a short line.
  const isDrawn = ({ from, to, kind }) => onBoard.has(to) && (onBoard.has(from) || kind === 'hard');
  const { progress, ac, ...counts } = stats;
  const kpis = { ...counts, progress: `${progress.percent}%`, ac: `${ac.checked}/${ac.total}` };
  return {
    'page cards': dag.order,
    'page edges': sorted(edges.filter(isDrawn).map(({ id }) => id)),
    'page lanes': lanes.map(({ name }) => name),
    ...Object.fromEntries(issues.map(({ identifier, badge }) => [`page badge ${identifier}`, badge])),
    ...Object.fromEntries(PAGE_KPIS.map((id) => [`page kpi ${id}`, String(kpis[id])])),
  };
}

const shownPage = ({ cards, edges, lanes, badges, kpis }) => ({
  'page cards': cards,
  'page edges': sorted(edges),
  'page lanes': lanes,
  ...Object.fromEntries(Object.entries(badges).map(([key, badge]) => [`page badge ${key}`, badge])),
  ...Object.fromEntries(PAGE_KPIS.map((id) => [`page kpi ${id}`, kpis[id]])),
});

/** One line per name whose values differ, also when only one side has it. */
function differences(expected, actual) {
  return [...new Set([...Object.keys(expected), ...Object.keys(actual)])].flatMap((name) => {
    const [a, b] = [expected, actual].map((side) => JSON.stringify(side[name]) ?? 'missing');
    return a === b ? [] : [`${name}: ${a} != ${b}`];
  });
}

function readResult(file) {
  const { ok, result } = JSON.parse(readFileSync(file, 'utf8'));
  if (ok !== true) throw new Error(`${file} does not hold a successful answer`);
  return result;
}

function main(files) {
  if (files.length < 2 || files.length > 3) {
    console.error('Usage: node compare.mjs <api.json> <cli.json> [<page.json>]');
    return 2;
  }
  let api;
  let problems;
  try {
    let cli;
    [api, cli] = files.slice(0, 2).map(readResult);
    problems = differences(factsOf(api), factsOf(cli));
    if (files[2]) problems.push(...differences(expectedPage(api), shownPage(JSON.parse(readResult(files[2]).result))));
  } catch (error) {
    console.error(`cannot compare: ${error.message}`);
    return 2;
  }
  console.log(problems.length ? problems.join('\n') : `match: ${api.issues.length} cards, ${api.edges.length} edges`);
  return problems.length ? 1 : 0;
}

process.exitCode = main(process.argv.slice(2));
