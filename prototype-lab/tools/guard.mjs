// npm run guard: does the lab server keep its border, and does it leave nothing behind? Forged requests, a real page of another
// origin, signals, a dashboard that dies, and everything that can decide which roadmap Live shows. Takes free ports only.
// `npm run guard -- border` looks at one part.

import { execFileSync } from 'node:child_process';
import http from 'node:http';

import { openChrome } from './browser.mjs';
import { freePort, isUp, run, runLab, startLab } from './lab.mjs';

const NOBODY = { ROADMAP_API: 'http://127.0.0.1:9', ROADMAP_PARENT: '' }; // no dashboard runs there, so the lab opens its own
const LINK = { 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' };
const HEADERS = {
  'x-content-type-options': /^nosniff$/, 'referrer-policy': /^no-referrer$/, 'cross-origin-resource-policy': /^same-origin$/,
  'content-security-policy': /^default-src 'none'; (?!.*unsafe)/,
};
const only = process.argv.slice(2);

let [count, failed] = [0, 0];
const say = (ok, name, seen = '') => {
  count += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${seen ? `: ${seen}` : ''}`);
};

/** One request with exactly these headers. */
const ask = (port, path, headers = {}, method = 'GET') => new Promise((resolve, reject) => {
  const options = { host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers }, setHost: false };
  const request = http.request(options, (response) => {
    let body = '';
    response.setEncoding('utf8').on('data', (chunk) => { body += chunk; });
    response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
  });
  request.on('error', reject).end();
});
const issuesOf = async (port) => {
  const { status, body } = await ask(port, '/api/demo');
  return status === 200 && JSON.parse(body).ok ? JSON.parse(body).result.issues.length : status;
};
const lsof = (...args) => {
  try {
    return execFileSync('lsof', ['-nP', ...args], { encoding: 'utf8' }).split('\n').filter(Boolean);
  } catch {
    return []; // it ends with 1 when it finds nothing
  }
};
/** Every address a process listens on. */
const portsOf = ({ child }) => lsof('-a', '-p', String(child.pid), '-iTCP', '-sTCP:LISTEN', '-Fn')
  .filter((line) => line[0] === 'n').map((line) => line.slice(1));
const isTaken = (address) => lsof(`-iTCP@${address}`, '-sTCP:LISTEN', '-t').length > 0;
/** How a lab ends that must not start. One that does start is stopped, or we would wait for its end forever. */
const endOf = async (lab) => {
  const late = setTimeout(() => lab.stop(), 10_000);
  const code = await lab.exit;
  clearTimeout(late);
  return code;
};
async function startDashboard(scope = '') {
  const port = await freePort();
  const dashboard = run('../harness/dashboard/server.mjs', ['--port', String(port)], { ROADMAP_PARENT: scope });
  const origin = `http://127.0.0.1:${port}`;
  if (!await isUp(`${origin}/api/health`, 15_000)) throw new Error(`the dashboard did not start: ${dashboard.output()}`);
  return { ...dashboard, origin };
}

const PARTS = {
  // ---- A3: one port on this machine only, and no other one when it is taken
  async start() {
    const lab = await startLab({ env: NOBODY });
    const addresses = portsOf(lab);
    say(addresses.length === 2 && addresses.every((address) => address.startsWith('127.0.0.1:')),
      'A3 listens on this machine only', addresses.join(', '));
    const second = runLab(lab.port, NOBODY);
    const code = await endOf(second);
    say(code === 1 && second.output().includes(`Port ${lab.port} is already in use`), 'A3 a port that is taken ends the start', `exit ${code}`);
    await lab.stop();
    for (const [name, env, reason] of [
      ['A11 a key of the wrong shape', { ...NOBODY, ROADMAP_PARENT: 'not a key' }, /ROADMAP_PARENT must be an issue key/],
      ['A9 data from another machine', { ...NOBODY, ROADMAP_API: 'http://example.com' }, /ROADMAP_API must be http/],
    ]) {
      const wrong = runLab(await freePort(), env);
      const end = await endOf(wrong);
      say(end === 1 && reason.test(wrong.output()), `${name} ends the start`, `exit ${end}`);
    }
  },

  // ---- A4: three routes, read only
  async data() {
    const dashboard = await startDashboard();
    const labs = await Promise.all([startLab({ env: NOBODY }), startLab({ env: { ...NOBODY, ROADMAP_API: dashboard.origin } })]);
    const seen = await Promise.all(labs.map(({ port }) => issuesOf(port)));
    say(seen.every((issues) => issues > 5), 'A4 the demo, without and with a running dashboard', `${seen.join(' and ')} issues`);
    say(portsOf(labs[1]).length === 1, 'A4 a dashboard that runs already is used');
    const [{ port }] = labs;
    const first = await ask(port, '/api/demo');
    const again = await ask(port, '/api/demo', { 'If-None-Match': first.headers.etag });
    say(again.status === 304 && first.headers['cache-control'] === 'no-store', 'A4 an ETag passes both ways',
      `${again.status}, ${first.headers['cache-control']}`);
    await Promise.all([...labs, dashboard].map((one) => one.stop()));
  },

  // ---- A9: the border, with forged headers and with a real page of another origin
  async border() {
    const lab = await startLab({ env: { ...NOBODY, ROADMAP_PARENT: 'DEMO-1' } });
    const { port } = lab;
    const own = `127.0.0.1:${port}`;
    const cross = { 'Sec-Fetch-Site': 'cross-site' };
    for (const [name, path, headers, method, status, code] of [
      ['a local client without any of these headers', '/api/demo', {}, 'GET', 200],
      ['the own page', '/api/demo', { 'Sec-Fetch-Site': 'same-origin' }, 'GET', 200],
      ['the own page as localhost', '/api/demo', { Host: `localhost:${port}`, 'Sec-Fetch-Site': 'same-origin' }, 'GET', 200],
      ['a module, asked for by the own page', '/src/model/state.mjs', { Origin: `http://${own}`, 'Sec-Fetch-Site': 'same-origin' }, 'GET', 200],
      ['the origin of another local port', '/api/demo', { Origin: 'http://127.0.0.1:5173' }, 'GET', 403, 'forbidden_origin'],
      ['the origin localhost', '/api/snapshot?parent=DEMO-1', { Origin: 'http://localhost:3000' }, 'GET', 403, 'forbidden_origin'],
      ['the origin null of a sandbox', '/api/demo', { Origin: 'null' }, 'GET', 403, 'forbidden_origin'],
      ['another site', '/api/demo', cross, 'GET', 403, 'forbidden_origin'],
      ['another port of the same site', '/api/demo', { 'Sec-Fetch-Site': 'same-site' }, 'GET', 403, 'forbidden_origin'],
      ['another port asks for the key', '/lab/config', { 'Sec-Fetch-Site': 'same-site' }, 'GET', 403, 'forbidden_origin'],
      ['a link from another site to data', '/api/demo', { ...cross, ...LINK }, 'GET', 403, 'forbidden_origin'],
      ['a link from another site to the page', '/', { ...cross, ...LINK }, 'GET', 200],
      ['a frame of another site', '/', { ...cross, ...LINK, 'Sec-Fetch-Dest': 'iframe' }, 'GET', 403, 'forbidden_origin'],
      ['a script tag of another site', '/src/model/state.mjs', { ...cross, 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' }, 'GET', 403, 'forbidden_origin'],
      ['another site opens an editor', '/__open-in-editor?file=package.json', { ...cross, 'Sec-Fetch-Mode': 'no-cors' }, 'GET', 403, 'forbidden_origin'],
      ['another host name', '/api/demo', { Host: `evil.example:${port}` }, 'GET', 403], // Vite says no even before us
      ['another host name for the page', '/', { Host: `evil.example:${port}` }, 'GET', 403],
      ['a host without its port', '/api/demo', { Host: '127.0.0.1' }, 'GET', 403, 'forbidden_host'],
      ['a name below localhost', '/api/demo', { Host: `other.localhost:${port}` }, 'GET', 403, 'forbidden_host'],
      ['POST', '/api/demo', {}, 'POST', 405, 'method_not_allowed'],
      ['PATCH on an issue', '/api/issues/DEMO-2/meta', {}, 'PATCH', 405, 'method_not_allowed'],
      ['a question before a request', '/api/demo', { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'GET' }, 'OPTIONS', 403, 'forbidden_origin'],
      ['a route that the lab does not read', '/api/overview', {}, 'GET', 404, 'not_found'],
      ['the same route in disguise', '/api/%6fverview', {}, 'GET', 404, 'not_found'],
      ['a file outside of the lab', '/@fs/etc/hosts', {}, 'GET', 403],
    ]) {
      const answer = await ask(port, path, headers, method);
      const shares = Object.keys(answer.headers).filter((header) => header.startsWith('access-control'));
      const isRight = answer.status === status && (!code || answer.body.includes(code)) && !shares.length
        && (status !== 405 || answer.headers.allow === 'GET');
      say(isRight, `A9 ${name}`, `${answer.status} ${code ?? ''} ${shares.join(' ')}`.trim());
    }
    for (const path of ['/', '/src/main.mjs', '/api/demo', '/lab/config', '/lab/specimen/rich', '/api/overview', '/nope.txt']) {
      const { headers } = await ask(port, path);
      const missing = Object.entries(HEADERS).filter(([name, value]) => !value.test(headers[name] ?? '')).map(([name]) => name);
      say(!missing.length, `A9 headers of ${path}`, missing.join(', '));
    }

    const foreign = http.createServer((request, response) => {
      response.setHeader('Content-Type', 'text/html');
      response.end('<!doctype html><title>another app</title>');
    });
    await new Promise((resolve) => { foreign.listen(0, '127.0.0.1', resolve); });
    const browser = await openChrome();
    const page = await browser.open(`http://127.0.0.1:${foreign.address().port}/`);
    await page.until("document.readyState === 'complete' && document.title === 'another app'");
    const answers = new Map();
    page.on('Network.responseReceived', ({ response }) => answers.set(response.url, response.status));
    const seen = await page.evaluate(`(async () => {
      const lab = 'http://${own}';
      const blocked = () => 'blocked';
      const element = (name, src) => new Promise((resolve) => {
        const made = Object.assign(document.createElement(name), { src, onload: () => resolve('loaded'), onerror: () => resolve('blocked') });
        document.body.append(made);
      });
      return {
        fetch: await fetch(lab + '/api/demo').then((response) => response.text(), blocked),
        'fetch of the key': await fetch(lab + '/lab/config').then((response) => response.text(), blocked),
        'fetch without cors': await fetch(lab + '/api/demo', { mode: 'no-cors' }).then((response) => response.type, blocked),
        script: await element('script', lab + '/src/model/state.mjs'),
        import: await import(lab + '/src/model/state.mjs').then(() => 'loaded', blocked),
        WebSocket: await new Promise((resolve) => {
          const socket = new WebSocket('ws://${own}/', 'vite-hmr');
          Object.assign(socket, { onopen: () => resolve('open'), onerror: () => resolve('blocked') });
        }),
        iframe: await Promise.race([element('iframe', lab + '/'), new Promise((resolve) => setTimeout(resolve, 3000, 'silent'))]),
      };
    })()`);
    seen.iframe = answers.get(`http://${own}/`) === 403 ? 'blocked' : `${seen.iframe} ${answers.get(`http://${own}/`)}`; // an error page loads too
    for (const [what, result] of Object.entries(seen)) say(result === 'blocked', `A9 a real page of another origin, ${what}`, result.slice(0, 60));
    foreign.close();
    await Promise.all([browser.close(), lab.stop()]);
  },

  // ---- A10: it ends as a whole, and it goes on when the dashboard does not
  async end() {
    await Promise.all(Object.entries({ SIGTERM: 143, SIGINT: 130 }).map(async ([signal, expected]) => {
      const lab = await startLab({ env: NOBODY });
      const before = portsOf(lab);
      const code = await lab.stop(signal);
      say(before.length === 2 && !before.some(isTaken) && code === expected, `A10 ${signal} closes the lab and the dashboard it had opened`,
        `${before.length} ports before, ${before.filter(isTaken).length} after, exit ${code}`);
    }));
    const dashboard = await startDashboard();
    const lab = await startLab({ env: { ...NOBODY, ROADMAP_API: dashboard.origin } });
    const [first, alone] = [await issuesOf(lab.port), portsOf(lab).length];
    await dashboard.stop('SIGKILL');
    const later = await Promise.all([1, 2, 3].map(() => issuesOf(lab.port)));
    const own = portsOf(lab);
    await lab.stop();
    say(alone === 1 && later.every((issues) => issues === first) && own.length === 2 && !own.some(isTaken),
      'A10 the dashboard is killed while the lab runs',
      `three requests at once get ${later.join(', ')} issues, ${own.length - alone} dashboard opened, ${own.filter(isTaken).length} ports left`);
  },

  // ---- A11: which roadmap Live shows, read from the request that a browser sends after D. Nothing is asked of a real tracker
  async parent() {
    const browser = await openChrome();
    await Promise.all([
      ['ROADMAP_PARENT, and a dashboard without a scope', { scope: '', given: 'DEMO-1', query: '', parent: 'DEMO-1', from: 'env' }],
      ['ROADMAP_PARENT beats the scope', { scope: 'DEMO-7', given: 'DEMO-1', query: '', parent: 'DEMO-1', from: 'env' }],
      ['the scope of the dashboard', { scope: 'DEMO-7', given: '', query: '', parent: 'DEMO-7', from: 'dashboard' }],
      ['nothing is set', { scope: '', given: '', query: '', parent: null, from: null }],
      ['the address beats everything', { scope: 'DEMO-7', given: 'DEMO-1', query: '&parent=DEMO-3', parent: 'DEMO-1', from: 'env', asks: 'DEMO-3' }],
    ].map(async ([name, { scope, given, query, parent, from, asks = parent }], index) => {
      const dashboard = await startDashboard(scope);
      const lab = await startLab({ env: { ROADMAP_API: dashboard.origin, ROADMAP_PARENT: given } });
      const config = JSON.parse((await ask(lab.port, '/lab/config')).body).result;
      const demo = Buffer.from((await ask(lab.port, '/api/demo')).body).toString('base64');
      const page = await browser.open(`${lab.origin}/?w=2&data=demo${query}`, { before: async (fresh) => {
        fresh.on('Fetch.requestPaused', ({ requestId }) => fresh.send('Fetch.fulfillRequest', {
          requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: demo,
        }));
        await fresh.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/snapshot*' }] });
      } });
      await page.ready(40_000);
      await page.press('KeyD');
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      await page.ready(20_000);
      const asked = page.requests.filter((request) => request.includes('/api/snapshot')).map((request) => request.replace(`GET ${lab.origin}`, ''));
      const [address, told] = await page.evaluate("[location.search, document.querySelector('#lab').shadowRoot.querySelector('.say').textContent]");
      const isRight = asks
        ? asked[0] === `/api/snapshot?parent=${asks}` && address.includes('data=live')
        : !asked.length && address.includes('data=demo') && told.includes('ROADMAP_PARENT=');
      say(isRight && config.parent === parent && config.from === from, `A11 ${name}`,
        `${JSON.stringify(config)}, D asks ${asked[0] ?? `nothing and says "${told}"`}`);
      await page.close();
      const signal = index % 2 ? 'SIGINT' : 'SIGTERM';
      await lab.stop(signal);
      say(await isUp(`${dashboard.origin}/api/health`, 500), `A10 a dashboard that somebody else started outlives the lab (${signal})`);
      await dashboard.stop();
    }));
    await browser.close();
  },
};

await Promise.all(Object.entries(PARTS).filter(([name]) => !only.length || only.includes(name))
  .map(([name, part]) => part().catch((error) => say(false, name, error.message))));
console.log(failed ? `\n${failed} of ${count} failed` : `\nall ${count} checks passed`);
process.exit(failed ? 1 : 0); // a part that failed may have left something running, and that ends with us
