#!/usr/bin/env node
// roadmap-ctl: maps arguments to the libraries in ../lib and formats their results.
// stdout carries the result (one JSON document with --json); warnings and errors go to stderr.

import { execFile, spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { copyFile, lstat, mkdir, open, readFile, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { readLoop, stepsFor } from '../lib/loop.mjs';
import * as mutationsModule from '../lib/mutations.mjs';
import { createOrcaClient } from '../lib/orca.mjs';
import { addedLines, checkPr } from '../lib/pr-check.mjs';
import { ISSUE_KEY_RE, normalizeMeta, parseMetaValue, parseRoadmapMeta } from '../lib/roadmap-meta.mjs';
import { ORCHESTRATOR, POLICY, workerStartFlags } from '../lib/routing.mjs';
import { RoadmapError, SCHEMA_VERSION, fetchRoadmapSnapshot } from '../lib/sync.mjs';

// realpath, so that a symlinked roadmap-ctl still finds its own harness.
const HARNESS_ROOT = path.resolve(path.dirname(realpathSync(fileURLToPath(import.meta.url))), '..');

const USAGE = `Usage: roadmap-ctl <command> [options]

  status   [scope] [--no-orca] [--refresh]  Roadmap, lanes, ready issues and waves
  ready    [scope] [--refresh]              Issues that can be dispatched now, with model routing
  loop <KEY>                                What to do after a review: fix, relay, upgrade or ask the owner
  pr check <n> [--base <ref>] [--head <ref>]
  pr check --title <t> --body-file <path|-> [--base <ref>] [--head <ref>]
                                            Rules for the PR text, the commits and the added lines
  roadmap create --title <t> [--team <KEY>] [--lanes <a,b,c>] [--repo <name>] [--summary <s>]
  issue create --parent <KEY> --title <t> [--lane <l>] [--code <c>] [--complexity low|medium|high]
      [--domain <d>] [--summary <s>] [--phase <p>] [--tentative] [--blocked-by <KEY>]...
      [--blocks <KEY>]... [--soft-dep <KEY>]... [--state <name>] [--body-file <path|->]
  meta set <KEY> <key=value>... [--unset <key>]...
  dep add <KEY> (--blocked-by | --blocks | --related | --soft) <KEY2> [--force]
  dep rm  <KEY> (--blocked-by | --blocks | --related | --soft) <KEY2>
  dashboard start|stop|status|open [--port <n>]
  bot apply <bot-name> [--soul-path <path>] [--effort high] [--dry-run]
  install [--bin-dir <dir>]                 Links roadmap-ctl, skills-ctl, slot-lock and snap-ctl, by default
                                            into ~/.local/bin
  --help | --version

  scope: [--team <KEY>] [--parent <KEY>] [--project <name|id>]
  --refresh reads the relations of every issue, not only of those that changed since the last time.
  Every Linear command accepts --workspace <id>. Every command accepts --json.
  Environment: ROADMAP_WORKSPACE, ROADMAP_TEAM, ROADMAP_PARENT, ROADMAP_PROJECT,
  ROADMAP_DASHBOARD_PORT, ROADMAP_HARNESS_STATE_DIR, ORCA_CLI_COMMAND, ORCA_BOTS_DIR

Exit codes: 0 success, 1 failure, 2 usage error, 3 precondition not met or refused`;

const USAGE_CODES = new Set(['usage', 'invalid_argument', 'scope_required', 'ambiguous_workspace', 'invalid_meta_value']);
const REFUSED_CODES = new Set([
  'not_found', 'would_create_cycle', 'cycle_check_incomplete', 'dashboard_not_installed', 'port_in_use',
  'dashboard_pid_mismatch', 'bot_not_found', 'soul_not_found', 'install_conflict', 'comments_incomplete', 'pr_check_failed', 'write_busy',
]);

const usageError = (message) => new RoadmapError('usage', message);
const invalidArgument = (message) => new RoadmapError('invalid_argument', message);

// Issue text is untrusted: control and bidi characters must not reach the terminal.
const clean = (value) => String(value ?? '')
  .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ');

// ---------------------------------------------------------------------------------------------
// Reading: status, ready
// ---------------------------------------------------------------------------------------------

const WORKSPACE = { workspace: { type: 'string' } };
const SCOPE = { ...WORKSPACE, team: { type: 'string' }, parent: { type: 'string' }, project: { type: 'string' } };

/** An empty flag is a mistake, such as an unset shell variable, so it is refused. An empty environment variable counts as not set. */
function flagOf(values, name) {
  if (values[name] === '') throw invalidArgument(`--${name} needs a value`);
  return values[name];
}

const workspaceOf = (values, ctx) => flagOf(values, 'workspace') ?? (ctx.env.ROADMAP_WORKSPACE || undefined);

function scopeOf(values, ctx) {
  if (values.parent !== undefined && values.project !== undefined) {
    throw usageError('--parent and --project cannot be combined');
  }
  // One scope flag replaces the whole environment scope, so --team is never overridden by ROADMAP_PARENT.
  // All three are read before the decision, so an empty one is refused even after a flag with a value.
  const fromFlags = ['team', 'parent', 'project'].map((name) => flagOf(values, name)).some((value) => value !== undefined);
  const { team, parent, project } = fromFlags ? values : {
    team: ctx.env.ROADMAP_TEAM || undefined,
    parent: ctx.env.ROADMAP_PARENT || undefined,
    project: ctx.env.ROADMAP_PROJECT || undefined,
  };
  if (parent !== undefined && !ISSUE_KEY_RE.test(parent)) {
    throw invalidArgument(`parent must be an issue key such as DEMO-1, got ${JSON.stringify(parent)}`);
  }
  return { workspace: workspaceOf(values, ctx), team, parent, project: parent === undefined ? project : undefined };
}

async function readSnapshot(values, ctx) {
  const snapshot = await fetchRoadmapSnapshot({
    ...scopeOf(values, ctx), orca: ctx.orca(), now: ctx.now, includeOrca: values['no-orca'] !== true,
    refresh: values.refresh === true,
  });
  for (const warning of snapshot.warnings) ctx.warn(`${warning.severity}: ${warning.message} [${warning.code}]`);
  return snapshot;
}

const listOrNone = (items) => (items.length ? items.join(', ') : '(none)');

function formatStatus(snapshot) {
  const { roadmap, scope, stats, dag } = snapshot;
  const title = roadmap ? `${roadmap.identifier} ${roadmap.title}`
    : `${scope.kind} ${scope.project?.name ?? scope.team?.key ?? ''}`;
  const lines = [
    clean(title),
    `Progress ${stats.progress.done}/${stats.progress.total} (${stats.progress.percent}%)`
      + ` | active ${stats.active} | ready ${stats.ready} | blocked ${stats.blocked} | in flight ${stats.inFlight}`,
  ];
  const byKey = new Map(snapshot.issues.map((issue) => [issue.identifier, issue]));
  for (const lane of snapshot.lanes) {
    lines.push('', `[${clean(lane.name)}]`);
    const issues = lane.issues.map((key) => byKey.get(key)).sort((a, b) => a.col - b.col || a.row - b.row);
    for (const issue of issues) {
      const label = issue.keyLabel.includes(issue.identifier) ? issue.keyLabel : `${issue.keyLabel} (${issue.identifier})`;
      const waits = issue.unmetHardDeps.length ? `  <- ${issue.unmetHardDeps.join(', ')}` : '';
      lines.push(clean(`  ${issue.col}  ${label}  [${issue.badge}]  ${issue.title}${waits}`));
    }
    if (issues.length === 0) lines.push('  (empty)');
  }
  lines.push('', `Ready: ${listOrNone(dag.ready)}`);
  for (const wave of dag.waves) lines.push(`Wave ${wave.index}: ${wave.issues.join(', ')}`);
  if (dag.unscheduled.length) {
    lines.push(`Unscheduled: ${dag.unscheduled.map(({ identifier, reason }) => `${identifier} (${reason})`).join(', ')}`);
  }
  return lines.join('\n');
}

function toReadyReport(snapshot) {
  const byKey = new Map(snapshot.issues.map((issue) => [issue.identifier, issue]));
  const ready = snapshot.dag.ready.map((key) => byKey.get(key));
  const keysOf = (issues) => issues.map((issue) => issue.identifier);
  // Active issues still need workers for their later stages, and a blocked one may be stacked on its parent.
  const open = snapshot.issues.filter((issue) => issue.status === 'todo' || issue.status === 'active');
  return {
    schemaVersion: SCHEMA_VERSION,
    generatedAt: snapshot.generatedAt,
    scope: snapshot.scope,
    orchestrator: ORCHESTRATOR,
    ready: ready.map(({ identifier, title, url, lane, code, complexity, domain, phase, wave, inFlight, routing }) => (
      { identifier, title, url, lane, code, complexity, domain, phase, wave, inFlight, routing })),
    startFlags: Object.fromEntries(open.map(({ identifier, routing: { brainstorm, impl, review } }) => (
      [identifier, { brainstorm: workerStartFlags(brainstorm), impl: workerStartFlags(impl), review: workerStartFlags(review) }]))),
    dispatchable: keysOf(ready.filter((issue) => !issue.inFlight)),
    inFlight: keysOf(ready.filter((issue) => issue.inFlight)),
    active: snapshot.dag.active,
    blocked: snapshot.dag.blocked.map((key) => byKey.get(key))
      .map(({ identifier, title, unmetHardDeps, inCycle }) => ({ identifier, title, unmetHardDeps, inCycle })),
    waves: snapshot.dag.waves,
    warnings: snapshot.warnings,
  };
}

function formatReady(report) {
  const lines = [`Dispatchable: ${listOrNone(report.dispatchable)}`];
  for (const issue of report.ready) {
    const { brainstorm, impl, review } = issue.routing;
    lines.push(clean(`  ${issue.identifier}  ${issue.title}${issue.inFlight ? '  (already in flight)' : ''}`));
    lines.push(`      spec ${brainstorm.ref}@${brainstorm.effort} | impl ${impl.ref}@${impl.effort} | review ${review.ref}@${review.effort}`);
  }
  lines.push(`Active: ${listOrNone(report.active)}`);
  for (const issue of report.blocked) {
    lines.push(`Blocked: ${issue.identifier} <- ${issue.unmetHardDeps.join(', ')}${issue.inCycle ? ' (cycle)' : ''}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// Reviews and pull requests: loop, pr check. Both only read.
// ---------------------------------------------------------------------------------------------

async function readIssueLoop({ values, positionals: [id, ...rest] }, ctx) {
  if (id === undefined || rest.length) throw usageError('loop needs exactly one issue key');
  if (!ISSUE_KEY_RE.test(id)) throw invalidArgument(`expected an issue key such as DEMO-3, got ${JSON.stringify(id)}`);
  const { issue, comments, meta } = await ctx.orca().getIssue(id, { workspace: workspaceOf(values, ctx), comments: true });
  // Without every comment in full, a fail or the pass that ended the loop could be missing.
  const isList = Array.isArray(comments);
  const truncated = isList ? comments.filter((comment) => comment.bodyTruncated).map((comment) => comment.id) : [];
  if (!isList || meta?.partial || meta?.sections?.comments?.hasMore || truncated.length) {
    const advice = truncated.length ? `ask the author to split what is too long for Orca: ${truncated.join(', ')}` : 'count the verdicts by hand';
    throw new RoadmapError('comments_incomplete', `Orca did not return every comment of ${id} in full; ${advice}`, { truncated });
  }
  const { complexity } = normalizeMeta(parseRoadmapMeta(issue.description).meta);
  const loop = readLoop(comments, { complexity });
  return { identifier: issue.identifier, complexity, ...loop, steps: stepsFor(loop) };
}

function formatLoop({ identifier, mode, fails, action, last, steps }) {
  const lines = [`${identifier}: ${action}`];
  if (last?.readable) lines.push(`Newest review: ${mode} ${last.verdict}, ${fails} in a row, of ${last.of}`);
  lines.push(...steps.map((step, index) => `${index + 1}. ${step}`));
  return lines.map(clean).join('\n');
}

/** Runs git or gh without a shell and returns stdout. GIT_* could point git at another repository or change its output. */
function readFrom(command, args, ctx) {
  const env = Object.fromEntries(Object.entries(ctx.env).filter(([name]) => !name.startsWith('GIT_')));
  return new Promise((resolve, reject) => {
    ctx.execFile(command, args, { env, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) reject(new RoadmapError('command_failed', `${command} failed: ${(stderr || error.message).trim().slice(0, 500)}`));
      else resolve(stdout);
    });
  });
}

async function readPullRequest({ values, positionals: [number, ...rest] }, ctx) {
  const texts = [values.title, values['body-file']].filter((value) => value !== undefined);
  const wellFormed = number === undefined ? texts.length === 2 : texts.length === 0 && /^[1-9]\d*$/.test(number);
  if (!wellFormed || rest.length) throw usageError('pr check needs either a PR number, or --title together with --body-file');
  if (number === undefined) {
    return { title: values.title, body: await readBody(values['body-file'], ctx), isDraft: false, baseRefName: 'main', headRefOid: 'HEAD' };
  }
  const answer = await readFrom('gh', ['pr', 'view', number, '--json', 'title,body,isDraft,baseRefName,headRefOid'], ctx);
  try {
    return JSON.parse(answer);
  } catch {
    // The message of a SyntaxError quotes the text, which is not checked yet.
    throw new RoadmapError('command_failed', `gh did not answer with JSON for PR ${number}`);
  }
}

async function checkPullRequest(args, ctx) {
  const { title, body, isDraft, baseRefName, headRefOid } = await readPullRequest(args, ctx);
  const git = (...gitArgs) => readFrom('git', gitArgs, ctx);
  const commitOf = async (ref) => {
    try {
      return (await git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`)).trim();
    } catch (error) {
      throw new RoadmapError(error.code, `cannot read the commit ${ref}; fetch it if this clone does not have it. ${error.message}`);
    }
  };
  // A personal attributes file could mark files as binary, and their lines would not be checked.
  const linesBetween = async (from, to) => addedLines(await git('-c', 'core.quotePath=false', '-c', 'core.attributesFile=/dev/null',
    'diff-tree', '-r', '-p', '-U0', '--no-renames', '--no-ext-diff', '--no-textconv', from, to));

  const head = await commitOf(args.values.head ?? headRefOid);
  const base = (await git('merge-base', await commitOf(args.values.base ?? `origin/${baseRefName}`), head)).trim();
  const log = await git('log', '-z', '--no-show-signature', '--encoding=UTF-8', '--format=%H%n%ae%n%ce%n%B', `${base}..${head}`);
  const commits = [];
  for (const entry of log.split('\0').filter(Boolean)) {
    const [sha, author, committer, ...message] = entry.split('\n');
    // The first parent also for a merge commit, so that lines written while solving a conflict are seen.
    const added = await linesBetween(`${sha}^1`, sha);
    commits.push({ sha, subject: message[0], message: message.join('\n'), emails: [author, committer], added });
  }
  if (!commits.length) throw new RoadmapError('pr_check_failed', 'there is no commit between the base and the head', { base, head, problems: [] });

  const problems = checkPr({ title, body, draft: isDraft, commits, added: await linesBetween(base, head) });
  if (problems.length) {
    for (const { code, where, message } of problems) ctx.warn(`${where}: ${message} [${code}]`);
    throw new RoadmapError('pr_check_failed', `${problems.length} problem(s) in the PR text, the commits or the added lines`, { base, head, problems });
  }
  return { base, head, commits: commits.length, problems };
}

// ---------------------------------------------------------------------------------------------
// Writing: roadmap, issue, meta, dep
// ---------------------------------------------------------------------------------------------

const requireOption = (values, name) => {
  if (values[name] === undefined) throw usageError(`--${name} is required`);
  return values[name];
};

async function createRoadmap({ values }, ctx) {
  return ctx.mutations.createRoadmap({
    orca: ctx.orca(),
    workspace: workspaceOf(values, ctx),
    team: flagOf(values, 'team') ?? (ctx.env.ROADMAP_TEAM || undefined),
    title: requireOption(values, 'title'),
    lanes: (values.lanes ?? '').split(',').map((lane) => lane.trim()).filter(Boolean),
    repo: values.repo,
    summary: values.summary,
  });
}

async function readBody(file, ctx) {
  if (file === undefined) return undefined;
  try {
    return file === '-' ? await ctx.readStdin() : await readFile(file, 'utf8');
  } catch (error) {
    throw invalidArgument(`--body-file could not be read: ${error.message}`);
  }
}

async function createIssue({ values }, ctx) {
  const meta = {};
  for (const key of ['lane', 'code', 'phase', 'complexity', 'domain', 'tentative', 'summary']) {
    if (values[key] !== undefined) meta[key] = values[key];
  }
  return ctx.mutations.createIssue({
    orca: ctx.orca(),
    workspace: workspaceOf(values, ctx),
    parent: requireOption(values, 'parent'),
    title: requireOption(values, 'title'),
    body: await readBody(values['body-file'], ctx),
    meta,
    state: values.state,
    blockedBy: values['blocked-by'] ?? [],
    blocks: values.blocks ?? [],
    softDeps: values['soft-dep'] ?? [],
    onWarning: ctx.warn,
  });
}

async function setMeta({ values, positionals: [id, ...assignments] }, ctx) {
  const patch = {};
  for (const assignment of assignments) {
    const split = assignment.indexOf('=');
    if (split < 1) throw usageError(`expected key=value, got ${JSON.stringify(assignment)}`);
    const key = assignment.slice(0, split);
    const parsed = parseMetaValue(assignment.slice(split + 1));
    if (!parsed.ok) throw new RoadmapError('invalid_meta_value', `${key}: ${parsed.message}`);
    patch[key] = parsed.value;
  }
  for (const key of values.unset ?? []) {
    if (Object.hasOwn(patch, key)) throw usageError(`${key} is both set and unset`);
    patch[key] = null;
  }
  if (id === undefined || Object.keys(patch).length === 0) {
    throw usageError('meta set needs an issue key and at least one key=value or --unset');
  }
  return ctx.mutations.setMeta({ orca: ctx.orca(), workspace: workspaceOf(values, ctx), id, patch });
}

const DEPENDENCY_FLAGS = ['blocked-by', 'blocks', 'related', 'soft'];

function dependencyOf({ values, positionals }, ctx) {
  const kinds = DEPENDENCY_FLAGS.filter((flag) => values[flag] !== undefined);
  if (positionals.length !== 1 || kinds.length !== 1) {
    throw usageError('dep needs one issue key and exactly one of --blocked-by, --blocks, --related, --soft');
  }
  return {
    orca: ctx.orca(), workspace: workspaceOf(values, ctx), id: positionals[0], kind: kinds[0], other: values[kinds[0]],
  };
}

const addDependency = (args, ctx) => (
  ctx.mutations.addDependency({ ...dependencyOf(args, ctx), force: args.values.force === true }));
const removeDependency = (args, ctx) => ctx.mutations.removeDependency(dependencyOf(args, ctx));

// ---------------------------------------------------------------------------------------------
// Dashboard process. Contract with harness/dashboard/server.mjs: `--port <n> --host <addr>`,
// GET /api/health answers the handshake below, SIGTERM ends it.
// ---------------------------------------------------------------------------------------------

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4321;
const HEALTH_TIMEOUT_MS = 1500;
const POLL_MS = 200;
export const DASHBOARD_TIMEOUTS = { startMs: 10_000, stopMs: 5000 };

const dashboardUrl = (port) => `http://${HOST}:${port}/`;
// 0 and negative pids address process groups, so they must never reach kill().
const isPid = (value) => Number.isInteger(value) && value > 1;
const isPort = (value) => Number.isInteger(value) && value >= 1 && value <= 65535;

function portOption(value, name) {
  if (value === undefined || value === '') return undefined;
  const port = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!isPort(port)) throw invalidArgument(`${name} must be a port number, got ${JSON.stringify(value)}`);
  return port;
}

const defaultPort = (ctx) => portOption(ctx.env.ROADMAP_DASHBOARD_PORT, 'ROADMAP_DASHBOARD_PORT') ?? DEFAULT_PORT;

function dashboardFiles(ctx) {
  const directory = ctx.env.ROADMAP_HARNESS_STATE_DIR || path.join(ctx.homedir(), '.local', 'state', 'roadmap-harness');
  return {
    directory,
    state: path.join(directory, 'dashboard.json'),
    log: path.join(directory, 'dashboard.log'),
    entry: path.join(ctx.harnessRoot, 'dashboard', 'server.mjs'),
  };
}

/** Same-directory temp file plus rename, so readers never see a half-written file. */
async function writeAtomic(file, content, mode) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    await writeFile(temporary, content, { mode });
    await rename(temporary, file);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function readState(files) {
  try {
    const state = JSON.parse(await readFile(files.state, 'utf8'));
    return isPid(state?.pid) && isPort(state.port) ? state : null;
  } catch {
    return null;
  }
}

async function writeState(files, state) {
  await mkdir(files.directory, { recursive: true, mode: 0o700 });
  await writeAtomic(files.state, `${JSON.stringify(state, null, 2)}\n`, 0o600);
}

/** 'match' (our dashboard, with its pid), 'refused' (nothing listens) or 'other' (anything else). */
async function readHealth(ctx, port) {
  try {
    const response = await ctx.fetch(`${dashboardUrl(port)}api/health`, {
      signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS), redirect: 'error',
    });
    const body = await response.json();
    const matches = response.status === 200 && body?.ok === true && body.service === 'roadmap-dashboard'
      && isPid(body.pid) && body.port === port && body.schemaVersion === SCHEMA_VERSION;
    return matches ? { kind: 'match', pid: body.pid } : { kind: 'other' };
  } catch (error) {
    const causes = [error, error?.cause, ...(error?.cause?.errors ?? [])];
    return { kind: causes.some((cause) => cause?.code === 'ECONNREFUSED') ? 'refused' : 'other' };
  }
}

function isAlive(ctx, pid) {
  try {
    ctx.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code !== 'ESRCH';
  }
}

async function waitUntil(condition, timeoutMs) {
  for (const deadline = performance.now() + timeoutMs; performance.now() < deadline; await delay(50)) {
    if (condition()) return true;
  }
  return condition();
}

async function startDashboard({ values }, ctx) {
  const files = dashboardFiles(ctx);
  const port = portOption(values.port, '--port') ?? defaultPort(ctx);
  const previous = await readState(files);
  const report = (state, alreadyRunning) => (
    { alreadyRunning, pid: state.pid, port: state.port, url: dashboardUrl(state.port), startedAt: state.startedAt, logFile: state.logFile });

  // A second instance would overwrite the state file and leave the first one unmanaged.
  if (previous && previous.port !== port) {
    const health = await readHealth(ctx, previous.port);
    if (health.kind === 'match' && health.pid === previous.pid) {
      ctx.warn(`the dashboard already runs on port ${previous.port}; stop it first to change the port`);
      return report(previous, true);
    }
  }

  const health = await readHealth(ctx, port);
  if (health.kind === 'match') {
    const state = previous?.pid === health.pid ? previous
      : { pid: health.pid, port, host: HOST, startedAt: null, logFile: files.log, entry: files.entry };
    await writeState(files, state);
    return report(state, true);
  }
  if (health.kind === 'other') {
    throw new RoadmapError('port_in_use', `Port ${port} is taken by something that is not this dashboard`, { port });
  }
  if (!existsSync(files.entry)) {
    throw new RoadmapError('dashboard_not_installed', `The dashboard server is missing: ${files.entry}`, { entry: files.entry });
  }

  await mkdir(files.directory, { recursive: true, mode: 0o700 });
  const log = await open(files.log, 'a', 0o600);
  let child;
  try {
    child = ctx.spawn(process.execPath, [files.entry, '--port', String(port), '--host', HOST], {
      detached: true, stdio: ['ignore', log.fd, log.fd], cwd: ctx.harnessRoot, env: ctx.env,
    });
  } finally {
    await log.close();
  }
  let ended = null;
  const exited = new Promise((resolve) => {
    child.once('exit', (exitCode, signal) => resolve({ exitCode, signal }));
    child.once('error', (error) => resolve({ exitCode: null, signal: null, error: error.message }));
  }).then((outcome) => { ended = outcome; });

  const deadline = performance.now() + ctx.timeouts.startMs;
  while (!ended && performance.now() < deadline) {
    const answer = await Promise.race([readHealth(ctx, port), exited]);
    if (answer?.kind === 'match') {
      const state = {
        pid: answer.pid, port, host: HOST, startedAt: ctx.now().toISOString(), logFile: files.log, entry: files.entry,
      };
      await writeState(files, state);
      child.unref();
      return report(state, answer.pid !== child.pid);
    }
    await Promise.race([delay(POLL_MS), exited]);
  }

  const outcome = ended;
  if (!outcome) {
    child.kill('SIGTERM');
    if (!await waitUntil(() => ended !== null, 2000)) child.kill('SIGKILL');
  }
  throw new RoadmapError('dashboard_start_failed',
    `${outcome ? 'The dashboard exited before it was ready' : 'The dashboard did not become ready in time'}; see ${files.log}`,
    { logFile: files.log, ...(outcome ?? { timedOut: true }) });
}

async function stopDashboard(_args, ctx) {
  const files = dashboardFiles(ctx);
  const state = await readState(files);
  if (!state) return { running: false, stopped: false, pid: null, port: null };
  const { pid, port } = state;
  if (!isAlive(ctx, pid)) {
    await rm(files.state, { force: true });
    return { running: false, stopped: false, pid, port };
  }
  const health = await readHealth(ctx, port);
  if (health.kind !== 'match' || health.pid !== pid) {
    throw new RoadmapError('dashboard_pid_mismatch',
      `Process ${pid} is running, but port ${port} does not confirm it is the dashboard; nothing was stopped`,
      { pid, port, stateFile: files.state });
  }
  const signal = (name) => {
    try {
      ctx.kill(pid, name);
    } catch (error) {
      if (error.code !== 'ESRCH') throw error;
    }
  };
  signal('SIGTERM');
  if (!await waitUntil(() => !isAlive(ctx, pid), ctx.timeouts.stopMs)) {
    signal('SIGKILL');
    await waitUntil(() => !isAlive(ctx, pid), 1000);
  }
  await rm(files.state, { force: true });
  return { running: false, stopped: true, pid, port };
}

async function readDashboardStatus({ values }, ctx) {
  const state = await readState(dashboardFiles(ctx));
  const port = portOption(values.port, '--port') ?? state?.port ?? defaultPort(ctx);
  const health = await readHealth(ctx, port);
  const healthy = health.kind === 'match';
  const alive = state?.port === port && isAlive(ctx, state.pid);
  const pid = healthy ? health.pid : alive ? state.pid : null;
  return {
    running: healthy || alive,
    healthy,
    pid,
    port,
    url: dashboardUrl(port),
    startedAt: pid !== null && state?.pid === pid ? state.startedAt : null,
  };
}

async function openDashboard(args, ctx) {
  const current = await readDashboardStatus(args, ctx);
  const { url, port } = current.healthy ? current : await startDashboard(args, ctx);
  await ctx.openUrl(url);
  return { opened: true, url, port };
}

// ---------------------------------------------------------------------------------------------
// Setup: bot apply, install
// ---------------------------------------------------------------------------------------------

async function readIfPresent(file) {
  try {
    return await readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

/** Backup name for this second that does not overwrite an earlier backup. */
function backupName(file, now) {
  const base = `${file}.bak.${now.toISOString().replace(/\D/g, '').slice(0, 14)}`;
  let name = base;
  for (let i = 1; existsSync(name); i += 1) name = `${base}-${i}`;
  return name;
}

async function applyBot({ values, positionals }, ctx) {
  if (positionals.length !== 1) throw usageError('bot apply needs one bot name');
  const [name] = positionals;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) throw invalidArgument(`invalid bot name ${JSON.stringify(name)}`);
  const { agent, model } = ORCHESTRATOR;
  const effort = values.effort ?? ORCHESTRATOR.effort;
  const allowed = [...new Set(Object.values(POLICY.orchestrator.efforts))];
  if (!allowed.includes(effort)) {
    throw invalidArgument(`the orchestrator (${model}) does not run with effort "${effort}"; allowed: ${allowed.join(', ')}`);
  }

  const bots = await ctx.orca().listBots();
  if (!bots.some((bot) => (bot.name ?? bot.id) === name)) {
    throw new RoadmapError('bot_not_found', `Orca has no bot named "${name}". Create the bot in Orca first, then run this again`);
  }
  const source = path.resolve(values['soul-path'] ?? path.join(ctx.harnessRoot, 'bot', 'SOUL.md'));
  const soul = await readIfPresent(source);
  if (soul === null) throw new RoadmapError('soul_not_found', `SOUL file not found: ${source}`);

  const soulPath = path.join(ctx.env.ORCA_BOTS_DIR || path.join(ctx.homedir(), '.orca', 'bots'), name, 'SOUL.md');
  const existing = await readIfPresent(soulPath);
  const soulChanged = existing === null || !existing.equals(soul);
  const backupPath = soulChanged && existing !== null ? backupName(soulPath, ctx.now()) : null;
  const dryRun = values['dry-run'] === true;
  if (!dryRun) {
    if (soulChanged) {
      await mkdir(path.dirname(soulPath), { recursive: true });
      if (backupPath) await copyFile(soulPath, backupPath);
      await writeAtomic(soulPath, soul, existing === null ? 0o644 : (await stat(soulPath)).mode & 0o777);
    }
    await ctx.orca().setBot(name, { agent, model, effort });
  }
  return { bot: name, soulPath, soulChanged, backupPath, model: { agent, model, effort }, dryRun };
}

/** Where the link for one command goes and whether it has to change. Throws when something else is in its place. */
async function inspectLink(name, directory, ctx) {
  const link = path.join(directory, name);
  const target = await realpath(path.join(ctx.harnessRoot, 'bin', `${name}.mjs`));
  const existing = await lstat(link).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (existing && !existing.isSymbolicLink()) {
    throw new RoadmapError('install_conflict', `${link} exists and is not a symlink; it was left alone`, { path: link });
  }
  const current = existing ? await realpath(link).catch(() => null) : null;
  return { path: link, target, changed: current !== target };
}

async function writeLink({ path: link, target }) {
  await mkdir(path.dirname(link), { recursive: true });
  const temporary = `${link}.${process.pid}.tmp`;
  try {
    await symlink(target, temporary);
    await rename(temporary, link);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function install({ values }, ctx) {
  const directory = path.resolve(values['bin-dir'] ?? path.join(ctx.homedir(), '.local', 'bin'));
  // Every place is checked before the first write, so a conflict never leaves only some commands installed.
  const roadmapCtl = await inspectLink('roadmap-ctl', directory, ctx);
  const skillsCtl = await inspectLink('skills-ctl', directory, ctx);
  const slotLock = await inspectLink('slot-lock', directory, ctx);
  const snapCtl = await inspectLink('snap-ctl', directory, ctx);
  for (const link of [roadmapCtl, skillsCtl, slotLock, snapCtl]) if (link.changed) await writeLink(link);
  if (!(ctx.env.PATH ?? '').split(path.delimiter).includes(directory)) ctx.warn(`${directory} is not on PATH`);
  return { ...roadmapCtl, skillsCtl, slotLock, snapCtl };
}

// ---------------------------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------------------------

const text = { type: 'string' };
const many = { type: 'string', multiple: true };
const flag = { type: 'boolean' };
const formatFields = (result) => Object.entries(result)
  .map(([key, value]) => clean(`${key}: ${value !== null && typeof value === 'object' ? JSON.stringify(value) : value}`)).join('\n');
const formatIssue = ({ identifier, url }) => clean(`${identifier} ${url ?? ''}`.trim());
const formatChanged = ({ changed }) => (changed ? 'changed' : 'unchanged');
const dependencyOptions = { ...WORKSPACE, 'blocked-by': text, blocks: text, related: text, soft: text };

/** options, run(args, ctx) -> result, format(result) -> text. `positionals` marks commands that take any. */
const COMMANDS = {
  status: { options: { ...SCOPE, 'no-orca': flag, refresh: flag }, run: ({ values }, ctx) => readSnapshot(values, ctx), format: formatStatus },
  ready: {
    options: { ...SCOPE, refresh: flag }, run: async ({ values }, ctx) => toReadyReport(await readSnapshot(values, ctx)), format: formatReady,
  },
  loop: { options: WORKSPACE, positionals: true, run: readIssueLoop, format: formatLoop },
  'pr check': {
    options: { title: text, 'body-file': text, base: text, head: text }, positionals: true, run: checkPullRequest,
    format: ({ head, commits }) => `ok: ${commits} commit(s) up to ${head}`,
  },
  'roadmap create': {
    options: { ...WORKSPACE, title: text, team: text, lanes: text, repo: text, summary: text },
    run: createRoadmap,
    format: formatIssue,
  },
  'issue create': {
    options: {
      ...WORKSPACE, parent: text, title: text, lane: text, code: text, complexity: text, domain: text, summary: text,
      phase: text, tentative: flag, 'blocked-by': many, blocks: many, 'soft-dep': many, state: text, 'body-file': text,
    },
    run: createIssue,
    format: formatIssue,
  },
  'meta set': {
    options: { ...WORKSPACE, unset: many }, positionals: true, run: setMeta,
    format: ({ identifier, changed }) => `${identifier} ${formatChanged({ changed })}`,
  },
  'dep add': { options: { ...dependencyOptions, force: flag }, positionals: true, run: addDependency, format: formatChanged },
  'dep rm': { options: dependencyOptions, positionals: true, run: removeDependency, format: formatChanged },
  'dashboard start': { options: { port: text }, run: startDashboard, format: formatFields },
  'dashboard stop': { options: { port: text }, run: stopDashboard, format: formatFields },
  'dashboard status': { options: { port: text }, run: readDashboardStatus, format: formatFields },
  'dashboard open': { options: { port: text }, run: openDashboard, format: formatFields },
  'bot apply': {
    options: { 'soul-path': text, effort: text, 'dry-run': flag }, positionals: true, run: applyBot, format: formatFields,
  },
  install: { options: { 'bin-dir': text }, run: install, format: formatFields },
};

async function runCommand(argv, ctx) {
  if (argv.includes('--help') || argv[0] === '-h') return { result: { usage: USAGE }, output: USAGE };
  if (argv[0] === '--version') {
    const { version } = JSON.parse(await readFile(path.join(HARNESS_ROOT, 'package.json'), 'utf8'));
    return { result: { version }, output: version };
  }
  const words = [1, 2].find((count) => Object.hasOwn(COMMANDS, argv.slice(0, count).join(' ')));
  if (!words) {
    const given = argv.filter((arg) => !arg.startsWith('-')).slice(0, 2).join(' ');
    throw usageError(given ? `unknown command: ${given}` : 'a command is required; see --help');
  }
  const command = COMMANDS[argv.slice(0, words).join(' ')];
  let args;
  try {
    args = parseArgs({
      args: argv.slice(words), options: { ...command.options, json: flag }, allowPositionals: command.positionals === true, strict: true,
    });
  } catch (error) {
    throw usageError(error.message);
  }
  const result = await command.run(args, ctx);
  return { result, output: command.format(result) };
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

function openUrl(url) {
  const opener = spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' });
  return new Promise((resolve, reject) => {
    opener.once('error', reject);
    opener.once('spawn', () => {
      opener.unref();
      resolve();
    });
  });
}

function exitCodeOf(code) {
  if (USAGE_CODES.has(code)) return 2;
  return REFUSED_CODES.has(code) ? 3 : 1;
}

/** Runs one command and returns its exit code. Everything it touches can be replaced through `deps`. */
export async function main(argv, deps = {}) {
  const env = deps.env ?? process.env;
  const stdout = deps.stdout ?? process.stdout;
  const stderr = deps.stderr ?? process.stderr;
  let client = deps.orca;
  const ctx = {
    env,
    orca: () => (client ??= createOrcaClient({ env })),
    mutations: deps.mutations ?? mutationsModule,
    now: deps.now ?? (() => new Date()),
    spawn: deps.spawn ?? spawn,
    execFile: deps.execFile ?? execFile,
    fetch: deps.fetch ?? fetch,
    kill: deps.kill ?? ((pid, signal) => process.kill(pid, signal)),
    openUrl: deps.openUrl ?? openUrl,
    homedir: deps.homedir ?? os.homedir,
    readStdin: deps.readStdin ?? readStdin,
    harnessRoot: deps.harnessRoot ?? HARNESS_ROOT,
    timeouts: { ...DASHBOARD_TIMEOUTS, ...deps.timeouts },
    warn: (message) => stderr.write(`roadmap-ctl: ${clean(message)}\n`),
  };
  const json = argv.includes('--json');
  try {
    const { result, output } = await runCommand(argv, ctx);
    stdout.write(`${json ? JSON.stringify({ ok: true, result }) : output}\n`);
    return 0;
  } catch (error) {
    // Codes such as ENOENT belong to unexpected failures, not to this CLI's vocabulary.
    const code = ['RoadmapError', 'OrcaError'].includes(error.name) ? error.code : 'internal';
    if (json) {
      const data = error.data === undefined ? {} : { data: error.data };
      stdout.write(`${JSON.stringify({ ok: false, error: { code, message: error.message, ...data } })}\n`);
    }
    ctx.warn(`${error.message} [${code}]`);
    return exitCodeOf(error.name === 'OrcaError' ? null : code);
  }
}

if (import.meta.main) {
  // A closed pipe (`roadmap-ctl status | head`) is not an error.
  process.stdout.on('error', (error) => { if (error.code !== 'EPIPE') throw error; });
  process.exitCode = await main(process.argv.slice(2));
}
