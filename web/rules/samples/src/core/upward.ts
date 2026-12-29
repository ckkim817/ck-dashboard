import type { Globals } from '../ui/globals.tsx'; // L1 core imports ui expect: import/no-restricted-paths
export type Up = typeof Globals;
export const title = () => document.title; // L2 core uses document expect: no-restricted-globals
export const now = () => Date.now(); // L3 core reads the clock expect: no-restricted-syntax, no-restricted-globals
export const luck = () => Math.random(); // L4 core throws dice expect: no-restricted-properties
export const later = (run: () => void) => { setTimeout(run, 1); }; // L5 core starts a timer expect: no-restricted-globals
export { createElement } from 'react'; // L6 a package that core may not use expect: @typescript-eslint/no-restricted-imports, import/no-restricted-paths, no-restricted-syntax
