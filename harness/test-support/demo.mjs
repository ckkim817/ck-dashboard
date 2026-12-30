// The synthetic DEMO roadmap and an in-memory Orca client that serves it.
// Lives outside test/, because `node --test` runs every module under a test directory.

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const FIXTURES = path.join(import.meta.dirname, '..', 'test', 'fixtures');
const DEMO = path.join(FIXTURES, 'demo');

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

export const NOW = new Date('2026-01-20T08:00:00.000Z');
export const now = () => NOW;
export const PARENT = 'DEMO-2';
export const WORKSPACE_ID = '00000000-0000-4000-8000-000000000900';

export const readGolden = () => readJson(path.join(FIXTURES, 'snapshot.demo-2.json'));

/** Issue bodies by key. */
export function loadBodies() {
  return Object.fromEntries(readdirSync(path.join(DEMO, 'bodies')).sort()
    .map((file) => [path.basename(file, '.md'), readFileSync(path.join(DEMO, 'bodies', file), 'utf8')]));
}

/** A fresh, mutable copy of the whole roadmap in the shapes Orca returns. */
export function loadDemo() {
  const bodies = loadBodies();
  const load = (name) => readJson(path.join(DEMO, `${name}.json`));
  return {
    teams: load('teams'),
    states: load('states'),
    projects: [],
    issues: load('issues').map((issue) => ({ ...issue, description: bodies[issue.identifier] })),
    children: { [PARENT]: ['DEMO-3', 'DEMO-4', 'DEMO-5', 'DEMO-6', 'DEMO-7', 'DEMO-8'] },
    relations: load('relations'),
    comments: load('comments'),
    attachments: {},
    truncatedRelations: [],
    worktrees: load('worktrees'),
    runs: load('runs'),
    workers: load('workers'),
    tasks: load('tasks'),
    repos: [{ id: 'repo-demo', path: '/workspace/demo-library', displayName: 'demo-library', kind: 'git' }],
    bots: [{ id: 'bot-demo', name: 'DemoBot' }],
  };
}

export const findIssue = (demo, key) => demo.issues.find((issue) => issue.identifier === key);

export function setState(demo, key, stateName) {
  const { id, name, type, color } = demo.states.find((state) => state.name === stateName);
  findIssue(demo, key).state = { name, type, color, id };
}

/** Adds an issue to the demo data, as a child of the roadmap unless `parent` is null. */
export function addIssue(demo, key, { state = 'Todo', description = '', parent = PARENT, ...extra } = {}) {
  demo.issues.push({ ...findIssue(demo, 'DEMO-4'), id: `id-${key}`, identifier: key, title: `Title of ${key}`, description, ...extra });
  setState(demo, key, state);
  demo.relations[key] ??= [];
  if (parent) (demo.children[parent] ??= []).push(key);
}

const VIEWS = {
  blocks: ['blocks', 'outbound', 'blocks'],
  'blocked-by': ['blocks', 'inbound', 'blockedBy'],
  related: ['related', 'outbound', 'relatedTo'],
};
const MIRROR = { blocks: 'blocked-by', 'blocked-by': 'blocks', related: 'related' };
let relationCount = 0;

/** Adds one relation the way Linear shows it: the same id and type from both ends. */
export function relate(demo, key, kind, other) {
  relationCount += 1;
  const add = (self, view, target) => {
    const [type, direction, relationship] = VIEWS[view];
    const { id, title, url } = findIssue(demo, target) ?? { id: target, title: `Title of ${target}`, url: null };
    (demo.relations[self] ??= []).push({
      id: `relation-${relationCount}`, type, direction, relationship, relatedIssue: { id, identifier: target, title, url },
    });
  };
  add(key, kind, other);
  add(other, MIRROR[kind], key);
}

export function unrelate(demo, key, kind, other) {
  const drop = (self, view, target) => {
    demo.relations[self] = (demo.relations[self] ?? [])
      .filter((relation) => relation.relationship !== VIEWS[view][2] || relation.relatedIssue.identifier !== target);
  };
  drop(key, kind, other);
  drop(other, MIRROR[kind], key);
}

export class FakeOrcaError extends Error {
  constructor(code, data) {
    super(`fake ${code}`);
    this.name = 'OrcaError';
    this.code = code;
    this.data = data;
  }
}

/**
 * In-memory client over `demo`. `calls` records [method, ...args]; `overrides` replaces methods and
 * receives the original as its last argument.
 */
export function createFakeOrca(demo, overrides = {}) {
  const calls = [];
  const find = (key) => {
    const issue = findIssue(demo, key);
    if (!issue) throw new FakeOrcaError('linear_network_error');
    return issue;
  };
  const list = (issues) => ({
    issues: issues.map((issue) => ({ ...issue, workspace: demo.teams[0].workspace })), truncated: false, meta: { limit: null },
  });
  const methods = {
    listTeams: ({ workspace = 'all' } = {}) => demo.teams.filter((team) => workspace === 'all' || team.workspace.id === workspace),
    listStates: () => demo.states,
    listProjects: () => demo.projects,
    listIssues: ({ team, parentId, project }) => {
      if (parentId) return list((demo.children[parentId] ?? []).map(find));
      if (project) return list(demo.issues.filter((issue) => issue.project?.name === project || issue.project?.id === project));
      return list(demo.issues.filter((issue) => issue.team.key === team));
    },
    getIssue: (id, { relations, comments, attachments } = {}) => ({
      issue: find(id),
      meta: {
        resolved: { identifier: id, workspaceId: demo.teams[0].workspace.id, workspaceName: demo.teams[0].workspace.name },
        partial: false,
        includeErrors: [],
        sections: relations ? { relations: { cap: 100, hasMore: demo.truncatedRelations.includes(id) } } : {},
      },
      ...(relations ? { relations: demo.relations[id] ?? [] } : {}),
      ...(comments ? { comments: demo.comments[id] ?? [] } : {}),
      ...(attachments ? { attachments: demo.attachments[id] ?? [] } : {}),
    }),
    saveIssue: ({ id, team, title, body, parentId }) => {
      if (id === undefined) {
        const key = `${team}-${Math.max(...demo.issues.map((issue) => Number(issue.identifier.split('-')[1]))) + 1}`;
        addIssue(demo, key, { description: body, parent: parentId ?? null, title, url: `https://linear.app/demo/issue/${key}/new` });
        return { issue: find(key), meta: { created: true } };
      }
      find(id).description = body;
      return { issue: find(id), meta: { created: false } };
    },
    addRelation: (id, other, type) => { relate(demo, id, type, other); return {}; },
    removeRelation: (id, other, type) => { unrelate(demo, id, type, other); return {}; },
    listWorktrees: () => demo.worktrees,
    listRuns: () => demo.runs,
    listWorkers: ({ runId } = {}) => demo.workers[runId] ?? [],
    listTasks: (runId) => demo.tasks[runId] ?? [],
    listRepos: () => demo.repos,
    listBots: () => demo.bots,
    setBot: () => ({}),
  };
  const client = { calls, lockWrites: async () => ({ release() {} }) };
  for (const [name, method] of Object.entries(methods)) {
    client[name] = async (...args) => {
      calls.push([name, ...args]);
      return structuredClone(await (overrides[name] ? overrides[name](...args, method) : method(...args)));
    };
  }
  return client;
}

/** Calls of one method, without the method name. */
export const callsOf = (orca, name) => orca.calls.filter(([method]) => method === name).map(([, ...args]) => args);

/** Small seeded generator (mulberry32), so that random cases are the same on every run. */
export function seededRandom(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffled(items, random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
