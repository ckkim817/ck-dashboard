import type { DraftKey, IssueKey, Ticket } from '../core/ids.ts';
import { send } from '../transport/more.ts'; // expect: import/no-restricted-paths
import * as v from 'valibot'; // expect: @typescript-eslint/no-restricted-imports, import/no-restricted-paths, unicorn/prefer-export-from
declare const text: string; // expect: no-restricted-syntax
export type Up = 'up';
export const b1 = (n: number) => n as Ticket; // expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand
export const b2 = (t: string) => t as DraftKey; // expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand
export const b3 = (t: string): t is IssueKey => t !== ''; // expect: no-restricted-syntax
export const raw: unknown = JSON.parse(text); const carrier: PropertyDescriptor = {}; // carrier.value is any
export const u1 = carrier.value; // expect: @typescript-eslint/no-unsafe-assignment
export const u2 = (): string => carrier.value; // expect: @typescript-eslint/no-unsafe-return
export const u3 = (): void => { carrier.value(); }; // expect: @typescript-eslint/no-unsafe-call
export const u4 = (): void => { send(carrier.value); }; // expect: @typescript-eslint/no-unsafe-argument
export const u5 = (): boolean => Boolean(carrier.value.ok); // expect: @typescript-eslint/no-unsafe-member-access
type K = 'a' | 'b' | 'c';
export const d1 = (k: K): number => {
  switch (k) { case 'a': return 1; default: return 0; } // expect: @typescript-eslint/switch-exhaustiveness-check
};
export const used = v; // expect: no-restricted-syntax
