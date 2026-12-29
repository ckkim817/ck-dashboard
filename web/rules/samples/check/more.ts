// check/ may use Node, the DOM of a test page and plain test names. The rest of the common list holds.
import { readFileSync } from 'node:fs';
export const m1 = (t: string): t is 'a' => t === 'a'; // expect: no-restricted-syntax
export const m2 = (): unknown => Reflect.construct(Function, ['return 1']); // expect: no-restricted-globals
export const m3 = (): unknown => require('node:fs'); // expect: @typescript-eslint/no-require-imports
export const m4 = () => Math.sumPrecise([1]); // expect: no-restricted-properties
export const m5 = 'a%2014%b'; // expect: bun/no-restricted-text
export const m6 = 1; // prettier-ignore expect: bun/no-restricted-text
export const m7 = 'a%200B%b'; // expect: bun/no-restricted-text
export const legal = ['저장한다', '틀린 키는 거절한다', readFileSync, document.createElement];
export const legalToo = [Reflect.ownKeys({}), new Proxy({}, {}), Object.assign({}, { a: 1 }), { put(value: string) { return value; } }];
declare global { var ckProbe: string | undefined; }
export const legalTypes = (wait: NodeJS.Timeout, init: RequestInit, code: BufferEncoding): unknown[] => [wait, init, code, globalThis.ckProbe, ckProbe];
