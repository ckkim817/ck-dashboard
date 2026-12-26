// A lab of its own for every tool, on a free port, so that nobody has to start one first and none is disturbed. And what the
// tools share when they walk through it.

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
/** The parent issue of a real roadmap. Without one, no tool looks at Live. */
export const LIVE = process.env.ROADMAP_PARENT?.trim() || null;

export const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** `work` for every item, at most `size` of them at the same time. */
export async function pooled(size, items, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await work(queue.shift()); }));
}

export async function freePort() {
  const server = createServer();
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  await new Promise((resolve) => { server.close(resolve); });
  return port;
}

const running = new Set();
process.on('exit', () => { for (const child of running) child.kill(); }); // a tool that fails or is stopped leaves nothing behind
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));

/** Another process of this repository. `exit` resolves with its code or its signal, `output()` is what it has said. */
export function run(file, args, env) {
  const child = spawn(process.execPath, [path.join(ROOT, file), ...args], {
    cwd: ROOT, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  running.add(child);
  let said = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { said += chunk; });
  const exit = new Promise((resolve) => { child.once('exit', (code, signal) => resolve(code ?? signal)); });
  exit.then(() => running.delete(child));
  return {
    child, exit, output: () => said,
    stop(signal = 'SIGTERM') {
      child.kill(signal);
      return exit;
    },
  };
}

export async function isUp(url, ms) {
  for (const end = Date.now() + ms; ;) {
    if (await fetch(url).then((response) => response.ok, () => false)) return true;
    if (Date.now() > end) return false;
    await pause(50);
  }
}

/** What `npm run dev` starts, on another port. */
export const runLab = (port, env = {}) => run('node_modules/vite/bin/vite.js', ['--bypass-lock'], { LAB_PORT: String(port), ...env });

/** Starts a lab and waits for it. `env` is added to ours. */
export async function startLab({ env, port = null } = {}) {
  const own = port ?? await freePort();
  const lab = runLab(own, env);
  const origin = `http://127.0.0.1:${own}`;
  const early = lab.exit.then((code) => { throw new Error(`the lab ended with ${code}: ${lab.output()}`); });
  if (!await Promise.race([isUp(`${origin}/lab/config`, 20_000), early])) throw new Error(`the lab did not start: ${lab.output()}`);
  early.catch(() => {}); // from now on its end is nobody's failure
  return { ...lab, origin, port: own };
}

export async function read(origin, route) {
  const answer = await (await fetch(origin + route)).json();
  if (!answer.ok) throw new Error(`${route}: ${JSON.stringify(answer.error)}`);
  return answer.result;
}

/** Every roadmap that a lab can show, by its name in the address: `{ demo, cycle, rich, busy, live? }`. */
export async function readAll(origin) {
  const routes = [
    ['demo', '/api/demo'], ...['cycle', 'rich', 'busy'].map((name) => [name, `/lab/specimen/${name}`]),
    ...(LIVE ? [['live', `/api/snapshot?parent=${LIVE}`]] : []),
  ];
  return Object.fromEntries(await Promise.all(routes.map(async ([name, route]) => [name, await read(origin, route)])));
}
