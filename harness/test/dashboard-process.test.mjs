// The real server.mjs as a process, and its shutdown. ORCA_CLI_COMMAND points nowhere, so nothing
// here can reach Orca or Linear.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http, { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DASHBOARD_TIMEOUTS } from '../bin/roadmap-ctl.mjs';
import { createDashboardServer, parseOptions, shutdown } from '../dashboard/server.mjs';
import { runCli } from '../test-support/cli.mjs';
import { createFakeOrca, loadDemo } from '../test-support/demo.mjs';

const ENTRY = path.join(import.meta.dirname, '..', 'dashboard', 'server.mjs');
const ENV = { PATH: process.env.PATH, ORCA_CLI_COMMAND: path.join(import.meta.dirname, 'no-such-orca') };

/** Starts node and collects its output. `exit` resolves to the exit code. */
function run(t, args) {
  const child = spawn(process.execPath, args, { env: ENV });
  t.after(() => child.kill('SIGKILL'));
  const output = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', (chunk) => { output[name] += chunk; });
  return { child, output, exit: once(child, 'close').then(([code]) => code) };
}

const listen = async (server) => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
};

test('roadmap-ctl starts, finds and stops the real server', async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'dashboard-process-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const probe = createServer();
  const port = String(await listen(probe));
  await new Promise((resolve) => { probe.close(resolve); });
  const ctl = async (command, ...options) => {
    const { code, json, stderr } = await runCli(['dashboard', command, ...options, '--json'], { env: { ...ENV, ROADMAP_HARNESS_STATE_DIR: directory } });
    assert.equal(code, 0, stderr);
    return json.result;
  };

  const started = await ctl('start', '--port', port);
  t.after(() => { try { process.kill(started.pid, 'SIGKILL'); } catch { /* already gone */ } });
  assert.equal(started.alreadyRunning, false);
  const status = await ctl('status');
  assert.deepEqual([status.healthy, status.pid, status.port], [true, started.pid, Number(port)]);
  assert.equal((await ctl('start', '--port', port)).alreadyRunning, true);

  const snapshot = await fetch(`${started.url}api/snapshot?parent=DEMO-1`);
  assert.deepEqual([snapshot.status, (await snapshot.json()).error.code], [503, 'orca_not_found']);

  assert.equal((await ctl('stop')).stopped, true);
  assert.throws(() => process.kill(started.pid, 0), { code: 'ESRCH' });
  assert.equal(existsSync(path.join(directory, 'dashboard.json')), false);
});

test('the port comes from --port, the environment or the default', () => {
  assert.deepEqual(parseOptions([], {}), { port: 4321 });
  assert.deepEqual(parseOptions([], { ROADMAP_DASHBOARD_PORT: '' }), { port: 4321 });
  assert.deepEqual(parseOptions([], { ROADMAP_DASHBOARD_PORT: '5000' }), { port: 5000 });
  assert.deepEqual(parseOptions(['--port', '6000', '--host', '127.0.0.1'], { ROADMAP_DASHBOARD_PORT: '5000' }), { port: 6000 });
});

test('wrong arguments end the process with exit code 2', async (t) => {
  for (const args of [['--host', '0.0.0.0'], ['--port', '65536'], ['--port', 'x'], ['--port', '-1'], ['--port', ''], ['--verbose'], ['extra']]) {
    const { output, exit } = run(t, [ENTRY, ...args]);
    assert.equal(await exit, 2, args.join(' '));
    assert.equal(output.stdout, '');
    assert.match(output.stderr, /^roadmap-dashboard: .+\n$/);
  }
});

test('a taken port ends the process with exit code 1', async (t) => {
  const other = createServer();
  t.after(() => other.close());
  const port = await listen(other);
  const { output, exit } = run(t, [ENTRY, '--port', String(port)]);
  assert.equal(await exit, 1);
  assert.match(output.stderr, /^roadmap-dashboard: cannot listen on 127\.0\.0\.1:\d+: .*EADDRINUSE.*\n$/);
});

test('SIGTERM and SIGINT end the process at once when it is idle', async (t) => {
  for (const signal of ['SIGTERM', 'SIGINT']) {
    const { child, output, exit } = run(t, [ENTRY, '--port', '0']);
    await once(child.stdout, 'data');
    const [, port] = /listening on http:\/\/127\.0\.0\.1:(\d+)\//.exec(output.stdout);
    const agent = new http.Agent({ keepAlive: true });
    t.after(() => agent.destroy());
    const [response] = await once(http.get({ host: '127.0.0.1', port, path: '/api/health', agent }), 'response');
    const health = JSON.parse(await response.setEncoding('utf8').reduce((all, chunk) => all + chunk, ''));
    assert.deepEqual([health.pid, health.port], [child.pid, Number(port)]);
    assert.equal(Object.values(agent.freeSockets).length, 1);

    const started = performance.now();
    child.kill(signal);
    assert.equal(await exit, 0, output.stderr);
    assert.ok(performance.now() - started < 1000);
    assert.match(output.stdout, new RegExp(`stopped by ${signal}\n$`));
  }
});

test('importing the server does nothing', async (t) => {
  const script = `await import(${JSON.stringify(ENTRY)});
    console.log(process.listenerCount('SIGTERM'), process.listenerCount('SIGINT'), process.exitCode);`;
  const { output, exit } = run(t, ['--input-type=module', '-e', script]);
  assert.equal(await exit, 0);
  assert.deepEqual(output, { stdout: '0 0 undefined\n', stderr: '' });
});

// --- shutdown ---------------------------------------------------------------------------------

/** A server whose next write waits in saveIssue until `gate` opens. */
async function startWriting(t) {
  const gate = Promise.withResolvers();
  const reached = Promise.withResolvers();
  const demo = loadDemo();
  const orca = createFakeOrca(demo, { saveIssue: async (args, method) => { reached.resolve(); await gate.promise; return method(args); } });
  const server = createDashboardServer({ orca, env: {}, log: () => {} });
  const port = await listen(server);
  assert.equal(server.address().address, '127.0.0.1');
  t.after(() => { gate.resolve(); server.closeAllConnections(); });
  const aborter = new AbortController();
  const response = fetch(`http://127.0.0.1:${port}/api/issues/DEMO-4/meta`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: '{"meta":{"code":"X1"}}', signal: aborter.signal,
  });
  response.catch(() => {});
  await reached.promise;
  const isSaved = () => demo.issues.some(({ description }) => description.includes('code: X1'));
  return { server, port, gate, response, aborter, isSaved };
}

test('shutdown lets a running write finish and answer', async (t) => {
  const { server, port, gate, response } = await startWriting(t);
  const stopping = shutdown(server);
  assert.equal(shutdown(server), stopping);
  await assert.rejects(fetch(`http://127.0.0.1:${port}/api/health`));
  gate.resolve();
  const answer = await response;
  assert.deepEqual([answer.status, (await answer.json()).result.changed], [200, true]);
  const started = performance.now();
  await stopping;
  assert.ok(performance.now() - started < 1000);
});

test('shutdown also waits for a write whose client is gone', async (t) => {
  const { server, gate, aborter, isSaved } = await startWriting(t);
  aborter.abort();
  const stopping = shutdown(server).then(isSaved);
  setTimeout(gate.resolve, 100);
  assert.equal(await stopping, true);
});

test('shutdown cuts off what does not finish', async (t) => {
  const { server, response } = await startWriting(t);
  const started = performance.now();
  await shutdown(server, { graceMs: 200 });
  const elapsed = performance.now() - started;
  assert.ok(elapsed >= 190 && elapsed < 1500, `${elapsed} ms`);
  await assert.rejects(response);
});

test('the default grace period fits into the time roadmap-ctl waits', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { server, response } = await startWriting(t);
  let done = false;
  const stopping = shutdown(server).then(() => { done = true; });
  t.mock.timers.tick(3999);
  await new Promise(setImmediate);
  assert.equal(done, false);
  t.mock.timers.tick(1);
  await stopping;
  await assert.rejects(response);
  assert.ok(DASHBOARD_TIMEOUTS.stopMs > 4000);
});
