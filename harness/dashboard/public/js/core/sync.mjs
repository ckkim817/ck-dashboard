// Keeps one scope up to date: the first read, polling, and reading again after a write. The answer of
// the read that started last always wins. Clock and timers come from outside.

const MIN_SECONDS = 60;
const MAX_SECONDS = 900;
const IDLE_MS = 10 * 60_000; // without input for this long, a forgotten tab only polls every 15 minutes
const RETURN_MS = 30_000; // data younger than this is good enough when the page becomes visible again
const SETTLE_MS = 1500; // writes that follow each other this closely share one read

/**
 * Seconds between two automatic reads. One read costs about one Linear call per issue and four more, so a page
 * makes at most 600 calls an hour up to 146 issues, a quarter of what an API key may do (2,500). From there on the
 * limit of 15 minutes decides: 604 calls at 147 issues and 1,016 at 250, the most that a snapshot holds.
 */
export const pollInterval = (issueCount) => Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, 6 * (issueCount + 4)));

/**
 * - `read(target, { refresh, etag, signal })` answers like the reads of api.mjs.
 * - `apply(result, target)` gets every result that is new.
 * - `onStatus({ state, generatedAt, seconds, retryAt, error })` gets every change of the state
 *   (`loading`, `ready` or `failed`). `seconds` is the polling interval, null when nothing is polled.
 *
 * `open`, `refresh` and `afterWrite` return promises of true once that read, or a later one of the
 * same target, has succeeded. They become false when it failed or the target was left.
 */
export function createSync({ read, apply, onStatus, clock, setTimer, clearTimer }) {
  let target = null;
  let current = null; // what the last good read returned, without the content
  let error = null;
  let run = null; // the last read: { target, controller, running, done }
  let settling = null; // the read that waits for more writes: { timer, promise, resolve }
  let pollTimer = null;
  let triedAt = 0; // end of the last read, good or bad
  let retryAt = 0; // from Retry-After
  let activeAt = clock();
  let visible = true;
  let held = false;

  const polls = () => target !== null && visible && !held && !settling && !run?.running && !current?.sample;
  const seconds = () => {
    if (current?.sample) return null;
    return clock() - activeAt >= IDLE_MS ? MAX_SECONDS : pollInterval(current?.issueCount ?? 0);
  };
  const report = () => onStatus({
    state: run?.running ? 'loading' : error ? 'failed' : 'ready',
    generatedAt: current?.generatedAt ?? null, seconds: seconds(), retryAt: retryAt || null, error,
  });

  const wait = () => Math.max(0, triedAt + seconds() * 1000 - clock(), retryAt - clock());

  function schedule() {
    clearTimer(pollTimer);
    pollTimer = null;
    // The page may become idle until then, which makes the interval longer.
    if (polls()) pollTimer = setTimer(() => (wait() === 0 ? start() : update()), wait());
  }

  function update() {
    report();
    schedule();
  }

  async function perform(mine, { refresh }) {
    let answer = null;
    let failure = null;
    try {
      answer = await read(mine.target, { refresh, etag: current?.etag, signal: mine.controller.signal });
    } catch (cause) {
      failure = cause;
    }
    if (run !== mine) return target === mine.target ? settling?.promise ?? run?.done ?? false : false;

    mine.running = false;
    triedAt = clock();
    error = failure;
    retryAt = failure?.retryAfter ? triedAt + failure.retryAfter * 1000 : 0;
    if (answer) {
      const { result, etag, generatedAt } = answer;
      current = answer.notModified
        ? { ...current, generatedAt: generatedAt ?? current.generatedAt }
        : { etag, generatedAt: generatedAt ?? result.generatedAt, issueCount: result.issues.length, sample: result.source === 'sample' };
      if (!answer.notModified) apply(result, mine.target);
    }
    update();
    return failure === null;
  }

  function start({ refresh = false } = {}) {
    run?.controller.abort();
    const waiting = settling;
    settling = null;
    clearTimer(waiting?.timer);
    run = { target, controller: new AbortController(), running: true, done: null };
    run.done = perform(run, { refresh });
    if (waiting) run.done.then(waiting.resolve);
    update();
    return run.done;
  }

  function stop() {
    run?.controller.abort();
    run = null;
    target = null;
    clearTimer(settling?.timer);
    settling?.resolve(false);
    settling = null;
    clearTimer(pollTimer);
    pollTimer = null;
  }

  return {
    stop,

    /** Leaves the old target and reads a new one. */
    open(next) {
      stop();
      target = next;
      current = null;
      error = null;
      retryAt = 0;
      return start();
    },

    /** A read that a person asked for: past the cache of the server, and even during Retry-After. */
    refresh: () => (target === null ? Promise.resolve(false) : start({ refresh: true })),

    /** Reads again once writes have paused. A read that is under way may predate them, so it is dropped. */
    afterWrite({ retryAfter = null } = {}) {
      if (target === null) return Promise.resolve(false);
      run?.controller.abort();
      if (run?.running) run = null;
      if (retryAfter) retryAt = clock() + retryAfter * 1000;
      settling ??= Promise.withResolvers();
      clearTimer(settling.timer);
      settling.timer = setTimer(() => start(), Math.max(SETTLE_MS, retryAt - clock()));
      const { promise } = settling;
      update();
      return promise;
    },

    /** No polling while `on`, because a write is running. */
    hold(on) {
      held = on;
      schedule();
    },

    setVisible(on) {
      visible = on;
      const age = clock() - triedAt;
      if (polls() && age > Math.max(RETURN_MS, (seconds() * 1000) / 2) && clock() >= retryAt) start();
      else schedule();
    },

    noteActivity() {
      const wasIdle = clock() - activeAt >= IDLE_MS;
      activeAt = clock();
      if (wasIdle && target !== null) update();
    },
  };
}
