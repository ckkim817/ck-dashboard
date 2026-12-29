import type { Up } from '../state/more.ts'; // expect: import/no-restricted-paths
import type { ReactNode } from 'react'; // expect: import/no-restricted-paths, @typescript-eslint/no-restricted-imports
import { readFileSync } from 'node:fs'; // expect: @typescript-eslint/no-restricted-imports, import/no-nodejs-modules
export const lazy = (): Promise<unknown> => import('react'); // expect: import/no-restricted-paths, no-restricted-syntax
export type Inline = import('../state/more.ts').Up; // expect: no-restricted-syntax
export const c1 = () => window; // expect: no-restricted-globals
export const c2 = () => globalThis; // expect: no-restricted-globals
export const c3 = () => { void fetch('/api'); }; // expect: no-restricted-globals
export const c4 = (run: () => void) => { setInterval(run, 1); }; // expect: no-restricted-globals
export const c5 = () => localStorage; // expect: no-restricted-globals
export const c6 = () => performance.now(); // expect: no-restricted-globals
export const c7 = () => crypto.randomUUID(); // expect: no-restricted-globals
export const c8 = (box: { outerHTML: string }) => { box.outerHTML = ''; }; // expect: no-restricted-properties
export type Used = [Up, ReactNode, typeof readFileSync];
