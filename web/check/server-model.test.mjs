// The explorer plays the server itself. If its server deleted or listed something in another way than the real one, a world would prove nothing.
// So the same random commands and deletions go to both, and after each of them every board, the list of roadmaps and every refusal are compared.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { buildRoadmapBody } from '../../harness/lib/roadmap-meta.mjs';
import { FakeOrcaError, findIssue, seededRandom } from '../../harness/test-support/demo.mjs';
import { loadServer, withServer } from './contract.mjs';
import * as explorer from './explore.ts';

const real = await loadServer(path.join(import.meta.dirname, '../../harness'));
const START = { meta: {}, issues: [], roadmaps: [], gone: [], two: false, own: false, used: false };
const PROJECT = { id: 'PROJECT', name: 'Project' };
const FIRST = ['DEMO-1', 'DEMO-2', 'DEMO-3', 'DEMO-4'];
const at = (kind, id) => ({ kind, id, workspace: 'W1' });
const sorted = (list) =>
  list
    .map((one) => JSON.stringify(one))
    .toSorted()
    .join('\n');

/** What the model has from the start: the roadmaps DEMO-1 with DEMO-2 and DEMO-4 with nothing, and DEMO-3 on its own. */
function world() {
  const demo = real.buildDemo({
    lanes: ['A'],
    issues: [{ key: 'DEMO-2', title: 'two', description: '' }],
    outside: [
      { key: 'DEMO-3', title: 'three' },
      { key: 'DEMO-4', title: 'four', state: 'In Progress', description: buildRoadmapBody({ lanes: ['A'], meta: {} }) },
    ],
  });
  findIssue(demo, 'DEMO-1').title = 'one';
  for (const key of ['DEMO-1', 'DEMO-3']) findIssue(demo, key).project = PROJECT;
  demo.projects = [PROJECT];
  return demo;
}
/** Linear answers every question about a deleted issue like this, and lists it nowhere. The fake Orca has no word for it. */
function orcaOf(demo) {
  const known = (key, next) => {
    if (key && findIssue(demo, key) === undefined)
      throw Object.assign(new FakeOrcaError('linear_network_error'), { message: 'Entity not found: Issue' });
    return next();
  };
  return real.createFakeOrca(demo, {
    getIssue: (id, options, next) => known(id, () => next(id, options)),
    listIssues: (options, next) => known(options.parentId, () => next(options)),
    saveIssue: (options, next) => known(options.id ?? options.parentId, () => next(options)),
  });
}
function remove(demo, key) {
  demo.issues.splice(demo.issues.indexOf(findIssue(demo, key)), 1);
  for (const [parent, children] of Object.entries(demo.children)) demo.children[parent] = children.filter((child) => child !== key);
}

const agent = new http.Agent({ keepAlive: true });
/** Asks like fetch(), which would take a quarter of the time of this file for itself. */
const ask = (url, { method, headers, body }) =>
  new Promise((resolve, reject) => {
    const request = http.request(url, { agent, method, headers }, (response) => {
      let text = '';
      response
        .setEncoding('utf8')
        .on('data', (some) => (text += some))
        .on('error', reject)
        .on('end', () => resolve({ status: response.statusCode, answer: JSON.parse(text) }));
    });
    request.on('error', reject).end(body);
  });

/** Eight random steps with one server. Returns the first difference, or null. */
function compare({ cardsOf, boardOf, roadmapsOf, isGone, applied }, seed, seen) {
  const random = seededRandom(seed);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const demo = world();
  const steps = [];
  let model = START;
  /** The key in the model -> the key that the real server gave the same issue. */
  const keys = new Map(FIRST.map((key) => [key, key]));
  const modelKey = (theirs) => [...keys].find(([, key]) => key === theirs)?.[0] ?? `unknown ${theirs}`;

  const command = () => {
    const cards = ['DEMO-2', 'DEMO-3', ...model.issues.map(({ key }) => key)];
    // Somebody may still have a page open that offers the deleted roadmap.
    const roadmaps = [...roadmapsOf(model).map(({ key }) => key), ...model.gone.filter((key) => key === 'DEMO-1')];
    const kind = pick(['meta', 'issue', 'issue', 'roadmap']);
    if (kind === 'meta') return { kind, origin: at('parent', 'DEMO-1'), key: pick(cards), text: pick(['a', 'b', '']) };
    if (kind === 'issue') return { kind, origin: at('parent', pick(roadmaps)), title: pick(['two', 'b']), known: [] };
    return { kind, origin: { kind: 'roadmaps', workspace: 'W1' }, title: pick(['one', 'b']), known: [] };
  };
  return withServer(real, orcaOf(demo), async (base) => {
    const call = async (method, url, body) => {
      const headers = { 'content-type': 'application/json' };
      const { status, answer } = await ask(base + url, { method, ...(body && { headers, body: JSON.stringify(body) }) });
      return { status, code: answer.error?.code, result: answer.result };
    };
    const write = (one) =>
      one.kind === 'meta'
        ? call('PATCH', `/api/issues/${keys.get(one.key)}/meta`, { meta: { summary: one.text === '' ? null : one.text } })
        : one.kind === 'issue'
          ? call('POST', '/api/issues', { parent: keys.get(one.origin.id), title: one.title })
          : call('POST', '/api/roadmaps', { title: one.title, team: 'DEMO' });
    /** The first board, or the list of roadmaps, that is not the same. */
    async function differs() {
      const parents = new Set(['DEMO-1', ...roadmapsOf(model).map(({ key }) => key)]);
      for (const scope of [...[...parents].map((key) => at('parent', key)), at('team', 'DEMO'), at('project', PROJECT.id)]) {
        const { status, code, result } = await call('GET', `/api/snapshot?${scope.kind}=${keys.get(scope.id) ?? scope.id}&refresh=1`);
        const name = `${scope.kind} ${scope.id}`;
        seen.boards += 1;
        if (isGone(model, scope)) {
          seen.gone += 1;
          if (status !== 404) return `${name} is deleted in the model, and the real server answers ${status}`;
          continue;
        }
        if (status !== 200) return `${name}: ${status} ${code}`;
        const cards = result.issues.map(({ identifier, title, meta }) => ({ key: modelKey(identifier), title, meta: meta.summary ?? '' }));
        const offered = (result.roadmap === null ? result.roadmaps : [result.roadmap]).map(({ identifier }) => modelKey(identifier));
        const ours = [sorted(cardsOf(model, scope)), sorted(boardOf(model, scope).parents)];
        if (ours[0] !== sorted(cards)) return `${name}: the model has the cards\n${ours[0]}\nand the real server\n${sorted(cards)}`;
        if (ours[1] !== sorted(offered)) return `${name}: the model offers ${ours[1]}, and the real server ${sorted(offered)}`;
      }
      const { status, result } = await call('GET', '/api/overview?refresh=1');
      const listed = sorted((result?.roadmaps ?? []).map(({ identifier, title }) => [modelKey(identifier), title]));
      const ours = sorted(roadmapsOf(model).map(({ key, title }) => [key, title]));
      return status === 200 && ours === listed
        ? null
        : `the list of roadmaps: ${ours} in the model, ${status} ${listed} in the real server`;
    }

    for (let step = 0; step < 8; step += 1) {
      const target = pick(['DEMO-1', 'DEMO-2']);
      if (random() < 0.2 && !model.gone.includes(target)) {
        steps.push(`delete ${target}`);
        remove(demo, target);
        model = { ...model, gone: [...model.gone, target] };
      } else {
        const one = command();
        steps.push(`${one.kind} ${one.key ?? one.origin.id ?? ''} "${one.text ?? one.title}"`);
        const isRefused = model.gone.includes(one.key ?? one.origin.id);
        const { status, code, result } = await write(one);
        if (isRefused !== (status >= 400 && status < 500))
          return `the model ${isRefused ? 'refuses' : 'takes'} it, and the real server answers ${status} ${code ?? ''}, after ${steps.join(' > ')}`;
        seen[isRefused ? 'refused' : 'taken'] += 1;
        if (isRefused) continue;
        const { server, created } = applied(model, one);
        model = server;
        if (created !== null) keys.set(created, result.identifier);
      }
      const difference = await differs();
      if (difference !== null) return `${difference}, after ${steps.join(' > ')}`;
    }
    return null;
  });
}
/** Every seed up to `count`, eight at a time, or only until the first difference. */
async function run(model, count, { isEnough = false } = {}) {
  const seen = { boards: 0, gone: 0, taken: 0, refused: 0 };
  const differences = [];
  let next = 1;
  const work = async () => {
    while (next <= count && !(isEnough && differences.length > 0)) {
      const seed = next;
      next += 1;
      const difference = await compare(model, seed, seen);
      if (difference !== null) differences.push(`seed ${seed}: ${difference}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, work));
  return { seen, differences };
}

const { cardsOf, boardOf, roadmapsOf } = explorer;
const all = (server) => ({ ...server, gone: [] });
const MISTAKES = {
  // This one was real.
  'the cards of a new roadmap are an empty list': {
    cardsOf: (server, scope) => (scope.kind === 'parent' && scope.id !== 'DEMO-1' ? [] : cardsOf(server, scope)),
  },
  'a deleted issue stays on the team board': { cardsOf: (server, scope) => cardsOf(scope.kind === 'team' ? all(server) : server, scope) },
  'the team board offers a deleted roadmap': { boardOf: (server, scope) => boardOf(all(server), scope) },
  'a deleted roadmap can still be read': { isGone: () => false },
  'a deleted roadmap stays in the list': { roadmapsOf: (server) => roadmapsOf(all(server)) },
};

// All of the work is done before the first test(): node:test follows every promise from then on, and that takes a quarter more time.
const { seen, differences } = await run(explorer, 100);
const noticed = [];
for (const [name, mistake] of Object.entries(MISTAKES))
  noticed.push([name, (await run({ ...explorer, ...mistake }, 20, { isEnough: true })).differences]);
agent.destroy();

test('the server of the explorer does what the real one does, 100 times', () => {
  console.log(JSON.stringify(seen));
  assert.deepEqual(differences, []);
  assert.ok(seen.gone > 50 && seen.refused > 20, 'too few deletions to say anything');
});
for (const [name, found] of noticed) test(`a model where ${name} is noticed`, () => assert.notDeepEqual(found, []));
