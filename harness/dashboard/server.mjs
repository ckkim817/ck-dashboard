// Local HTTP server for the roadmap dashboard. The API is described in harness/README.md.
//   node harness/dashboard/server.mjs [--port <n>] [--host 127.0.0.1]
// It answers only on 127.0.0.1 and only to pages it served itself. Reads and writes go through
// ../lib; this file maps requests to those functions and does not repeat their checks.

import { createServer } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';

import * as mutationsModule from '../lib/mutations.mjs';
import { createOrcaClient } from '../lib/orca.mjs';
import { ISSUE_KEY_RE } from '../lib/roadmap-meta.mjs';
import { RoadmapError, SCHEMA_VERSION, fetchRoadmapSnapshot, fetchWorkspaceOverview } from '../lib/sync.mjs';
import { createCache } from './cache.mjs';
import { demoSnapshot } from './demo-snapshot.mjs';
import {
  invalidArgument, notFound, parseQuery, parseTarget, readJson, readStatic, send, sendDocument, toDocument, toHttpError,
} from './http.mjs';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4321;
const TTL_MS = { snapshot: 30_000, overview: 60_000 };

// A shutdown takes at most both. `roadmap-ctl dashboard stop` kills after DASHBOARD_TIMEOUTS.stopMs, which has to be longer.
export const GRACE_MS = 4000; // for running requests and writes
export const FLUSH_MS = 500; // for the 503 of those that did not finish

// ---------------------------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------------------------

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const TEXT = [(value) => typeof value === 'string' && value.trim() !== '', 'a non-empty string'];
const STRING = [(value) => typeof value === 'string', 'a string'];
const STRINGS = [(value) => Array.isArray(value) && value.every((item) => typeof item === 'string'), 'an array of strings'];
const BOOLEAN = [(value) => typeof value === 'boolean', 'true or false'];
const NEW_META = [(value) => isObject(value) && Object.values(value).every((item) => item !== null), 'an object without null values'];
const META_PATCH = [(value) => isObject(value) && Object.keys(value).length > 0, 'an object with at least one key'];

/** Checks names and types only. What the values mean is checked by lib/mutations.mjs. */
function checkFields(body, required, optional) {
  const fields = { ...required, ...optional, workspace: TEXT };
  for (const name of Object.keys(body)) {
    if (!Object.hasOwn(fields, name)) throw invalidArgument(`Unknown field ${JSON.stringify(name)}`, { field: name });
  }
  for (const [name, [accepts, expected]] of Object.entries(fields)) {
    const given = Object.hasOwn(body, name);
    if (given ? !accepts(body[name]) : Object.hasOwn(required, name)) {
      throw invalidArgument(`${name} must be ${expected}`, { field: name });
    }
  }
  return body;
}

function issueKey(value, field) {
  if (!ISSUE_KEY_RE.test(value)) {
    throw invalidArgument(`${field} must be an issue key such as DEMO-1, got ${JSON.stringify(value)}`, { field });
  }
  return value.toUpperCase();
}

function refreshOf({ refresh }) {
  if (refresh !== undefined && refresh !== '1') throw invalidArgument('refresh must be 1', { field: 'refresh' });
  return refresh === '1';
}

function includeOf({ include }) {
  const names = include === undefined ? [] : include.split(',');
  if (names.some((name) => !['comments', 'attachments'].includes(name)) || new Set(names).size !== names.length) {
    throw invalidArgument('include must list comments, attachments or both, once each', { field: 'include' });
  }
  return { includeComments: names.includes('comments'), includeAttachments: names.includes('attachments') };
}

const readDefaults = (env) => ({
  workspace: env.ROADMAP_WORKSPACE || undefined,
  team: env.ROADMAP_TEAM || undefined,
  parent: env.ROADMAP_PARENT || undefined,
  project: env.ROADMAP_PROJECT || undefined,
});

/** The same rule as roadmap-ctl: one scope parameter replaces the whole environment scope. */
function scopeOf(query, defaults) {
  if (query.parent !== undefined && query.project !== undefined) {
    throw invalidArgument('parent and project cannot be combined', { field: 'project' });
  }
  const fromQuery = ['team', 'parent', 'project'].some((name) => query[name] !== undefined);
  const { team, parent, project } = fromQuery ? query : defaults;
  return {
    workspace: query.workspace ?? defaults.workspace,
    team,
    parent: parent === undefined ? undefined : issueKey(parent, 'parent'),
    project: parent === undefined ? project : undefined,
  };
}

// ---------------------------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------------------------

/**
 * Per server, for its shutdown. `writes()` settles once every write accepted so far is done.
 * `refuse()` answers what has no answer yet with 503, and from then on everything that arrives.
 */
const controls = new WeakMap();

/** Creates the server without listening. Everything it touches can be replaced. */
export function createDashboardServer({
  env = process.env,
  orca = createOrcaClient({ env }),
  publicDir = path.join(import.meta.dirname, 'public'),
  mutations = mutationsModule,
  now = () => new Date(),
  clock,
  ttlMs = TTL_MS,
  log = (line) => console.error(`${new Date().toISOString()} ${line}`),
} = {}) {
  const defaults = readDefaults(env);
  const cache = createCache({ clock });
  let port = null;
  let demo = null;
  let writes = Promise.resolve();
  let writing = 0; // writes that were accepted and are not done
  let stopping = false;
  const open = new Set(); // responses that are not done

  /**
   * Runs writes one at a time: lib/mutations.mjs reads before it writes, so two at once could undo
   * each other or close a dependency cycle. Even a failed write may have changed something in
   * Linear, so the cache is dropped either way. A write that was refused while it waited never starts.
   */
  function write(task) {
    writing += 1;
    const result = writes.then(() => {
      if (stopping) throw shuttingDown();
      return task();
    }).finally(() => {
      writing -= 1;
      cache.clear();
    });
    writes = result.catch(() => {});
    return result;
  }

  async function sendCached({ request, response }, { kind, key, refresh, load }) {
    // Linear has a change before its write is done. Until then, no older read may be kept or joined, and none on disk is used.
    const duringWrite = writing > 0;
    if (duringWrite) cache.clear();
    const { value, outcome } = await cache.read(JSON.stringify([kind, ...key]), {
      ttlMs: ttlMs[kind], refresh, load: async () => toDocument(await load({ refresh: refresh || duringWrite })),
    });
    sendDocument(request, response, value, { 'X-Roadmap-Cache': outcome });
  }

  async function sendWrite({ request, response, query }, { status = 200, required, optional = {}, run }) {
    parseQuery(query);
    const { workspace = defaults.workspace, ...body } = checkFields(await readJson(request), required, optional);
    const result = await write(() => run({ orca, workspace, ...body }));
    send(response, { status, body: JSON.stringify({ ok: true, result }) });
  }

  const readRoutes = {
    '/api/health': ({ response, query }) => {
      parseQuery(query);
      const { workspace = null, team = null, parent = null, project = null } = defaults;
      send(response, {
        body: JSON.stringify({
          ok: true, service: 'roadmap-dashboard', pid: process.pid, port, schemaVersion: SCHEMA_VERSION,
          defaultScope: { workspace, team, parent, project },
        }),
      });
    },
    '/api/demo': ({ request, response, query }) => {
      parseQuery(query);
      demo ??= toDocument(demoSnapshot());
      sendDocument(request, response, demo);
    },
    '/api/overview': (exchange) => {
      const query = parseQuery(exchange.query, ['workspace', 'refresh']);
      const workspace = query.workspace ?? defaults.workspace ?? 'all';
      return sendCached(exchange, {
        kind: 'overview', key: [workspace], refresh: refreshOf(query), load: () => fetchWorkspaceOverview({ workspace, orca, now }),
      });
    },
    '/api/snapshot': (exchange) => {
      const query = parseQuery(exchange.query, ['workspace', 'team', 'parent', 'project', 'include', 'refresh']);
      const scope = scopeOf(query, defaults);
      const include = includeOf(query);
      return sendCached(exchange, {
        kind: 'snapshot', key: [scope, include], refresh: refreshOf(query),
        load: (options) => fetchRoadmapSnapshot({ ...scope, ...include, ...options, orca, now }),
      });
    },
  };

  const createRoadmap = (exchange) => sendWrite(exchange, {
    status: 201,
    required: { title: TEXT },
    optional: { team: TEXT, lanes: STRINGS, repo: STRING, summary: STRING, overview: STRING },
    run: (fields) => mutations.createRoadmap({ team: defaults.team, ...fields }),
  });

  const createIssue = (exchange) => sendWrite(exchange, {
    status: 201,
    required: { parent: TEXT, title: TEXT },
    optional: { body: STRING, state: TEXT, meta: NEW_META, blockedBy: STRINGS, blocks: STRINGS, softDeps: STRINGS },
    run: async (fields) => {
      const warnings = [];
      const created = await mutations.createIssue({ ...fields, onWarning: (message) => warnings.push(message) });
      return { ...created, warnings };
    },
  });

  // `async`, so that a bad key rejects like every other failure.
  const setMeta = async (exchange, key) => {
    const id = issueKey(key, 'key');
    return sendWrite(exchange, {
      required: { meta: META_PATCH },
      run: ({ meta, ...fields }) => mutations.setMeta({ ...fields, id, patch: meta }),
    });
  };

  const changeDependency = (name, optional) => async (exchange, key) => {
    const id = issueKey(key, 'key');
    return sendWrite(exchange, {
      required: { kind: TEXT, other: TEXT }, optional, run: (fields) => mutations[name]({ ...fields, id }),
    });
  };

  const routes = [
    ...Object.entries(readRoutes).map(([route, GET]) => [new RegExp(`^${route}$`), { GET, HEAD: GET }]),
    [/^\/api\/roadmaps$/, { POST: createRoadmap }],
    [/^\/api\/issues$/, { POST: createIssue }],
    [/^\/api\/issues\/([^/]+)\/meta$/, { PATCH: setMeta }],
    [/^\/api\/issues\/([^/]+)\/deps$/, {
      POST: changeDependency('addDependency', { force: BOOLEAN }), DELETE: changeDependency('removeDependency', {}),
    }],
  ];

  function pickMethod(methods, method) {
    if (Object.hasOwn(methods, method)) return methods[method];
    throw Object.assign(new RoadmapError('method_not_allowed', `${method} is not supported here`), {
      headers: { Allow: Object.keys(methods).join(', ') },
    });
  }

  /** Stops DNS rebinding: a foreign name that resolves to 127.0.0.1 still shows up in Host. */
  function checkHost({ host = '' }) {
    if (![`${HOST}:${port}`, `localhost:${port}`].includes(host.toLowerCase())) {
      throw new RoadmapError('forbidden_host', 'This server only answers to its own local address');
    }
  }

  /** Stops other web pages. Clients that are not browsers send neither header and may pass. */
  function checkOrigin({ origin, 'sec-fetch-site': site }) {
    const ownOrigin = origin === undefined || [`http://${HOST}:${port}`, `http://localhost:${port}`].includes(origin.toLowerCase());
    if (!ownOrigin || !(site === undefined || site === 'same-origin' || site === 'none')) {
      throw new RoadmapError('forbidden_origin', 'The API only answers to pages of this dashboard');
    }
  }

  async function handle(request, response) {
    const { pathname, query } = parseTarget(request.url);
    checkHost(request.headers);
    if (pathname !== '/api' && !pathname.startsWith('/api/')) {
      const readFile = async () => send(response, await readStatic(publicDir, pathname));
      return pickMethod({ GET: readFile, HEAD: readFile }, request.method)();
    }
    checkOrigin(request.headers);
    for (const [pattern, methods] of routes) {
      const match = pattern.exec(pathname);
      if (match) return pickMethod(methods, request.method)({ request, response, query }, ...match.slice(1));
    }
    throw notFound('No such API route');
  }

  /** Answers with an error. The log gets one line per request that was answered with 5xx. */
  function fail(request, response, cause) {
    const { status, headers, error, unexpected } = toHttpError(cause);
    if (status >= 500 && !response.writableEnded) {
      const target = JSON.stringify(request.url.split('?')[0]);
      log(`${request.method} ${target} ${status} ${error.code}${unexpected ? `\n${cause?.stack ?? cause}` : ''}`);
    }
    send(response, { status, headers, body: JSON.stringify({ ok: false, error }) });
  }

  function shuttingDown() {
    const error = new RoadmapError('shutting_down', 'The server stopped before this request was done. A write may still have happened');
    return Object.assign(error, { headers: { Connection: 'close' } });
  }

  function refuse() {
    stopping = true;
    for (const response of open) if (!response.headersSent) fail(response.req, response, shuttingDown());
  }

  const server = createServer(async (request, response) => {
    open.add(response);
    response.once('close', () => open.delete(response));
    try {
      if (stopping) throw shuttingDown();
      await handle(request, response);
    } catch (cause) {
      if (request.destroyed && cause?.code === 'ECONNRESET') return; // the client left while sending its body
      fail(request, response, cause);
    }
  });
  server.on('listening', () => { port = server.address().port; });
  controls.set(server, { writes: () => writes, refuse });
  return server;
}

// ---------------------------------------------------------------------------------------------
// Process
// ---------------------------------------------------------------------------------------------

const shutdowns = new WeakMap();

/** Waits for `promise`, at most `ms`. */
async function waitFor(promise, ms) {
  let timer;
  await Promise.race([promise, new Promise((resolve) => { timer = setTimeout(resolve, ms).unref(); })]);
  clearTimeout(timer);
}

async function closeServer(server, graceMs) {
  const { writes, refuse } = controls.get(server);
  const closed = new Promise((resolve) => { server.close(resolve); });
  // close() ends the connections that are idle now; one that answers later would stay open.
  const sweep = setInterval(() => server.closeIdleConnections(), 50).unref();
  // A write goes on when its client disconnects, so closed connections are not enough.
  await waitFor(closed.then(writes), graceMs);
  // A browser repeats a request, even a POST, when a connection it reused ends without an answer.
  refuse();
  await waitFor(closed, FLUSH_MS);
  clearInterval(sweep);
  server.closeAllConnections();
  await closed;
}

/**
 * Stops accepting connections and waits for running requests and writes, at most `graceMs`. Requests
 * without an answer then get 503. Repeated calls share one shutdown.
 */
export function shutdown(server, { graceMs = GRACE_MS } = {}) {
  if (!shutdowns.has(server)) shutdowns.set(server, closeServer(server, graceMs));
  return shutdowns.get(server);
}

/** `--port`, then ROADMAP_DASHBOARD_PORT, then the default. Port 0 means any free port. */
export function parseOptions(argv, env) {
  const { values } = parseArgs({ args: argv, options: { port: { type: 'string' }, host: { type: 'string' } }, strict: true });
  if (values.host !== undefined && values.host !== HOST) throw new Error(`--host can only be ${HOST}, got ${JSON.stringify(values.host)}`);
  const text = values.port ?? (env.ROADMAP_DASHBOARD_PORT || String(DEFAULT_PORT));
  const port = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!(port <= 65535)) throw new Error(`the port must be a number up to 65535, got ${JSON.stringify(text)}`);
  return { port };
}

function main(argv, env) {
  const fail = (exitCode, message) => {
    console.error(`roadmap-dashboard: ${message}`);
    process.exitCode = exitCode;
  };
  let options;
  try {
    options = parseOptions(argv, env);
  } catch (error) {
    fail(2, error.message.split('\n')[0]);
    return;
  }
  const server = createDashboardServer({ env });
  server.once('error', (error) => fail(1, `cannot listen on ${HOST}:${options.port}: ${error.message}`));
  server.listen(options.port, HOST, () => {
    console.log(`roadmap-dashboard: listening on http://${HOST}:${server.address().port}/ (pid ${process.pid})`);
  });
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.on(signal, async () => {
      await shutdown(server);
      console.log(`roadmap-dashboard: stopped by ${signal}`);
      process.exit(0);
    });
  }
}

if (import.meta.main) main(process.argv.slice(2), process.env);
