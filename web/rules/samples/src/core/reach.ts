// What core reaches without a static import, or with a name that the rules did not know.
export const r1 = () => import('valibot'); // expect: no-restricted-syntax
export const r2 = () => import('node:fs'); // expect: import/no-nodejs-modules, no-restricted-syntax
export const r3 = (): unknown => Reflect.construct(Function, ['return 1']); // expect: no-restricted-globals, no-restricted-globals
export const r4 = () => new Intl.DateTimeFormat('ko').format(); // expect: no-restricted-globals, no-restricted-syntax
export const r5 = () => new Intl.DateTimeFormat('ko').format(undefined); // expect: no-restricted-globals
export const r6 = (none: []) => new Intl.DateTimeFormat('ko').format(...none); // expect: no-restricted-globals
export const r7 = () => new Intl.DateTimeFormat('ko').resolvedOptions().timeZone; // expect: no-restricted-globals
const { DateTimeFormat } = Intl; // expect: no-restricted-syntax, no-restricted-globals
const late = new DateTimeFormat('ko');
export const r8 = () => late.format.bind(late)(); // expect: @typescript-eslint/no-deprecated
export const r9 = () => Math.sumPrecise([1, 2]); // expect: no-restricted-properties
export const r10 = () => self; // expect: no-restricted-globals
const dice = Math; // expect: no-restricted-syntax
export const r11 = () => dice.random(); // expect: no-restricted-properties
const { random } = Math; // expect: no-restricted-properties
export const r12 = random;
export const r13 = () => Atomics; // expect: no-restricted-globals
export const legal = (3).toLocaleString('ko');
