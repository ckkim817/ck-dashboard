// The only module that starts the Orca CLI. Everything else receives a client object.

import { execFile } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

import { createRelationStore } from './relation-store.mjs';
import { createWriteLock } from './write-lock.mjs';

export const DEFAULT_ORCA_PATH = '/Applications/Orca.app/Contents/Resources/bin/orca';

const RETRYABLE_READ_CODES = new Set(['runtime_unavailable', 'linear_rate_limited']);
const RETRY_DELAYS_MS = [500, 1500];
const MAX_RETRY_AFTER_MS = 10_000;
const RELATION_TYPES = ['blocks', 'blocked-by', 'related', 'duplicate-of'];
const ISSUE_REF_RE = /^(?:[A-Za-z][A-Za-z0-9]*-\d+|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

export class OrcaError extends Error {
  constructor(message, { code, exitCode = null, signal = null, timedOut = false, args = [], stdout = '', stderr = '', data } = {}) {
    super(message);
    this.name = 'OrcaError';
    this.code = code;
    this.exitCode = exitCode;
    this.signal = signal;
    this.timedOut = timedOut;
    this.args = args;
    this.stdout = stdout;
    this.stderr = stderr;
    this.data = data;
  }
}

function isExecutable(file) {
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** ORCA_CLI_COMMAND (one executable path, never shell-split), then the app bundle, then PATH. */
export function resolveOrcaCommand(env = process.env, { exists = isExecutable, platform = process.platform } = {}) {
  if (env.ORCA_CLI_COMMAND) return env.ORCA_CLI_COMMAND;
  if (exists(DEFAULT_ORCA_PATH)) return DEFAULT_ORCA_PATH;
  // On Linux a bare `orca` is usually the GNOME screen reader.
  return platform === 'linux' ? 'orca-ide' : 'orca';
}

// ---------------------------------------------------------------------------------------------
// Arguments. Checked before a process starts, so a bad value can never be read as a flag.
// ---------------------------------------------------------------------------------------------

function invalid(message) {
  return new OrcaError(message, { code: 'orca_invalid_argument' });
}

function issueRef(value, name = 'issue') {
  if (typeof value !== 'string' || !ISSUE_REF_RE.test(value)) {
    throw invalid(`${name} must be an issue key or UUID, got ${JSON.stringify(value)}`);
  }
  return value;
}

function text(value, name) {
  if (typeof value !== 'string' || value.trim() === '') throw invalid(`${name} must be a non-empty string`);
  if (value.startsWith('-')) throw invalid(`${name} must not start with "-"`);
  if (/[\0\r\n]/.test(value)) throw invalid(`${name} must be a single line`);
  return value;
}

function relationType(value) {
  if (!RELATION_TYPES.includes(value)) throw invalid(`relation type must be one of ${RELATION_TYPES.join(', ')}`);
  return value;
}

/** `[flag, value]`, or nothing when the value is not given. */
const option = (flag, value, check = text) => (
  value === undefined || value === null ? [] : [flag, check(value, flag)]
);
const toggle = (flag, enabled) => (enabled ? [flag] : []);

// ---------------------------------------------------------------------------------------------
// Process
// ---------------------------------------------------------------------------------------------

function parseEnvelope(stdout) {
  try {
    const value = JSON.parse(stdout);
    return value !== null && typeof value === 'object' && typeof value.ok === 'boolean' ? value : null;
  } catch {
    return null;
  }
}

/** Maps one finished process to its `result` or to an OrcaError. */
function settle({ error, stdout, stderr, args, command, timeoutMs }) {
  const details = {
    args,
    stderr,
    stdout: stdout.slice(0, 500),
    exitCode: typeof error?.code === 'number' ? error.code : error ? null : 0,
    signal: error?.signal ?? null,
  };
  const failure = (code, message, extra) => { throw new OrcaError(message, { ...details, code, ...extra }); };

  if (['ENOENT', 'EACCES', 'ENOTDIR'].includes(error?.code)) {
    failure('orca_not_found', `Orca CLI could not be started: ${command} (${error.code})`);
  }
  if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
    failure('orca_exit', 'Orca CLI printed more output than maxBuffer allows');
  }
  if (error?.killed) {
    failure('orca_timeout', `Orca CLI did not answer within ${timeoutMs} ms`, { timedOut: true });
  }

  const envelope = parseEnvelope(stdout);
  if (envelope?.ok === false) {
    const { code = 'orca_exit', message = 'Orca reported an error without a message', data } = envelope.error ?? {};
    failure(code, message, { data });
  }
  if (error) {
    failure('orca_exit', `Orca CLI failed (${error.signal ?? error.code}): ${stderr.trim().slice(0, 500) || 'no output'}`);
  }
  if (!envelope) failure('orca_bad_json', 'Orca CLI did not print a JSON result');
  return envelope.result;
}

/**
 * @param sleep replaces the wait between read retries (tests)
 */
export function createOrcaClient({
  command, env = process.env, timeoutMs = 30_000, maxBuffer = 64 * 1024 * 1024, execFileImpl = execFile, sleep = delay,
  lockWrites = createWriteLock({ env }), relationStore = createRelationStore({ env }),
} = {}) {
  const executable = command ?? resolveOrcaCommand(env);

  const run = (orcaArgs) => new Promise((resolve, reject) => {
    const args = [...orcaArgs, '--json'];
    // SIGKILL: a hung CLI must be gone when the timeout is reported, whatever it does with SIGTERM.
    const options = { shell: false, env, timeout: timeoutMs, maxBuffer, killSignal: 'SIGKILL', encoding: 'utf8' };
    execFileImpl(executable, args, options, (error, stdout, stderr) => {
      try {
        resolve(settle({ error, stdout: stdout ?? '', stderr: stderr ?? '', args, command: executable, timeoutMs }));
      } catch (failure) {
        reject(failure);
      }
    });
  });

  async function read(args) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await run(args);
      } catch (error) {
        if (attempt === RETRY_DELAYS_MS.length || !RETRYABLE_READ_CODES.has(error.code)) throw error;
        const retryAfterMs = Number(error.data?.retryAfter) * 1000;
        await sleep(error.code === 'linear_rate_limited' && retryAfterMs > 0
          ? Math.min(retryAfterMs, MAX_RETRY_AFTER_MS)
          : RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  /** Writes are never retried, except the one replay Orca itself asks for by returning a writeId. */
  async function write(args) {
    try {
      return await run(args);
    } catch (error) {
      const writeId = error.data?.writeId;
      if (error.code !== 'linear_write_unconfirmed' || typeof writeId !== 'string') throw error;
      return run([...args, '--write-id', text(writeId, 'writeId')]);
    }
  }

  /**
   * Before the write, so that nobody uses the old relations while it runs. After it, also when it failed, because
   * Linear may have the change and a read that overlapped it may have seen either state.
   */
  async function writeRelation(args, refs) {
    await relationStore.forget(refs);
    try {
      return await write(args);
    } finally {
      await relationStore.forget(refs);
    }
  }

  /** Bodies go through a private temp file, never through argv. */
  async function writeWithBody(args, body) {
    if (typeof body !== 'string') throw invalid('body must be a string');
    const directory = await mkdtemp(path.join(os.tmpdir(), 'roadmap-ctl-'));
    try {
      const file = path.join(directory, 'body.md');
      await writeFile(file, body, { mode: 0o600, flag: 'wx' });
      return await write([...args, '--body-file', file]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  /** A missing list means the CLI changed shape; reporting it beats showing an empty roadmap. */
  async function readList(args, key) {
    const result = await read(args);
    if (!Array.isArray(result?.[key])) {
      throw new OrcaError(`Orca CLI result has no "${key}" list`, { code: 'orca_bad_json', exitCode: 0, args });
    }
    return key === 'issues' ? result : result[key];
  }

  const inWorkspace = (workspace) => option('--workspace', workspace);

  return {
    lockWrites,
    relationStore,
    async listTeams({ workspace = 'all' } = {}) {
      return readList(['linear', 'team', 'list', ...inWorkspace(workspace)], 'teams');
    },
    async listStates(team, { workspace } = {}) {
      return readList(['linear', 'team', 'states', '--team', text(team, 'team'), ...inWorkspace(workspace)], 'states');
    },
    async listLabels(team, { workspace } = {}) {
      return readList(['linear', 'team', 'labels', '--team', text(team, 'team'), ...inWorkspace(workspace)], 'labels');
    },
    async listProjects({ workspace = 'all', query } = {}) {
      return readList(['linear', 'project', 'list', ...option('--query', query), ...inWorkspace(workspace)], 'projects');
    },
    async listIssues({ team, parentId, project, state, includeArchived, workspace } = {}) {
      const { issues, truncated = false, meta = {} } = await readList(['linear', 'list-issues',
        ...option('--team', team),
        ...option('--parent-id', parentId, issueRef),
        ...option('--project', project),
        ...option('--state', state),
        ...toggle('--include-archived', includeArchived),
        ...inWorkspace(workspace)], 'issues');
      return { issues, truncated, meta };
    },
    async getIssue(id, { workspace, relations, children, comments, attachments } = {}) {
      return read(['linear', 'issue', issueRef(id),
        ...toggle('--relations', relations),
        ...toggle('--children', children),
        ...toggle('--comments', comments),
        ...toggle('--attachments', attachments),
        ...inWorkspace(workspace)]);
    },
    async saveIssue({ id, team, title, body, state, parentId, project, labels = [], workspace } = {}) {
      if (id === undefined && [team, title].some((value) => value === undefined || value === null)) {
        throw invalid('creating an issue requires team and title');
      }
      const args = ['linear', 'save-issue',
        ...(id === undefined ? [] : [issueRef(id)]),
        ...option('--team', team),
        ...option('--title', title),
        ...option('--state', state),
        ...option('--parent-id', parentId, issueRef),
        ...option('--project', project),
        ...labels.flatMap((label) => ['--label', text(label, 'label')]),
        ...inWorkspace(workspace)];
      return body === undefined ? write(args) : writeWithBody(args, body);
    },
    async setStatus(id, stateName, { workspace } = {}) {
      return write(['linear', 'status', 'set', issueRef(id), '--to', text(stateName, 'state'), ...inWorkspace(workspace)]);
    },
    async addRelation(id, relatedId, type, { workspace } = {}) {
      return writeRelation(['linear', 'relation', 'add', issueRef(id), '--related', issueRef(relatedId, 'related issue'),
        '--type', relationType(type), ...inWorkspace(workspace)], [id, relatedId]);
    },
    async removeRelation(id, relatedId, type, { workspace } = {}) {
      return writeRelation(['linear', 'relation', 'remove', issueRef(id), '--related', issueRef(relatedId, 'related issue'),
        '--type', relationType(type), ...inWorkspace(workspace)], [id, relatedId]);
    },
    async addComment(id, body, { replyTo, workspace } = {}) {
      return writeWithBody(['linear', 'comment', 'add', issueRef(id),
        ...option('--reply-to', replyTo), ...inWorkspace(workspace)], body);
    },
    async listWorktrees() {
      return readList(['worktree', 'list'], 'worktrees');
    },
    async listWorkers({ runId } = {}) {
      return readList(['orchestration', 'worker-list', '--environment', 'local', ...option('--run', runId)], 'workers');
    },
    async listRuns() {
      return readList(['orchestration', 'run-list'], 'runs');
    },
    async listTasks(runId) {
      return readList(['orchestration', 'task-list', '--run', text(runId, 'runId')], 'tasks');
    },
    async listRepos() {
      return readList(['repo', 'list'], 'repos');
    },
    async listBots() {
      return readList(['bot', 'list'], 'bots');
    },
    async setBot(name, { agent, model, effort } = {}) {
      return write(['bot', 'set', '--bot', text(name, 'bot'),
        ...option('--agent', agent), ...option('--model', model), ...option('--effort', effort)]);
    },
  };
}
