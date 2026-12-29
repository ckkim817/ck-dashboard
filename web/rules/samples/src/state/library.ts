// TypeScript's library says `any` in all of these places, rules/library.d.ts says `unknown`. With `any` each line compiled, and no rule said a word.
import type { IssueKey } from '../core/ids.ts';
interface Named { readonly name: string }
type Keys = readonly IssueKey[]; type Pairs = readonly (readonly [string, IssueKey])[]; type Table = ReadonlyMap<number, IssueKey>;
export const l1 = (x: unknown): Keys => { if (!Array.isArray(x)) return []; const keys: Keys = x; return keys; }; // expect: typescript/TS2322
export const l2 = (): Keys => { const keys: Keys = [JSON.parse('1')]; return keys; }; // expect: typescript/TS2322
export const l3 = (x: Named): Keys => { const keys: Keys = Object.values(x); return keys; }; // expect: typescript/TS2322
export const l4 = (x: Named): Pairs => { const pairs: Pairs = Object.entries(x); return pairs; }; // expect: typescript/TS2322
export const l5 = (raw: string): Table => { const all = new Map(); all.set(1, raw); const keys: Table = all; return keys; }; // expect: typescript/TS2322
export const l6 = (raw: string): ReadonlySet<IssueKey> => { const all = new Set(); all.add(raw); const keys: ReadonlySet<IssueKey> = all; return keys; }; // expect: typescript/TS2322
export const l7 = (at: object): Pick<WeakMap<object, IssueKey>, 'get'> => { const all = new WeakMap(); all.set(at, 'x'); const keys: Pick<WeakMap<object, IssueKey>, 'get'> = all; return keys; }; // expect: typescript/TS2322
export const l8 = (): Keys => { const all = new Array(1); const keys: Keys = all; return keys; }; // expect: typescript/TS2322
export const l9 = (): Keys => { const all = Array(1); const keys: Keys = all; return keys; }; // expect: typescript/TS2322
export const l10 = (): Keys => { const keys: Keys = [Object.create(null)]; return keys; }; // expect: typescript/TS2322
export const l11 = (): Keys => { const keys: Keys = [Object.getPrototypeOf({})]; return keys; }; // expect: typescript/TS2322
export const l12 = async (answer: Response): Promise<Keys> => { const keys: Keys = [await answer.json()]; return keys; }; // expect: typescript/TS2322
export const legal = (x: Readonly<Record<string, number>>, y: unknown, z: string | readonly string[], w: IssueKey | IssueKey[]) => [
  Object.values(x).map((n) => n + 1), Object.entries(x).map(([name, n]) => name.repeat(n)), Array.isArray(z) ? z.join() : z.trim(), Array.isArray(y) ? y.length : 0, Array.isArray(w) ? w.length : w.trim(),
  new Map([[1, 'a']]).get(1)?.trim(), new Set(['a']).has('a'), new Map<string, number>().size, new Set<string>().size, new Array<number>(3).fill(0), Object.values(['a']).map((a) => a.trim()), JSON.parse('1') === 1,
];
export const l13 = (pairs: readonly (readonly string[])[]): Keys => { const keys: Keys = [Object.fromEntries(pairs)]; return keys; }; // expect: typescript/TS2322
export const l14 = (x: unknown): Keys => { if (!(x instanceof Array)) return []; const keys: Keys = x; return keys; }; // expect: typescript/TS2322
export const l15 = (x: unknown): Table | null => { if (!(x instanceof Map)) return null; const keys: Table = x; return keys; }; // expect: typescript/TS2322
export const l16 = (x: unknown): ReadonlySet<IssueKey> | null => { if (!(x instanceof Set)) return null; const keys: ReadonlySet<IssueKey> = x; return keys; }; // expect: typescript/TS2322
export const l17 = (x: unknown): PromiseLike<IssueKey> | null => { if (!(x instanceof Promise)) return null; const key: PromiseLike<IssueKey> = x; return key; }; // expect: typescript/TS2322
export const l18 = (x: unknown): Iterable<IssueKey> | null => { if (!(x instanceof Iterator)) return null; const keys: Iterable<IssueKey> = x; return keys; }; // expect: typescript/TS2322
export const legalToo = (a: Map<string, number> | null, b: Set<string> | string, c: Promise<number> | number, d: readonly string[] | string) => [
  a instanceof Map ? a.get('x')?.toFixed() : 0, b instanceof Set ? b.has('x') : b.trim(), c instanceof Promise ? c.then((n) => n.toFixed()) : c.toFixed(), d instanceof Array ? d.map((x) => x.trim()) : d,
  Object.fromEntries([['a', 1]])['a']?.toFixed(), { b: 1, ...Object.fromEntries(['c'].map((x) => [x, x.length])) },
];
const give = (_all: string, key: IssueKey) => key; const call = (key: IssueKey) => key; const named = (_all: string, ...groups: string[]) => groups.join(''); const placed = (_all: string, at: number) => String(at);
export const l19 = (raw: string) => raw.replace(/(.)/, give); // expect: @typescript-eslint/no-deprecated
export const l20 = (raw: string) => raw.replaceAll(/(.)/g, give); // expect: @typescript-eslint/no-deprecated
export const l21 = (raw: string) => raw.replace('a', call); // expect: @typescript-eslint/no-deprecated
export const l22 = (raw: string) => /(.)/[Symbol.replace](raw, give); // expect: @typescript-eslint/no-deprecated
export const l23 = (raw: string) => raw.replace(/(a)|b/, (_all, one) => one.trim()); // expect: typescript/TS18048
export const l24 = (raw: string) => raw.replaceAll(/(a)|b/g, (_all, one) => one.trim()); // expect: typescript/TS18048
export const l25 = (raw: string, f: unknown = call): unknown => (typeof f === 'function' ? f.call(null, raw) : null); // expect: @typescript-eslint/no-deprecated
export const l26 = (raw: string, f: unknown = call): unknown => (typeof f === 'function' ? f.apply(null, [raw]) : null); // expect: @typescript-eslint/no-deprecated
export const l27 = (raw: string, f: unknown = call): unknown => (typeof f === 'function' ? f.bind(null, raw) : null); // expect: @typescript-eslint/no-deprecated
export const l28 = (raw: string): Keys => { const keys: Keys = [JSON.parse(raw, undefined)]; return keys; }; // expect: typescript/TS2322
export const l29 = (raw: string, given: { readonly by: (name: string, key: IssueKey) => unknown }): unknown => JSON.parse(raw, given.by); // expect: @typescript-eslint/no-deprecated
export const l30 = (value: unknown, given: { readonly by: (name: string, key: IssueKey) => unknown }) => JSON.stringify(value, given.by, 2); // expect: @typescript-eslint/no-deprecated
export const legalTexts = (text: string) => [
  text.replace('a', 'b'), text.replace(/a/, (all) => all.trim()), text.replace(/(a)(b)?/, (all, one) => one ?? all), text.replace(/(a)/, named), text.replace(/a/, placed), text.replaceAll('a', () => 'b'),
  text.replaceAll(/(a)/g, named), text.replaceAll(/a/g, placed), JSON.stringify(text), JSON.stringify([text], null, 2), JSON.stringify({ a: 1 }, ['a'] as const), JSON.parse(text) === null, JSON.parse(text, undefined) === null,
];
type Short = { readonly length: number }; const short = (raw: string): Short => [raw];
export const l31 = (raw: string): Keys => { const keys: Keys = Array.from(short(raw)); return keys; }; // expect: typescript/TS2322
export const l32 = (raw: string): Keys => Array.from(short(raw), (key: IssueKey) => key); // expect: @typescript-eslint/no-deprecated, typescript/TS2322
export const l33 = async (raw: string): Promise<Keys> => { const keys: Keys = await Array.fromAsync(short(raw)); return keys; }; // expect: typescript/TS2322
export const l34 = async (raw: string): Promise<Keys> => await Array.fromAsync(short(raw), (key: IssueKey) => key); // expect: @typescript-eslint/no-deprecated, typescript/TS2322
export const legalLists = (keys: ReadonlySet<IssueKey>, wait: readonly Promise<number>[]) => [
  Array.from(keys, (key) => key.length), Array.from({ length: 3 }, (_, at) => at), Array.from('text').map((x) => x.trim()), Array.from(keys, (text: string) => text.trim()), Array.fromAsync(wait).then((all) => all.map((n) => n.toFixed())), Array.fromAsync(wait, (n) => n.toFixed()),
];
const none: Keys = [];
export const l35 = (raw: string): unknown => none.slice.call([raw]); // expect: @typescript-eslint/no-deprecated
export const l36 = (raw: string): unknown => none.slice.apply([raw]); // expect: @typescript-eslint/no-deprecated
export const l37 = (raw: string): unknown => none.slice.bind([raw]); // expect: @typescript-eslint/no-deprecated
export const legalNull = (key: IssueKey) => [call.call(null, key), call.apply(null, [key]), call.bind(null, key)(), call.bind(null)(key)];
