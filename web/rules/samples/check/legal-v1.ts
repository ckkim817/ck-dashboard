import { isReady } from '../../harness/lib/dag.mjs'; // expect: typescript/TS7016
export const f = isReady as unknown;
export const g = (): number => Math.random(); // expect: no-restricted-properties
