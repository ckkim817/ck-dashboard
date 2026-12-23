// In-memory cache for slow reads: a time to live per entry, one load per key at a time, and the
// least recently used entry goes first. Knows nothing about HTTP.

/** @param clock monotonic milliseconds */
export function createCache({ maxEntries = 20, clock = () => performance.now() } = {}) {
  const entries = new Map(); // oldest use first
  const loading = new Map();

  function store(key, value, ttlMs) {
    entries.delete(key);
    entries.set(key, { value, expiresAt: clock() + ttlMs });
    if (entries.size > maxEntries) entries.delete(entries.keys().next().value);
  }

  return {
    /**
     * Returns `{ value, outcome }`: 'hit' from the cache, 'join' from a load that was already
     * running, 'miss' from a new load. `refresh` skips the cache but still joins a running load.
     * Failures reach everyone who waited and are not kept.
     */
    async read(key, { ttlMs, refresh = false, load }) {
      const entry = refresh ? undefined : entries.get(key);
      if (entry && clock() < entry.expiresAt) {
        entries.delete(key);
        entries.set(key, entry);
        return { value: entry.value, outcome: 'hit' };
      }
      if (loading.has(key)) return { value: await loading.get(key), outcome: 'join' };

      const promise = Promise.resolve().then(load);
      loading.set(key, promise);
      try {
        const value = await promise;
        // After clear() this load is no longer the registered one, and its value may be outdated.
        if (loading.get(key) === promise) store(key, value, ttlMs);
        return { value, outcome: 'miss' };
      } finally {
        if (loading.get(key) === promise) loading.delete(key);
      }
    },

    /** Forgets everything, including running loads: their callers get an answer, nobody else does. */
    clear() {
      entries.clear();
      loading.clear();
    },
  };
}
