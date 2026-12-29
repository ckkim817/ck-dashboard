// React calls these methods, and no type stops a call with a wrong value. The rules know them by their names.
import type { IssueKey as Error } from '../core/ids.ts'; export type N0 = Error;
export const n1 = { componentDidCatch: 1 }; // expect: no-restricted-syntax
export const n2 = { componentWillUnmount: 1 }; // expect: no-restricted-syntax
export const n3 = { shouldComponentUpdate: 1 }; // expect: no-restricted-syntax
export const n4 = { getDerivedStateFromProps: 1 }; // expect: no-restricted-syntax
export const n5 = { getSnapshotBeforeUpdate: 1 }; // expect: no-restricted-syntax
export const n6 = { UNSAFE_componentWillMount: 1 }; // expect: no-restricted-syntax
export const n7 = 'componentDidCatch'; // expect: no-restricted-syntax
export const n8 = 'componentWillUnmount'; // expect: no-restricted-syntax
export const n9 = 'shouldComponentUpdate'; // expect: no-restricted-syntax
export const n10 = 'getDerivedStateFromError'; // expect: no-restricted-syntax
export const n11 = 'getSnapshotBeforeUpdate'; // expect: no-restricted-syntax
export const n12 = 'UNSAFE_componentWillMount'; // expect: no-restricted-syntax
export const n13 = (made: { readonly getDerivedStateFromError?: (key: string) => unknown }) => made.getDerivedStateFromError?.('x'); // expect: no-restricted-syntax, no-restricted-syntax
export const legal = { component: 1, derived: 'component', text: 'getDerived', errors: 'Error' };
export const n17 = { defaultProps: 1 }; // expect: no-restricted-syntax
export const n18 = 'defaultProps'; // expect: no-restricted-syntax
