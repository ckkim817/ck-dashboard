// HTTP building blocks for the dashboard server: request parsing, error mapping, responses and
// static files. Routes and state live in server.mjs.

import { createHash } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

import { RoadmapError } from '../lib/sync.mjs';

export const MAX_BODY_BYTES = 256 * 1024;
const MAX_DISCARDED_BYTES = 4 * 1024 * 1024;

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
    + "font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

// ---------------------------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------------------------

/** Every known error code. An OrcaError with any other code is 502. */
export const STATUS_BY_CODE = {
  invalid_argument: 400,
  invalid_json: 400,
  invalid_meta_value: 400,
  scope_required: 400,
  ambiguous_workspace: 400,
  orca_invalid_argument: 400,
  linear_invalid_state: 400,
  linear_invalid_project: 400,
  linear_invalid_parent: 400,
  linear_invalid_workspace: 400,
  linear_workspace_ambiguous: 400,
  linear_team_required: 400,
  forbidden_host: 403,
  forbidden_origin: 403,
  not_found: 404,
  linear_issue_not_found: 404,
  method_not_allowed: 405,
  would_create_cycle: 409,
  cycle_check_incomplete: 409,
  write_busy: 409,
  body_too_large: 413,
  linear_body_too_large: 413,
  unsupported_media_type: 415,
  internal: 500,
  partial_failure: 502,
  meta_verify_failed: 502,
  dep_remove_failed: 502,
  relations_unavailable: 502,
  orca_not_found: 503,
  runtime_unavailable: 503,
  linear_rate_limited: 503,
  linear_not_connected: 503,
  linear_auth_expired: 503,
  linear_off: 503,
  shutting_down: 503,
  orca_timeout: 504,
  linear_timeout: 504,
};

export const invalidArgument = (message, data) => new RoadmapError('invalid_argument', message, data);
export const notFound = (message) => new RoadmapError('not_found', message);

/** One day. A browser timer holds 24.8 days and fires at once when it is asked for more. */
const MAX_RETRY_AFTER = 86_400;

/** Whole seconds from 1 to a day, or null when Orca named no time that makes sense. */
function retryAfterSeconds(value) {
  const seconds = ['number', 'string'].includes(typeof value) ? Math.ceil(Number(value)) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, MAX_RETRY_AFTER) : null;
}

/**
 * Maps an error to `{ status, headers, error, unexpected }`, where `error` is safe to send. An error
 * of this server can bring its own response `headers`.
 */
export function toHttpError(cause) {
  const fromOrca = cause?.name === 'OrcaError';
  if (!fromOrca && cause?.name !== 'RoadmapError') {
    return { status: 500, headers: {}, error: { code: 'internal', message: 'Internal server error' }, unexpected: true };
  }
  const { code, message, data, headers } = cause;
  // Linear reports an issue that does not exist as a network error; only the text tells them apart.
  if (fromOrca && code === 'linear_network_error' && message.startsWith('Entity not found')) {
    return { status: 404, headers: {}, error: { code: 'not_found', message, data: { orcaCode: code } }, unexpected: false };
  }
  const retryAfter = code === 'linear_rate_limited' ? retryAfterSeconds(data?.retryAfter) : null;
  return {
    status: Object.hasOwn(STATUS_BY_CODE, code) ? STATUS_BY_CODE[code] : fromOrca ? 502 : 500,
    headers: retryAfter !== null ? { 'Retry-After': String(retryAfter) } : { ...headers },
    error: { code, message, ...(data === undefined ? {} : { data }) },
    unexpected: false,
  };
}

// ---------------------------------------------------------------------------------------------
// Requests
// ---------------------------------------------------------------------------------------------

/**
 * Splits a request target into the path, decoded exactly once, and the raw query. Everything that
 * depends on the path has to use this value. `new URL()` would read `//x/y` as another host.
 */
export function parseTarget(target) {
  const split = target.indexOf('?');
  const raw = split === -1 ? target : target.slice(0, split);
  if (!raw.startsWith('/') || raw.startsWith('//')) throw invalidArgument('The request target must be a path');
  try {
    return { pathname: decodeURIComponent(raw), query: split === -1 ? '' : target.slice(split + 1) };
  } catch {
    throw invalidArgument('The path has an invalid percent-encoding');
  }
}

/** Query parameters by name. Unknown, repeated and blank ones are refused. */
export function parseQuery(query, allowed = []) {
  const values = {};
  for (const [name, value] of new URLSearchParams(query)) {
    if (!allowed.includes(name)) throw invalidArgument(`Unknown query parameter ${JSON.stringify(name)}`, { field: name });
    if (Object.hasOwn(values, name)) throw invalidArgument(`Query parameter ${name} is repeated`, { field: name });
    if (value.trim() === '') throw invalidArgument(`Query parameter ${name} is empty`, { field: name });
    values[name] = value;
  }
  return values;
}

/** Reads a JSON object from the request body. */
export async function readJson(request) {
  const type = (request.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (type !== 'application/json') {
    throw new RoadmapError('unsupported_media_type', 'The request body must be application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
    // The rest is read and dropped, because closing early can make the client lose the 413 answer.
    else if (size > MAX_DISCARDED_BYTES) break;
  }
  if (size > MAX_BODY_BYTES) {
    throw Object.assign(new RoadmapError('body_too_large', `The request body is larger than ${MAX_BODY_BYTES} bytes`), {
      headers: size > MAX_DISCARDED_BYTES ? { Connection: 'close' } : {},
    });
  }
  let body;
  try {
    body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    throw new RoadmapError('invalid_json', 'The request body is not valid JSON in UTF-8');
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new RoadmapError('invalid_json', 'The request body must be a JSON object');
  }
  return body;
}

// ---------------------------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------------------------

/**
 * Sends a complete response, unless the shutdown has already answered while the handler was busy.
 * Node drops the body of a HEAD response by itself.
 */
export function send(response, { status = 200, headers = {}, type = 'application/json; charset=utf-8', body }) {
  if (response.writableEnded) return;
  response.writeHead(status, {
    ...SECURITY_HEADERS,
    ...(body === undefined ? {} : { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }),
    ...headers,
  });
  response.end(body);
}

/** Serializes a snapshot or overview once. The ETag leaves out `generatedAt`, which changes on every read. */
export function toDocument(result) {
  const { generatedAt, ...content } = result;
  const hash = createHash('sha256').update(JSON.stringify(content)).digest('base64url');
  return { body: Buffer.from(JSON.stringify({ ok: true, result })), etag: `W/"${hash}"`, generatedAt };
}

/** If-None-Match with weak comparison: `*`, or any tag of a list. */
function matchesEtag(header, etag) {
  const opaque = (tag) => tag.trim().replace(/^W\//, '');
  return header !== undefined && (header.trim() === '*' || header.split(',').some((tag) => opaque(tag) === opaque(etag)));
}

/** Sends a document, or 304 when the client already has the same content. */
export function sendDocument(request, response, { body, etag, generatedAt }, headers = {}) {
  const all = { ETag: etag, 'X-Roadmap-Generated-At': generatedAt, ...headers };
  if (matchesEtag(request.headers['if-none-match'], etag)) send(response, { status: 304, headers: all });
  else send(response, { headers: all, body });
}

// ---------------------------------------------------------------------------------------------
// Static files
// ---------------------------------------------------------------------------------------------

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};
const MISSING_FILE_CODES = new Set(['ENOENT', 'ENOTDIR', 'ELOOP', 'ENAMETOOLONG', 'EACCES']);

/** Reads one file below `publicDir` for a decoded path. Everything else is `not_found`. */
export async function readStatic(publicDir, pathname) {
  const missing = notFound(pathname === '/' ? 'The dashboard UI is not installed' : 'No such file');
  const segments = pathname === '/' ? ['index.html'] : pathname.slice(1).split('/');
  if (/[\\\0]/.test(pathname) || segments.some((segment) => segment === '' || segment.startsWith('.'))) throw missing;
  try {
    const root = await realpath(publicDir);
    const file = await realpath(path.join(root, ...segments));
    // A symlink must not lead out of the public directory.
    if (!file.startsWith(root + path.sep) || !(await stat(file)).isFile()) throw missing;
    return { type: MIME_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream', body: await readFile(file) };
  } catch (error) {
    throw MISSING_FILE_CODES.has(error.code) ? missing : error;
  }
}
