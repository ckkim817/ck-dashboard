// Keeps the project skill verify-ck-dashboard valid: its structure, its link for other agents, and the
// script that compares the API, the command line and the page.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { routeEdges } from '../dashboard/public/js/core/edges.mjs';
import { layoutBoard } from '../dashboard/public/js/core/layout.mjs';
import { kpisOf } from '../dashboard/public/js/core/model.mjs';
import { checkSkills } from '../lib/skills.mjs';
import { richDemo, snapshotOf } from '../test-support/ui-fixtures.mjs';

const REPO = path.join(import.meta.dirname, '..', '..');
const NAME = 'verify-ck-dashboard';
const SKILLS = path.join(REPO, '.agents', 'skills');
const COMPARE = path.join(SKILLS, NAME, 'scripts', 'compare.mjs');

function tempDir(t) {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'verify-skill-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

// ---------------------------------------------------------------------------------------------
// The skill
// ---------------------------------------------------------------------------------------------

test('the project skill passes the check', () => {
  const { skills, problems } = checkSkills({ dir: SKILLS });
  assert.deepEqual(problems, []);
  assert.ok(skills.some(({ name }) => name === NAME));
});

test('the check notices a missing heading and a real issue key', (t) => {
  const dir = tempDir(t);
  cpSync(SKILLS, dir, { recursive: true });
  const file = path.join(dir, NAME, 'SKILL.md');
  const text = readFileSync(file, 'utf8');
  const codesOf = (changed) => {
    assert.notEqual(changed, text, 'the change must hit something');
    writeFileSync(file, changed);
    return checkSkills({ dir }).problems.map(({ code }) => code);
  };
  assert.deepEqual(codesOf(text.replace(/^## Doctor$/m, '')), ['verify_contract']);
  assert.deepEqual(codesOf(text.replace('<ROADMAP_KEY>', `AB${'-'}12`)), ['public_guard']);
});

test('agents that read only .claude/skills find the skill through a relative link', () => {
  const link = path.join(REPO, '.claude', 'skills', NAME);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(readlinkSync(link), `../../.agents/skills/${NAME}`);
  assert.equal(realpathSync(path.join(link, 'SKILL.md')), realpathSync(path.join(SKILLS, NAME, 'SKILL.md')));
});

// ---------------------------------------------------------------------------------------------
// compare.mjs
// ---------------------------------------------------------------------------------------------

/** What the page shows for a snapshot, taken from the code that draws it. */
function pageOf(snapshot) {
  const layout = layoutBoard(snapshot, { viewportWidth: 1600 });
  return {
    cards: snapshot.dag.order,
    edges: routeEdges(layout, snapshot.edges).map(({ id }) => id),
    lanes: snapshot.lanes.map(({ name }) => name),
    badges: Object.fromEntries(snapshot.issues.map(({ identifier, badge }) => [identifier, badge])),
    kpis: Object.fromEntries(kpisOf(snapshot).map(({ id, value }) => [id, String(value)])),
  };
}

/** Runs compare.mjs on two snapshots and, unless it is undefined, on a page in the shape of `orca eval --json`. */
function compare(t, api, cli, page) {
  const dir = tempDir(t);
  const results = { api, cli, ...(page && { page: { result: JSON.stringify(page), origin: 'http://127.0.0.1/' } }) };
  const files = Object.entries(results).map(([name, result]) => {
    const file = path.join(dir, `${name}.json`);
    writeFileSync(file, JSON.stringify({ ok: true, result }));
    return file;
  });
  return runCompare(files);
}

function runCompare(args) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [COMPARE, ...args], { encoding: 'utf8' });
  return { status, lines: stdout.trimEnd().split('\n'), stderr };
}

/** A copy of `value` after `change`. */
function changed(value, change) {
  const copy = structuredClone(value);
  change(copy);
  return copy;
}

test('compare.mjs accepts the same roadmap, with the line of a prerequisite outside the board', async (t) => {
  const snapshot = await snapshotOf(richDemo());
  const page = pageOf(snapshot);
  assert.equal(page.edges.length, 21);
  assert.ok(page.edges.includes('DEMO-90->DEMO-9:hard'));
  assert.deepEqual(compare(t, snapshot, snapshot, page), { status: 0, lines: ['match: 15 cards, 21 edges'], stderr: '' });
  assert.equal(compare(t, snapshot, snapshot).status, 0, 'the page is optional');
});

test('compare.mjs leaves out what changes on its own while workers run', async (t) => {
  const snapshot = await snapshotOf(richDemo());
  const later = changed(snapshot, (copy) => {
    copy.stats.inFlight += 1;
    copy.generatedAt = '2030-01-01T00:00:00.000Z';
    copy.orca.available = false;
    Object.assign(copy.issues[0], { inFlight: !copy.issues[0].inFlight, orcaSession: null });
  });
  assert.equal(compare(t, snapshot, later, pageOf(later)).status, 0);
});

test('compare.mjs names what differs', async (t) => {
  const snapshot = await snapshotOf(richDemo());
  const page = pageOf(snapshot);
  const [first] = snapshot.dag.order;
  const other = (copy) => { copy.issues.find(({ identifier }) => identifier === first).badge = 'other'; };

  const cli = compare(t, snapshot, changed(snapshot, other), page);
  assert.deepEqual([cli.status, cli.lines.length], [1, 1]);
  assert.match(cli.lines[0], new RegExp(`^${first} badge: `));

  const badge = compare(t, snapshot, snapshot, changed(page, (copy) => { copy.badges[first] = 'other'; }));
  assert.deepEqual([badge.status, badge.lines.length], [1, 1]);
  assert.match(badge.lines[0], new RegExp(`^page badge ${first}: `));

  const card = compare(t, snapshot, snapshot, changed(page, (copy) => { copy.cards = copy.cards.slice(1); }));
  assert.deepEqual([card.status, card.lines.length], [1, 1]);
  assert.match(card.lines[0], /^page cards: /);

  const line = compare(t, snapshot, snapshot, changed(page, (copy) => { copy.edges.pop(); }));
  assert.deepEqual([line.status, line.lines.length], [1, 1]);
  assert.match(line.lines[0], /^page edges: /);
});

test('compare.mjs refuses wrong arguments and files', async (t) => {
  const snapshot = await snapshotOf(richDemo());
  assert.equal(runCompare([]).status, 2);
  assert.equal(runCompare(['only-one.json']).status, 2);
  assert.equal(runCompare(['a.json', 'b.json', 'c.json', 'd.json']).status, 2);
  assert.equal(runCompare(['missing-a.json', 'missing-b.json']).status, 2);
  assert.equal(compare(t, snapshot, 'not a snapshot').status, 2);
});
