import { useOptimistic } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useActionState } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { startTransition } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useTransition } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useDeferredValue } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useFormStatus } from 'react-dom'; // expect: @typescript-eslint/no-restricted-imports
import { useState as s } from 'react'; // expect: @typescript-eslint/no-restricted-imports, no-restricted-syntax
import { useReducer } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { createContext } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { useSyncExternalStore } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { isReady } from '../../../harness/lib/dag.mjs'; // expect: import/no-restricted-paths, typescript/TS7016
import { memo, useEffect, useRef } from 'react';
export const all: readonly unknown[] = [useOptimistic, useActionState, startTransition, useTransition, useDeferredValue, useFormStatus, s, useReducer, createContext, useSyncExternalStore, isReady, memo, useEffect, useRef]; // expect: no-restricted-syntax, no-restricted-syntax
export { useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export const b1 = (): HTMLElement => document.createElement('div'); // expect: no-restricted-properties
export const b2 = (): Element => document.createElementNS('x', 'y'); // expect: no-restricted-properties
export const b3 = (e: HTMLElement): void => { e.replaceChildren(); }; // expect: no-restricted-properties
export const b4 = (e: HTMLElement, c: Node): void => { e.insertBefore(c, null); }; // expect: no-restricted-properties
export const b5 = (e: HTMLElement, c: Node): void => { e.appendChild(c); }; // expect: no-restricted-properties
export const b6 = (): string => new Intl.DateTimeFormat('ko').format(); // expect: no-restricted-globals, @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated, no-restricted-syntax
export const b7 = (at: number): string => new Intl.DateTimeFormat('ko').format(at); // expect: no-restricted-globals, @typescript-eslint/no-deprecated
