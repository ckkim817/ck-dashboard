import { mount } from '../ui/plain.ts'; // expect: import/no-restricted-paths
import { useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports, import/no-restricted-paths, unicorn/prefer-export-from
export const send = (n: number): number => mount(n);
export const used = useState; // expect: no-restricted-syntax
export const load = (name: string): Promise<unknown> => import(name); // expect: no-restricted-syntax
export const loadUi = (): Promise<unknown> => import(`../ui/${'plain'}.ts`); // expect: no-restricted-syntax
