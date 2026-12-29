import { isReady } from '../../../harness/lib/dag.mjs'; // expect: import/no-restricted-paths, typescript/TS7016
export const old = isReady as unknown;
export const c1 = (e: { innerHTML: string }): void => { e.innerHTML = 'x'; }; // expect: no-restricted-properties
export const c2 = (): number => Math.random(); // expect: no-restricted-properties
export const c3 = (): number => new Intl.DateTimeFormat('ko').formatToParts().length; // expect: no-restricted-globals, no-restricted-syntax
