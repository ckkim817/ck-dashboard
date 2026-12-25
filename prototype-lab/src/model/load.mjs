// Reading the roadmap through the lab server, once and then again every now and then.

export const DATA = ['demo', 'live', 'cycle', 'rich', 'busy'];

/** Where the data of a kind comes from. Live needs the key of a roadmap. */
export function sourceOf(kind, parent) {
  if (kind === 'demo') return '/api/demo';
  if (kind === 'live') return parent ? `/api/snapshot?parent=${encodeURIComponent(parent)}` : null;
  return `/lab/specimen/${kind}`;
}

/** Reads `{ ok, result }`. Returns null when the server says that nothing changed since `etag`. */
export async function read(url, { etag = null, signal } = {}) {
  const response = await fetch(url, { headers: etag ? { 'If-None-Match': etag } : {}, signal });
  if (response.status === 304) return null;
  const answer = await response.json();
  if (!answer.ok) throw Object.assign(new Error(answer.error?.message ?? answer.error?.code ?? 'failed'), { code: answer.error?.code ?? 'failed' });
  return { result: answer.result, etag: response.headers.get('etag') };
}

/**
 * Asks again every `seconds`. A hidden tab rests and asks at once when it is seen again. `onChange(snapshot)` runs only when
 * something changed, `onTrouble(error | null)` when reading starts or stops to fail.
 */
export function follow(url, { etag, seconds, onChange, onTrouble }) {
  const stop = new AbortController();
  let timer = null;
  let asking = false;
  const ask = async () => {
    if (asking || document.hidden) return;
    asking = true;
    clearTimeout(timer);
    try {
      const answer = await read(url, { etag, signal: stop.signal });
      onTrouble(null);
      if (answer) {
        etag = answer.etag;
        onChange(answer.result);
      }
    } catch (error) {
      if (!stop.signal.aborted) onTrouble(error);
    } finally {
      asking = false;
      if (!stop.signal.aborted) timer = setTimeout(ask, seconds * 1000);
    }
  };
  timer = setTimeout(ask, seconds * 1000);
  document.addEventListener('visibilitychange', ask, { signal: stop.signal });
  return () => {
    stop.abort();
    clearTimeout(timer);
  };
}
