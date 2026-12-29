// Ways to a key without `as`, `any` or `!`. Every line worked before its rule was there, and Node ran most of them.
import type { IssueKey } from '../core/ids.ts';
export interface F1<T> { put(value: T): void } // expect: @typescript-eslint/method-signature-style
export type F2<T> = { put(value: T): void }; // expect: @typescript-eslint/method-signature-style
declare namespace Fake { export const forged: IssueKey; } // expect: no-restricted-syntax
declare global { var forgedKey: IssueKey; } // expect: no-restricted-syntax
declare global { interface EvalErrorConstructor { <T>(value: unknown): T } } // expect: no-restricted-syntax
declare module './open.ts' { export const z: IssueKey; } // expect: no-restricted-syntax
declare const mark: unique symbol, forged: IssueKey; // expect: no-restricted-syntax
declare const inner: IssueKey & { readonly mark: unique symbol }; // expect: no-restricted-syntax
declare enum Kinds { a } // expect: no-restricted-syntax
export const f3 = () => [Fake.forged, forgedKey, mark, forged, inner, Kinds.a];
export class F4 { put(value: IssueKey): void { void value; } } // expect: no-restricted-syntax, no-restricted-syntax
export abstract class F5 { abstract put(value: IssueKey): void; } // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export class F6 { set key(value: IssueKey) { void value; } } // expect: no-restricted-syntax, no-restricted-syntax
export const f7 = { set key(value: IssueKey) { void value; } }; // expect: no-restricted-syntax
export interface F8 { readonly key: IssueKey } // expect: @typescript-eslint/no-unsafe-declaration-merging
export class F8 {} // expect: @typescript-eslint/no-unsafe-declaration-merging, no-restricted-syntax
export const f9 = (wait: Promise<string>) => wait.catch((key: IssueKey) => key); // expect: @typescript-eslint/use-unknown-in-catch-callback-variable
export const f10 = (wait: Promise<string>) => wait.then(null, (key: IssueKey) => key); // expect: @typescript-eslint/use-unknown-in-catch-callback-variable
export const f11 = (): unknown => JSON.parse('1', (_name, value: IssueKey) => value); // expect: @typescript-eslint/no-deprecated, typescript/TS7006
const each = (_name: string, value: IssueKey) => value;
export const f12 = () => JSON.stringify(1, each); // expect: @typescript-eslint/no-deprecated
export const f13: (text: string) => IssueKey = JSON.parse; // expect: @typescript-eslint/no-deprecated, no-restricted-syntax
export const f14 = (raw: string, key: IssueKey) => Object.defineProperty({ key }, 'key', { value: raw }).key; // expect: no-restricted-properties
export const f15 = (raw: string, key: IssueKey) => Object.defineProperties({ key }, { key: { value: raw } }).key; // expect: no-restricted-properties
export const f16 = (raw: string, key: IssueKey): IssueKey => Object.assign({ key }, { key: raw }).key; // expect: no-restricted-properties
export const f17 = (raw: string, box: { readonly key?: IssueKey }): unknown => Object.setPrototypeOf(box, { key: raw }); // expect: no-restricted-properties
export const f18 = (raw: string, key: IssueKey) => new Proxy({ key }, { get: () => raw }).key; // expect: no-restricted-globals
export const f19 = (raw: string, box: { key: IssueKey }) => Reflect.set(box, 'key', raw); // expect: no-restricted-globals
export type LegalSink<T> = { readonly put: (value: T) => void; readonly size: number };
declare const legalMark: unique symbol;
export type LegalBrand = string & { readonly [legalMark]: true };
export const legalBox = (key: IssueKey) => ({ key, put: (value: IssueKey): boolean => value === key, read: (): IssueKey => key, get text(): string { return key; }, size(): number { return key.length; } });
export const legal = [JSON.stringify(1), JSON.stringify(1, null, 2), JSON.stringify(1, undefined, 2), JSON.stringify({ a: 1 }, ['a']), JSON.parse('1') as unknown];
export const legalLater = (wait: Promise<string>) => wait.catch((error: unknown) => String(error)).then((text) => text.trim());
export type F20 = { get key(): IssueKey; set key(value: string) }; // expect: no-restricted-syntax
export interface F21 { get key(): IssueKey; set key(value: string) } // expect: no-restricted-syntax
export const F22 = class { readonly key: string = 'x'; }; // expect: no-restricted-syntax
export class F23 extends Error {} // expect: no-restricted-syntax
export const f24: Function = (key: IssueKey) => key; // expect: @typescript-eslint/no-unsafe-function-type
const give = (key: IssueKey) => key;
export const f25 = (wait: Promise<string>) => wait.catch(give); // expect: no-restricted-syntax
export const f26 = (wait: Promise<string>) => wait.then(null, give); // expect: no-restricted-syntax
export const f27 = give.call.call; // expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated
export const f28 = give.apply.apply; // expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated
export const f29 = give.bind.bind; // expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated
export const f30: (pairs: Iterable<readonly [string, string]>) => unknown = Object.fromEntries; // expect: no-restricted-syntax
export const f31 = { [Symbol.hasInstance]: () => true }; // expect: no-restricted-properties
export const f32 = function (this: { readonly key: string }) { return this.key; }; // expect: no-restricted-syntax
export const legalCalls = (at: { readonly x: number }, wait: Promise<string>, key: IssueKey) => [give.call(null, key), Object.fromEntries([['a', at.x]]), wait.then((x) => x), wait.then((x) => x, () => '')];
export const f33 = { put(value: IssueKey): void { void value; } }; // expect: no-restricted-syntax
export function f34(): unknown { return arguments; } // expect: prefer-rest-params
export const f35 = (wait: Promise<string>, both: readonly [(text: string) => string, (key: IssueKey) => IssueKey]) => wait.then(...both); // expect: no-restricted-syntax
interface Error { readonly key: IssueKey } // expect: no-restricted-syntax
type ErrorInfo = IssueKey; // expect: no-restricted-syntax
export const f36 = <Error,>(error: Error) => error; // expect: no-restricted-syntax
export const f37 = (error: Error, info: ErrorInfo): IssueKey => (error.key === '' ? info : error.key);
export const f38 = () => { class Error {} return Error; }; // expect: no-restricted-syntax, no-restricted-syntax
import type { Ticket as Error2, IssueKey as ErrorInfo2 } from '../core/ids.ts'; export type F39 = readonly [Error2, ErrorInfo2];
