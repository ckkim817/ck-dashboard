import type { IssueKey, Seconds } from '../core/ids.ts';
export const b1 = (text: string) => text as IssueKey; // B1 brand cast expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand
export const b2 = (list: string[]) => list as IssueKey[]; // B2 brand cast of a list expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand
export const b3 = (n: number) => n as Seconds; // B3 brand cast of a number expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand
type Alias = IssueKey; export const b4 = (text: string) => text as Alias; // B4 through an alias expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand
export const b5 = (text: string): text is IssueKey => text !== ''; // B5 through a type guard expect: no-restricted-syntax
