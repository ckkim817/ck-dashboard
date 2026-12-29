// A type predicate is a cast in disguise, whatever name it uses.
import type * as Ids from '../core/ids.ts';
import type { IssueKey, IssueKey as Renamed } from '../core/ids.ts';
type Alias = IssueKey;
export const g1 = (x: string): x is Alias => x !== ''; // expect: no-restricted-syntax
export const g2 = (x: string): x is Ids.IssueKey => x !== ''; // expect: no-restricted-syntax
export const g3 = (x: string): x is Renamed => x !== ''; // expect: no-restricted-syntax
export function g4(x: string): asserts x is IssueKey { if (x === '') throw new Error(x); } // expect: no-restricted-syntax
export type G5 = (x: string) => x is IssueKey; // expect: no-restricted-syntax
export type G6 = { ok(x: string): x is IssueKey }; // expect: @typescript-eslint/method-signature-style, no-restricted-syntax
function turn(x: string): IssueKey; // expect: no-restricted-syntax
function turn(x: string): string { return x; }
export const g7 = turn('');
export class G8 { turn(x: string): IssueKey; turn(x: string): string { return x; } } // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export const g9 = <T,>(x: unknown): T => x as T; // expect: @typescript-eslint/no-unsafe-type-assertion
export const g10 = (x: string): IssueKey => <IssueKey>x; // expect: @typescript-eslint/no-unsafe-type-assertion, bun/no-cast-to-brand, typescript/TS1294
export const g11 = (x: PropertyDescriptor): IssueKey => x.value; // expect: @typescript-eslint/no-unsafe-return
let g12!: IssueKey; // expect: no-restricted-syntax
export const readG12 = (): IssueKey => g12;
export class G13 { key!: IssueKey; } // expect: no-restricted-syntax, no-restricted-syntax
export class G14 { declare key: IssueKey; } // expect: no-restricted-syntax, no-restricted-syntax
export class G15 { readonly key: IssueKey; constructor(key: IssueKey) { this.key = key; } } // expect: no-restricted-syntax, no-restricted-syntax
