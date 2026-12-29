// scripts/ may import by a computed name and build the forbidden characters from their numbers.
import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
export const m1 = /[\u2013\u2014\u00b7]/; // expect: bun/no-restricted-text, bun/no-restricted-text, bun/no-restricted-text
export const m2 = new RegExp('[\\u2013\\u2014]'); // expect: bun/no-restricted-text, bun/no-restricted-text
export const m3 = () => new Function('return 1'); // expect: no-new-func, no-restricted-globals
export const m4 = 1; // eslint-disable-line expect: bun/no-restricted-text
export const legal = [new RegExp(`[${String.fromCodePoint(0x2013, 0x2014, 0xb7)}]`, 'u'), '저장한다', readFileSync, fc.nat, () => import('react')];
export const m5 = () => procss.exit(1); // expect: no-undef
export const legalToo = [Reflect.ownKeys(process.env), new Proxy({}, {}), Object.assign({}, { a: 1 }), globalThis.document, fetch];
export const legalLater = (wait) => wait.catch((error) => error).then(null, (error) => error);
