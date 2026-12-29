// Packages that come in through another door than `import { x } from`.
import { Component, PureComponent } from 'react'; // expect: @typescript-eslint/no-restricted-imports, @typescript-eslint/no-restricted-imports
import { default as R } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import * as v from 'valibot'; // expect: import/no-restricted-paths
import { Select } from '../../node_modules/@base-ui/react/select/index.js'; // expect: no-restricted-syntax
import { readFileSync } from 'node:fs'; // expect: import/no-nodejs-modules
export const p1 = () => import('@base-ui/react/select'); // expect: no-restricted-syntax
export const p2 = () => import('@base-ui/react'); // expect: no-restricted-syntax
export const p3 = async () => (await import('react')).useOptimistic; // expect: no-restricted-syntax
export const p4 = async () => (await import('react-dom')).useFormStatus; // expect: no-restricted-syntax
export const p5 = (): Promise<unknown> => import('../../node_modules/@base-ui/react/dialog/index.js'); // expect: no-restricted-syntax
export const p6 = (): unknown => require('react'); // expect: @typescript-eslint/no-require-imports
export { Select as Again } from '../../node_modules/@base-ui/react/select/index.js'; // expect: no-restricted-syntax
export * from '../../node_modules/@base-ui/react/dialog/index.js'; // expect: no-restricted-syntax
export const all: readonly unknown[] = [Component, PureComponent, R, v.string, Select, readFileSync]; // expect: no-restricted-syntax
export const legal = () => import('./plain.ts');
export { mount as passedOn } from './plain.ts'; // expect: no-restricted-syntax
export type { Ticket } from '../core/ids.ts'; // expect: no-restricted-syntax
export * from './plain.ts'; // expect: no-restricted-syntax
import { isValidElement } from 'react'; // expect: @typescript-eslint/no-restricted-imports
import { mount } from './plain.ts' with { type: 'macro' }; // expect: no-restricted-syntax
import * as text from './plain.ts' with { type: 'text' }; // expect: no-restricted-syntax
export const p7 = () => import('./plain.ts', { with: { type: 'text' } }); // expect: no-restricted-syntax
export const more: readonly unknown[] = [isValidElement, mount, text];
