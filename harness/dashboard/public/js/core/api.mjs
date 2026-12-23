// Client of the dashboard API. It never sends anything twice: what to do after a failure is up to
// the caller, and `outcome` says how much is known about it.

import { snapshotPath } from './url.mjs';

/**
 * `outcome`: `rejected` when nothing was changed, `partial` when an issue was created without some of
 * its relations, `unknown` when a write may or may not have happened. `retryAfter` is in seconds.
 */
export class ApiError extends Error {
  constructor({ status = 0, code, message, data, retryAfter = null, outcome = 'unknown' }) {
    super(message);
    this.name = 'ApiError';
    Object.assign(this, { status, code, data, retryAfter, outcome });
  }
}

function toApiError(response, answer) {
  const { status, headers } = response;
  if (typeof answer?.error?.code !== 'string') {
    return new ApiError({ status, code: 'bad_response', message: `The server answered ${status} without a readable error` });
  }
  const { code, message, data } = answer.error;
  const rejected = status >= 400 && status < 500;
  return new ApiError({
    status, code, message, data,
    retryAfter: Number(headers.get('Retry-After')) || null,
    outcome: code === 'partial_failure' ? 'partial' : rejected ? 'rejected' : 'unknown',
  });
}

/** `fetch` is the one of the browser, or a stand-in with the same behavior. */
export function createApi({ fetch }) {
  let writing = false;

  async function request(method, path, { body, etag, signal } = {}) {
    const headers = {
      ...(etag ? { 'If-None-Match': etag } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    };
    let response;
    let answer = null;
    try {
      response = await fetch(path, { method, headers, signal, ...(body ? { body: JSON.stringify(body) } : {}) });
      // A 304 is not `ok` either, but it is no failure and has no body.
      if (response.status === 304) return { response, answer };
      answer = await response.json().catch((cause) => {
        if (cause.name === 'AbortError') throw cause;
        return null;
      });
    } catch (cause) {
      if (cause.name === 'AbortError') throw cause;
      throw new ApiError({ code: 'network', message: cause.message });
    }
    if (!response.ok || answer?.ok !== true) throw toApiError(response, answer);
    return { response, answer };
  }

  async function read(path, options) {
    const { response, answer } = await request('GET', path, options);
    return {
      notModified: response.status === 304,
      result: answer?.result ?? null,
      etag: response.headers.get('ETag'),
      generatedAt: response.headers.get('X-Roadmap-Generated-At'),
    };
  }

  /** One write at a time, whoever asks. A second one is refused before anything is sent. */
  async function write(method, path, { workspace, ...body }) {
    if (writing) throw new ApiError({ code: 'busy', message: 'Another write is still running', outcome: 'rejected' });
    writing = true;
    try {
      const { answer } = await request(method, path, { body: { ...(workspace ? { workspace } : {}), ...body } });
      return answer.result;
    } finally {
      writing = false;
    }
  }

  const issuePath = (key, part) => `/api/issues/${encodeURIComponent(key)}/${part}`;
  return {
    health: async () => (await request('GET', '/api/health')).answer,
    overview: ({ refresh = false, ...options } = {}) => read(`/api/overview${refresh ? '?refresh=1' : ''}`, options),
    snapshot: (view, { include, refresh, ...options } = {}) => read(snapshotPath(view, { include, refresh }), options),
    demo: (options) => read('/api/demo', options),
    createRoadmap: (body) => write('POST', '/api/roadmaps', body),
    createIssue: (body) => write('POST', '/api/issues', body),
    patchMeta: (key, body) => write('PATCH', issuePath(key, 'meta'), body),
    addDependency: (key, body) => write('POST', issuePath(key, 'deps'), body),
    removeDependency: (key, body) => write('DELETE', issuePath(key, 'deps'), body),
  };
}
