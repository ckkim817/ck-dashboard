import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DASHBOARD_TIMEOUTS } from '../bin/roadmap-ctl.mjs';
import { runCli } from '../test-support/cli.mjs';

const PORT = 45321;
const PID = 4_000_000; // above the pid range of macOS and default Linux, and only ever given to fakes

/** A temp harness root and state directory; `installed` puts a server.mjs in place. */
function setup(t, { installed = true, ...deps } = {}) {
  const directory = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'dashboard-test-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const entry = path.join(directory, 'dashboard', 'server.mjs');
  if (installed) {
    mkdirSync(path.dirname(entry));
    copyFileSync(path.join(import.meta.dirname, '..', 'test-support', 'stub-dashboard.mjs'), entry);
  }
  const stateDir = path.join(directory, 'state');
  const stateFile = path.join(stateDir, 'dashboard.json');
  const env = { PATH: process.env.PATH, ROADMAP_HARNESS_STATE_DIR: stateDir, ROADMAP_DASHBOARD_PORT: String(PORT), ...deps.env };
  return {
    entry, stateFile, env,
    run: (command, ...argv) => runCli(['dashboard', command, ...argv, '--json'], { ...deps, env, harnessRoot: directory }),
    readState: () => JSON.parse(readFileSync(stateFile, 'utf8')),
    writeState: (state) => {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(stateFile, JSON.stringify(state));
    },
  };
}

const answer = (body, status = 200) => async () => new Response(JSON.stringify(body), { status });
const handshake = (overrides = {}) => ({ ok: true, service: 'roadmap-dashboard', pid: PID, port: PORT, schemaVersion: 1, ...overrides });
const refuse = async () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }); };
const timeout = async () => { throw new DOMException('The operation timed out', 'TimeoutError'); };

/** fetch that uses the responders in order and repeats the last one. */
const sequence = (...responders) => () => (responders.length > 1 ? responders.shift() : responders[0])();

function fakeSpawn(onSpawn = () => {}) {
  const calls = [];
  const spawn = (command, args, options) => {
    const child = Object.assign(new EventEmitter(), { pid: PID, kill: (signal) => { calls.push(['kill', signal]); child.emit('exit', null, signal); }, unref: () => calls.push(['unref']) });
    calls.push(['spawn', command, args, options]);
    onSpawn(child);
    return child;
  };
  return { spawn, calls };
}

/** kill() for one fake process: records signals and dies on `diesOn`. */
function fakeKill(diesOn = 'SIGTERM', { alive = true } = {}) {
  const signals = [];
  const kill = (pid, signal) => {
    assert.equal(pid, PID);
    if (!alive) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
    if (signal === 0) return;
    signals.push(signal);
    if (signal === diesOn) alive = false;
  };
  return { kill, signals };
}

// --- start ------------------------------------------------------------------------------------

test('start launches the server on a free port and records it', async (t) => {
  const { spawn, calls } = fakeSpawn();
  const { run, readState, stateFile, entry } = setup(t, { spawn, fetch: sequence(refuse, refuse, answer(handshake())) });
  const { code, json: { result } } = await run('start');
  assert.equal(code, 0);
  assert.deepEqual([result.alreadyRunning, result.pid, result.port, result.url], [false, PID, PORT, `http://127.0.0.1:${PORT}/`]);
  const [[, command, args, options]] = calls;
  assert.deepEqual([command, args], [process.execPath, [entry, '--port', String(PORT), '--host', '127.0.0.1']]);
  assert.equal(options.detached, true);
  assert.deepEqual(calls.slice(1), [['unref']]);
  assert.deepEqual(readState(), {
    pid: PID, port: PORT, host: '127.0.0.1', startedAt: '2026-01-20T08:00:00.000Z', logFile: path.join(path.dirname(stateFile), 'dashboard.log'), entry,
  });
  assert.equal(statSync(stateFile).mode & 0o777, 0o600);
});

test('start recognizes a running dashboard', async (t) => {
  const { spawn, calls } = fakeSpawn();
  const { run, readState } = setup(t, { spawn, fetch: answer(handshake()) });
  const { code, json } = await run('start');
  assert.deepEqual([code, json.result.alreadyRunning, json.result.pid], [0, true, PID]);
  assert.deepEqual(calls, []);
  assert.equal(readState().pid, PID);
});

test('start refuses a port that something else uses', async (t) => {
  const others = [answer({ hello: 'world' }), answer(handshake({ service: 'other' })), answer(handshake({ port: 1 })), answer(handshake({ pid: 0 })),
    answer(handshake(), 503), async () => new Response('<html>'), timeout];
  for (const fetch of others) {
    const { spawn, calls } = fakeSpawn();
    const { run, stateFile } = setup(t, { spawn, fetch });
    const { code, json } = await run('start');
    assert.deepEqual([code, json.error.code], [3, 'port_in_use']);
    assert.deepEqual([calls, existsSync(stateFile)], [[], false]);
  }
});

test('start without a server file says so', async (t) => {
  const { run } = setup(t, { installed: false, fetch: refuse });
  const { code, json } = await run('start');
  assert.deepEqual([code, json.error.code], [3, 'dashboard_not_installed']);
});

test('start fails at once when the server exits early', async (t) => {
  const { spawn } = fakeSpawn((child) => setTimeout(() => child.emit('exit', 1, null), 50));
  const { run, stateFile } = setup(t, { spawn, fetch: refuse });
  const started = performance.now();
  const { code, json } = await run('start');
  assert.ok(performance.now() - started < 2000);
  assert.deepEqual([code, json.error.code, json.error.data.exitCode], [1, 'dashboard_start_failed', 1]);
  assert.ok(existsSync(json.error.data.logFile));
  assert.equal(existsSync(stateFile), false);
});

test('start ends a server that never becomes ready', async (t) => {
  const { spawn, calls } = fakeSpawn();
  const { run, stateFile } = setup(t, { spawn, fetch: refuse, timeouts: { startMs: 500 } });
  const { code, json } = await run('start');
  assert.deepEqual([code, json.error.code, json.error.data.timedOut], [1, 'dashboard_start_failed', true]);
  assert.deepEqual(calls.slice(1), [['kill', 'SIGTERM']]);
  assert.equal(existsSync(stateFile), false);
});

test('start does not leave a second dashboard unmanaged', async (t) => {
  const { spawn, calls } = fakeSpawn();
  const { run, writeState, readState } = setup(t, { spawn, fetch: answer(handshake()) });
  const state = { pid: PID, port: PORT, host: '127.0.0.1', startedAt: '2026-01-01T00:00:00.000Z', logFile: 'x', entry: 'y' };
  writeState(state);
  const { json, stderr } = await run('start', '--port', '45999');
  assert.deepEqual([json.result.alreadyRunning, json.result.port], [true, PORT]);
  assert.match(stderr, /already runs on port 45321/);
  assert.deepEqual([calls, readState()], [[], state]);
});

// --- stop -------------------------------------------------------------------------------------

test('stop without a dashboard is fine', async (t) => {
  const { run } = setup(t, { fetch: refuse });
  const { code, json } = await run('stop');
  assert.deepEqual([code, json.result.running, json.result.stopped], [0, false, false]);
});

test('stop clears the state of a dead process without a signal', async (t) => {
  const { kill, signals } = fakeKill(null, { alive: false });
  const { run, writeState, stateFile } = setup(t, { kill, fetch: refuse });
  writeState({ pid: PID, port: PORT });
  const { code, json } = await run('stop');
  assert.deepEqual([code, json.result.running, signals, existsSync(stateFile)], [0, false, [], false]);
});

test('stop signals only a process that the health check confirms', async (t) => {
  const { kill, signals } = fakeKill();
  const { run, writeState, stateFile } = setup(t, { kill, fetch: answer(handshake()) });
  writeState({ pid: PID, port: PORT });
  const { code, json } = await run('stop');
  assert.deepEqual([code, json.result.stopped, signals, existsSync(stateFile)], [0, true, ['SIGTERM'], false]);

  for (const fetch of [answer(handshake({ pid: PID + 1 })), answer({ other: true }), timeout, refuse]) {
    const unconfirmed = fakeKill();
    const other = setup(t, { kill: unconfirmed.kill, fetch });
    other.writeState({ pid: PID, port: PORT });
    const refused = await other.run('stop');
    assert.deepEqual([refused.code, refused.json.error.code], [3, 'dashboard_pid_mismatch']);
    assert.deepEqual(unconfirmed.signals, []);
    assert.deepEqual(other.readState(), { pid: PID, port: PORT });
  }
});

test('stop escalates to SIGKILL when SIGTERM is ignored', async (t) => {
  const { kill, signals } = fakeKill('SIGKILL');
  const { run, writeState } = setup(t, { kill, fetch: answer(handshake()), timeouts: { stopMs: 300 } });
  writeState({ pid: PID, port: PORT });
  const started = performance.now();
  assert.equal((await run('stop')).code, 0);
  assert.ok(performance.now() - started >= 300);
  assert.deepEqual(signals, ['SIGTERM', 'SIGKILL']);
  assert.deepEqual(DASHBOARD_TIMEOUTS, { startMs: 10_000, stopMs: 5000 });
});

test('a state file with a pid that addresses a process group is ignored', async (t) => {
  for (const pid of [0, -1, 1, '12', null]) {
    const { run, writeState } = setup(t, { kill: () => assert.fail('kill must not be called'), fetch: refuse });
    writeState({ pid, port: PORT });
    assert.equal((await run('stop')).code, 0);
  }
});

// --- status and open --------------------------------------------------------------------------

test('status always answers with six fields', async (t) => {
  const statusOf = async (deps, state) => {
    const { run, writeState } = setup(t, deps);
    if (state) writeState(state);
    const { code, json } = await run('status');
    assert.equal(code, 0);
    assert.deepEqual(Object.keys(json.result), ['running', 'healthy', 'pid', 'port', 'url', 'startedAt']);
    return Object.values(json.result);
  };
  const url = `http://127.0.0.1:${PORT}/`;
  const state = { pid: PID, port: PORT, startedAt: 'then' };
  assert.deepEqual(await statusOf({ fetch: refuse }), [false, false, null, PORT, url, null]);
  assert.deepEqual(await statusOf({ fetch: answer(handshake()) }, state), [true, true, PID, PORT, url, 'then']);
  assert.deepEqual(await statusOf({ fetch: answer(handshake()) }), [true, true, PID, PORT, url, null]);
  assert.deepEqual(await statusOf({ fetch: timeout, kill: fakeKill().kill }, state), [true, false, PID, PORT, url, 'then']);
  assert.deepEqual(await statusOf({ fetch: refuse, kill: fakeKill(null, { alive: false }).kill }, state), [false, false, null, PORT, url, null]);
});

test('open starts the dashboard when needed, then opens its page', async (t) => {
  const opened = [];
  const openUrl = async (url) => { opened.push(url); };
  const running = setup(t, { openUrl, fetch: answer(handshake()) });
  assert.equal((await running.run('open')).code, 0);

  const { spawn, calls } = fakeSpawn();
  const stopped = setup(t, { openUrl, spawn, fetch: sequence(refuse, refuse, answer(handshake())) });
  assert.equal((await stopped.run('open')).code, 0);
  assert.equal(calls[0][0], 'spawn');
  assert.deepEqual(opened, [`http://127.0.0.1:${PORT}/`, `http://127.0.0.1:${PORT}/`]);
});

// --- real processes ---------------------------------------------------------------------------

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  await new Promise((resolve) => { server.close(resolve); });
  return String(port);
}

test('a real server starts, answers and stops', async (t) => {
  const { run, stateFile } = setup(t);
  const port = await freePort();
  const started = await run('start', '--port', port);
  assert.equal(started.code, 0, started.stderr);
  const { pid } = started.json.result;
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ } });

  const status = await run('status', '--port', port);
  assert.deepEqual([status.json.result.healthy, status.json.result.pid], [true, pid]);
  assert.equal((await run('start', '--port', port)).json.result.alreadyRunning, true);

  const stopped = await run('stop');
  assert.deepEqual([stopped.code, stopped.json.result.stopped], [0, true]);
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  assert.equal(existsSync(stateFile), false);
});

test('a real server that crashes leaves its reason in the log', async (t) => {
  const { run } = setup(t, { env: { STUB_DASHBOARD: 'crash' } });
  const started = performance.now();
  const { code, json } = await run('start', '--port', await freePort());
  assert.ok(performance.now() - started < 2000);
  assert.deepEqual([code, json.error.code, json.error.data.exitCode], [1, 'dashboard_start_failed', 9]);
  assert.match(readFileSync(json.error.data.logFile, 'utf8'), /refusing to start/);
});
