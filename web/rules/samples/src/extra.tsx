// A file next to main.tsx belongs to no layer. The common list still holds.
import * as v from 'valibot'; // expect: import/no-restricted-paths
export const e1 = v.string();
export const e2 = (): unknown => Reflect.construct(Function, ['return 1']); // expect: no-restricted-globals, no-restricted-globals
export const e3 = () => import('../check/more.ts'); // expect: import/no-restricted-paths
export const legal = () => [fetch('/api'), Date.now(), history.length, window.innerWidth, setTimeout(() => { /* later */ }, 1)];
import { Select } from '@base-ui/react'; // expect: @typescript-eslint/no-restricted-imports
import { useOptimistic, useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports, @typescript-eslint/no-restricted-imports
import ReactDOM from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import { createRoot } from 'react-dom/client';
export const e4: readonly unknown[] = [Select, useOptimistic, useState, ReactDOM, createRoot]; // expect: no-restricted-syntax
declare global { var other: string; } // expect: no-restricted-syntax
declare global { interface Window { readonly other: string } } // expect: no-restricted-syntax
declare module './main.tsx' {} // expect: no-restricted-syntax
declare const e5: string; // expect: no-restricted-syntax
export const e6 = () => [other, e5, document.cookie]; // expect: no-restricted-properties
declare global { var ckTrace: readonly unknown[] | undefined; }
globalThis.ckTrace = [];
export const e7 = () => [new Proxy({}, {}), Reflect.ownKeys({})]; // expect: no-restricted-globals, no-restricted-globals
import { renderToString } from 'react-dom/server'; // expect: @typescript-eslint/no-restricted-imports
import { jsx } from 'react/jsx-runtime'; // expect: @typescript-eslint/no-restricted-imports
export const e8: readonly unknown[] = [renderToString, jsx];
export const e9 = (give: (key: string) => void) => setInterval(give, 1); // expect: @typescript-eslint/no-deprecated
export const legalTick = (run: (value: undefined) => void) => setInterval(run, 1);
