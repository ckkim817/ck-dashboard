// The server rules of the lab, as a Vite plugin. The page reads three dashboard routes and always through this process, so
// this process has to keep the same boundary as harness/dashboard/server.mjs: a page of another origin must get nothing.
// Node's fetch() sends neither Origin nor Sec-Fetch-Site, so the dashboard cannot tell a foreign page from us once a request
// has passed through here.

import { randomBytes } from 'node:crypto';

const HOST = '127.0.0.1';
const READS = new Set(['/api/snapshot', '/api/demo', '/api/health']);
const PASSED_ON = ['content-type', 'etag', 'retry-after', 'x-roadmap-generated-at', 'x-roadmap-cache'];
const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

/** Vite puts CSS into <style> tags, so style-src needs a nonce. Everything else is the policy of harness/dashboard/http.mjs. */
export const securityHeaders = (nonce) => ({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; img-src 'self' data:; `
    + "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
});

const isData = (pathname) => /^\/(?:api|lab)(?:\/|$)/.test(pathname);

/** Why a request must not be answered, as [status, code], or null. */
export function refusal({ method, headers, pathname, port }) {
  const own = [`${HOST}:${port}`, `localhost:${port}`];
  if (!own.includes((headers.host ?? '').toLowerCase())) return [403, 'forbidden_host'];

  const { origin, 'sec-fetch-site': site } = headers;
  const sameOrigin = (origin === undefined || own.some((host) => origin.toLowerCase() === `http://${host}`))
    && (site === undefined || site === 'same-origin' || site === 'none');
  // The one thing another site may do is link to the page itself.
  const opensPage = method === 'GET' && !isData(pathname) && origin === undefined
    && headers['sec-fetch-mode'] === 'navigate' && headers['sec-fetch-dest'] === 'document';
  if (!sameOrigin && !opensPage) return [403, 'forbidden_origin'];

  if (isData(pathname) && method !== 'GET') return [405, 'method_not_allowed'];
  return null;
}

/** ROADMAP_PARENT, then the scope of the dashboard, then nothing. In the browser, `parent` in the address beats all of them. */
export function defaultParent({ env, health }) {
  const given = env.ROADMAP_PARENT?.trim();
  if (given) {
    if (!ISSUE_KEY.test(given)) throw new Error(`ROADMAP_PARENT must be an issue key such as DEMO-1, got ${JSON.stringify(given)}`);
    return { parent: given.toUpperCase(), from: 'env' };
  }
  const parent = health?.defaultScope?.parent ?? null;
  return { parent, from: parent && 'dashboard' };
}

export function dashboardUrl(env) {
  const text = env.ROADMAP_API || `http://${HOST}:4321`;
  const url = URL.parse(text);
  if (url?.protocol !== 'http:' || ![HOST, 'localhost'].includes(url.hostname)) {
    throw new Error(`ROADMAP_API must be http on ${HOST}, got ${JSON.stringify(text)}`);
  }
  return url.origin;
}

async function readHealth(origin) {
  try {
    const health = await (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1500) })).json();
    return health.service === 'roadmap-dashboard' ? health : null;
  } catch {
    return null;
  }
}

/** The running dashboard, or the same server module on a free port of this process. */
async function openDashboard({ env, load }) {
  const origin = dashboardUrl(env);
  const health = await readHealth(origin);
  if (health) return { origin, health, close: async () => {} };

  const { createDashboardServer, shutdown } = await load();
  const server = createDashboardServer({ env });
  await new Promise((resolve, reject) => { server.once('error', reject).listen(0, HOST, resolve); });
  const own = `http://${HOST}:${server.address().port}`;
  return { origin: own, health: await readHealth(own), close: () => shutdown(server) };
}

/** The Vite plugin. `load` imports harness/dashboard/server.mjs, `specimen(pathname)` reads a fixture or returns null. */
export function labServer({ env = process.env, load, specimen }) {
  const nonce = randomBytes(18).toString('base64url');
  const headers = securityHeaders(nonce);
  let dashboard;
  let opening = null;

  // Also used when the dashboard we found goes away later. Many requests may notice that at once; one of them acts.
  const open = () => {
    opening ??= openDashboard({ env, load })
      .then((next) => { dashboard = next; })
      .finally(() => { opening = null; });
    return opening;
  };

  const answer = (response, status, body, extra = {}) => {
    response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra });
    response.end(body instanceof Uint8Array ? body : JSON.stringify(body));
  };
  const fail = (response, status, code, extra) => answer(response, status, { ok: false, error: { code } }, extra);

  async function passOn(request, response, target) {
    const tag = request.headers['if-none-match'];
    const ask = () => fetch(`${dashboard.origin}${target}`, {
      headers: tag ? { 'If-None-Match': tag } : {}, redirect: 'error', signal: AbortSignal.timeout(60_000),
    });
    const upstream = await ask().catch(async (error) => {
      if (error.name === 'TimeoutError') throw error; // slow is not gone
      await open();
      return ask();
    });
    const kept = PASSED_ON.filter((name) => upstream.headers.has(name)).map((name) => [name, upstream.headers.get(name)]);
    const body = Buffer.from(await upstream.arrayBuffer());
    response.writeHead(upstream.status, { 'Cache-Control': 'no-store', ...Object.fromEntries(kept) });
    response.end(body);
  }

  async function handle(request, response, next, port) {
    for (const [name, value] of Object.entries(headers)) response.setHeader(name, value);
    const [pathname] = request.url.split('?');
    const refused = refusal({ method: request.method, headers: request.headers, pathname, port });
    if (refused) return fail(response, ...refused, refused[0] === 405 ? { Allow: 'GET' } : {});
    if (!isData(pathname)) return next();
    if (pathname === '/lab/config') {
      return answer(response, 200, { ok: true, result: defaultParent({ env, health: dashboard.health }) });
    }
    const fixture = specimen(pathname);
    if (fixture) return answer(response, 200, fixture);
    if (!READS.has(pathname)) return fail(response, 404, 'not_found');
    try {
      return await passOn(request, response, request.url);
    } catch {
      return fail(response, 502, 'dashboard_unreachable');
    }
  }

  return {
    name: 'lab-server',
    config: () => ({
      html: { cspNonce: nonce },
      server: { host: HOST, strictPort: true, hmr: false, cors: false, fs: { strict: true, allow: ['.'] } },
    }),
    async configureServer(vite) {
      await open();
      defaultParent({ env, health: dashboard.health }); // a wrong key must stop the start, not the first request
      vite.middlewares.use((request, response, next) => handle(request, response, next, vite.httpServer.address().port));
      // Vite closes on SIGTERM by itself. SIGINT takes the same way, so that the server we opened is shut down too.
      process.once('SIGINT', async () => {
        await vite.close();
        process.exit(130);
      });
    },
    // Runs on exit, and when somebody restarts Vite in the terminal (r, Enter), which opens a new dashboard first.
    closeServer: () => dashboard?.close(),
  };
}
