// Names for things. Only this file turns plain values into them.
declare const brand: unique symbol;
export type Brand<T, N extends string> = T & { readonly [brand]: N };
export type IssueKey = Brand<string, 'IssueKey'>;
export type Ticket = Brand<number, 'Ticket'>; // names one request or timer, so that a late answer is recognised
export type DraftKey = Brand<string, 'DraftKey'>;
export type Seconds = Brand<number, 'Seconds'>; // finite and above zero
export type NonEmpty<T> = readonly [T, ...T[]];

export type LiveScope = { readonly kind: 'parent'; readonly id: string } | { readonly kind: 'team'; readonly id: string };
export type SampleScope = { readonly kind: 'sample' };
export type Scope = LiveScope | SampleScope;

export const isNonEmpty = <T>(list: readonly T[]): list is NonEmpty<T> => list.length > 0;
/** For the schema: `v.guard(isIssueKey)`. A type predicate is as strong as a cast, so it lives here too. */
export const isIssueKey = (value: unknown): value is IssueKey => typeof value === 'string' && /^[A-Z][A-Z0-9]*-[0-9]+$/.test(value);
export const toIssueKey = (text: string): IssueKey | null => (isIssueKey(text) ? text : null);
export const nextTicket = (ticket: Ticket | 0): Ticket => (ticket + 1) as Ticket;
/** `Retry-After` as the server sent it. Anything that is no finite number above zero is no time at all. */
export const toSeconds = (header: string | null): Seconds | null => {
  const value = header === null ? Number.NaN : Number(header);
  return Number.isFinite(value) && value > 0 ? (value as Seconds) : null;
};
/** Unsaved input belongs to a live scope. The sample has no such key, so nothing can leak into it. */
export const draftKey = (scope: LiveScope, key: IssueKey): DraftKey => `${scope.kind}:${scope.id}/${key}` as DraftKey;
export const isSameScope = (a: Scope | null, b: Scope | null): boolean => (a === null || b === null ? a === b
  : a.kind === b.kind && (a.kind === 'sample' || (b.kind !== 'sample' && a.id === b.id)));
export const assertNever = (value: never): never => { throw new Error(`unhandled ${JSON.stringify(value)}`); };
// This file may cast and may write a type predicate. Everything else stays forbidden here too.
export const i1 = () => import('valibot'); // expect: no-restricted-syntax
export const i2 = (el: Element, name: string) => Reflect.get(el, name === '' ? 'innerHTML' : name) as unknown; // expect: no-restricted-globals, no-restricted-syntax
export const i3 = (el: Element) => { el.setAttribute('onclick', 'x'); }; // expect: no-restricted-syntax
declare const Date: { now(): number }; // expect: no-restricted-syntax, @typescript-eslint/method-signature-style, no-restricted-syntax
export const i4 = () => Date.now(); // expect: no-restricted-syntax
import * as v from 'valibot'; // expect: @typescript-eslint/no-restricted-imports
export const i5 = v.string();
export const i6 = () => performance.now(); // expect: no-restricted-globals
export type I7 = { put(value: IssueKey): void }; // expect: @typescript-eslint/method-signature-style
declare global { var i8: IssueKey; } // expect: no-restricted-syntax
