// What a real browser does when the server restarts during a write. Not part of a normal run:
//   CHROME_HEADLESS_SHELL=<path of chrome-headless-shell> node --test test/dashboard-chromium.test.mjs
// Only chrome-headless-shell is accepted, because it cannot open a window. All data is invented.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

import { createDashboardServer, shutdown } from '../dashboard/server.mjs';
import { createFakeOrca, loadDemo } from '../test-support/demo.mjs';

const { CHROME_HEADLESS_SHELL: shell } = process.env;
const skip = shell ? false : 'set CHROME_HEADLESS_SHELL=<path> to run';

const tempDirectory = () => mkdtempSync(path.join(os.tmpdir(), 'dashboard-chromium-test-'));

/** Starts the browser. Returns a function that evaluates an expression in its page. */
async function openPage(t) {
  assert.match(path.basename(shell), /^chrome-headless-shell/);
  const profile = tempDirectory();
  const browser = spawn(shell, ['--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  const exited = once(browser, 'exit');
  t.after(async () => {
    browser.kill('SIGKILL');
    await exited;
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); // its helper processes end a little later
  });
  let output = '';
  const port = await new Promise((resolve, reject) => {
    exited.then(() => reject(new Error(`The browser ended early: ${output}`)), reject);
    browser.stderr.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      const match = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(output);
      if (match) resolve(match[1]);
    });
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
  const socket = new WebSocket(targets.find(({ type }) => type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  t.after(() => socket.close());
  const waiting = new Map();
  socket.addEventListener('message', ({ data }) => {
    const { id, result } = JSON.parse(data);
    waiting.get(id)?.(result);
  });
  return async (expression) => {
    const id = waiting.size + 1;
    const { promise, resolve } = Promise.withResolvers();
    waiting.set(id, resolve);
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    return (await promise).result.value;
  };
}

test('one POST makes one issue although the server restarts', { skip, timeout: 30_000 }, async (t) => {
  const publicDir = tempDirectory();
  t.after(() => rmSync(publicDir, { recursive: true, force: true }));
  writeFileSync(path.join(publicDir, 'index.html'), '<!doctype html><title>empty</title>');

  const demo = loadDemo();
  const posts = [];
  const known = new WeakSet();
  const reached = Promise.withResolvers();
  const listen = async (name, port, writeMs) => {
    const orca = createFakeOrca(demo, { saveIssue: async (args, method) => { reached.resolve(); await delay(writeMs); return method(args); } });
    const server = createDashboardServer({ publicDir, orca, env: {}, log: () => {} });
    server.prependListener('request', ({ method, socket }) => {
      if (method === 'POST') posts.push({ server: name, reused: known.has(socket) });
      known.add(socket);
    });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => shutdown(server, { graceMs: 0 }));
    return server;
  };

  const evaluate = await openPage(t);
  const first = await listen('first', 0, 700);
  const { port } = first.address();
  await evaluate(`location.href = 'http://127.0.0.1:${port}/'`);
  while (await evaluate('location.port + document.readyState') !== `${port}complete`) await delay(20);

  const answer = evaluate(`fetch('/api/issues', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"parent":"DEMO-2","title":"Once"}',
  }).then(({ status }) => status, ({ name }) => name)`);
  await reached.promise;
  const stopping = shutdown(first, { graceMs: 250 }); // gives the port free at once
  await listen('second', port, 50);
  const status = await answer;
  await stopping;
  await delay(700); // until the write of the first server is done as well

  const made = demo.issues.filter(({ title }) => title === 'Once').length;
  // Without a reused connection the browser would not repeat anything, and this test would prove nothing.
  assert.deepEqual({ status, posts, made }, { status: 503, posts: [{ server: 'first', reused: true }], made: 1 });
});
