// The DOM lets a timer run any `Function`, also one that wants a key, and it gets undefined. Only the projects of ui/ and main.tsx have a DOM and read this file.
// Two blocks: a call tries the later one first, and Parameters<typeof setTimeout> takes its line.
export {};
declare global {
  /** @deprecated Write setTimeout(() => f(value), ms). Nobody checks what f gets. */
  function setTimeout(run: TimerHandler, ...more: readonly unknown[]): number;
  /** @deprecated Write setInterval(() => f(value), ms). Nobody checks what f gets. */
  function setInterval(run: TimerHandler, ...more: readonly unknown[]): number;
  interface WindowOrWorkerGlobalScope {
    /** @deprecated Write setTimeout(() => f(value), ms). Nobody checks what f gets. */
    setTimeout(run: TimerHandler, ...more: readonly unknown[]): number;
    /** @deprecated Write setInterval(() => f(value), ms). Nobody checks what f gets. */
    setInterval(run: TimerHandler, ...more: readonly unknown[]): number;
  }
}
declare global {
  function setTimeout(run: (value: undefined) => unknown, ms?: number): number;
  function setInterval(run: (value: undefined) => unknown, ms?: number): number;
  interface WindowOrWorkerGlobalScope {
    setTimeout(run: (value: undefined) => unknown, ms?: number): number;
    setInterval(run: (value: undefined) => unknown, ms?: number): number;
  }
}
