// The real server.mjs as a process, and its shutdown. ORCA_CLI_COMMAND points nowhere, so nothing
// here can reach Orca or Linear.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http, { createServer } from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { DASHBOARD_TIMEOUTS } from '../bin/roadmap-ctl.mjs';
import { FLUSH_MS, GRACE_MS, createDashboardServer, parseOptions, shutdown } from '../dashboard/server.mjs';
import { runCli } from '../test-support/cli.mjs';
import { callsOf, createFakeOrca, loadDemo } from '../test-support/demo.mjs';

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
  assert.equal((await response).status, 503);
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
  assert.equal((await response).status, 503);
  assert.ok(GRACE_MS + FLUSH_MS < DASHBOARD_TIMEOUTS.stopMs);
});

test('shutdown answers every waiting request with 503', async (t) => {
  const reached = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const orca = createFakeOrca(loadDemo(), {
    saveIssue: async (args, method) => { reached.resolve(); await gate.promise; return method(args); },
    listTeams: async (args, method) => { await gate.promise; return method(args); },
  });
  const logs = [];
  const server = createDashboardServer({ orca, env: {}, log: (line) => logs.push(line) });
  const port = await listen(server);
  const agent = new http.Agent({ keepAlive: true });
  t.after(() => { gate.resolve(); agent.destroy(); server.closeAllConnections(); });
  const request = async (method, target, body) => {
    const outgoing = http.request({ host: '127.0.0.1', port, method, path: target, agent, headers: body ? { 'Content-Type': 'application/json' } : {} });
    outgoing.end(body && JSON.stringify(body));
    const [response] = await once(outgoing, 'response');
    const text = await response.setEncoding('utf8').reduce((all, chunk) => all + chunk, '');
    return { reused: outgoing.reusedSocket, status: response.statusCode, headers: response.headers, text };
  };

  assert.equal((await request('GET', '/api/health')).status, 200);
  const running = request('PATCH', '/api/issues/DEMO-4/meta', { meta: { code: 'X1' } });
  await reached.promise;
  const others = [
    request('POST', '/api/issues', { parent: 'DEMO-2', title: 'Queued' }), request('GET', '/api/overview'), request('HEAD', '/api/overview'),
  ];
  await delay(100); // until all of them wait
  await shutdown(server, { graceMs: 50 });

  const answers = await Promise.all([running, ...others]);
  assert.equal(answers[0].reused, true);
  for (const { status, headers } of answers) {
    assert.deepEqual([status, headers.connection, headers['retry-after']], [503, 'close', undefined]);
    for (const name of ['cache-control', 'x-content-type-options', 'referrer-policy', 'cross-origin-resource-policy', 'content-security-policy']) {
      assert.ok(headers[name], name);
    }
  }
  const bodies = answers.map(({ text }) => text);
  assert.equal(bodies.pop(), ''); // HEAD
  for (const text of bodies) {
    const { ok, error } = JSON.parse(text);
    assert.deepEqual([ok, error.code], [false, 'shutting_down']);
  }

  // The handlers go on. A second answer would be an unhandled rejection, which fails this test.
  gate.resolve();
  await delay(100);
  assert.equal(callsOf(orca, 'saveIssue').length, 1); // the queued write never starts
  assert.deepEqual(logs.toSorted(), [
    'GET "/api/overview" 503 shutting_down', 'HEAD "/api/overview" 503 shutting_down',
    'PATCH "/api/issues/DEMO-4/meta" 503 shutting_down', 'POST "/api/issues" 503 shutting_down',
  ]);
});

test('a request that arrives after the grace period is refused', async (t) => {
  const orca = createFakeOrca(loadDemo());
  const server = createDashboardServer({ orca, env: {}, log: () => {} });
  const port = await listen(server);
  t.after(() => server.closeAllConnections());
  const connect = async (text) => {
    const socket = net.connect(port, '127.0.0.1').on('error', () => {});
    t.after(() => socket.destroy());
    await once(socket, 'connect');
    socket.write(text);
    return socket;
  };
  await connect('GET /api/he'); // never goes on, so this connection never becomes idle
  const late = [
    await connect(`POST /api/issues HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`),
    await connect(`GET /api/snapshot?parent=DEMO-2 HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n`),
  ];
  const answers = late.map((socket) => socket.setEncoding('utf8').reduce((all, chunk) => all + chunk, ''));
  await delay(50);

  const started = performance.now();
  const stopping = shutdown(server, { graceMs: 100 });
  await delay(200);
  const body = '{"parent":"DEMO-2","title":"Late"}';
  late[0].write(`Content-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`);
  late[1].write('\r\n');
  await stopping;
  assert.ok(performance.now() - started < 1000);
  for (const answer of await Promise.all(answers)) assert.match(answer, /^HTTP\/1\.1 503 .*"code":"shutting_down"/s);
  assert.deepEqual(orca.calls, []); // neither of them was handled
});
