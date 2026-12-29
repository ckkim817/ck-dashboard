// What a machine answers here depends on its language: 1,234.5 in en_US, 1.234,5 in de_DE. Written out, it is the same everywhere.
export const legal = (n: number): string => n.toLocaleString('ko');
export const legal2 = (a: string, b: string): number => a.localeCompare(b, 'ko') || Number(a.toLocaleUpperCase('ko') < b.toLocaleLowerCase('ko'));
export const l1 = (n: number): string => n.toLocaleString(); // expect: no-restricted-syntax
export const l2 = (n: number): string => n.toLocaleString(undefined); // expect: no-restricted-syntax
export const l3 = (n: number): string => n.toLocaleString([]); // expect: no-restricted-syntax
export const l4 = (list: readonly number[]): string => list.toLocaleString(); // expect: no-restricted-syntax
export const l5 = (text: string): string => text.toLocaleUpperCase() + text.toLocaleLowerCase(); // expect: no-restricted-syntax, no-restricted-syntax
export const l6 = (a: string, b: string): number => a.localeCompare(b); // expect: no-restricted-syntax
export const l7 = (a: string, b: string): number => a.localeCompare(b, undefined); // expect: no-restricted-syntax
export const l8 = (at: Date): string => at.toLocaleDateString('ko') + at.toLocaleTimeString('ko'); // expect: no-restricted-syntax
export const l9 = (n: number): string => Number.prototype.toLocaleString.call(n); // expect: no-restricted-properties, @typescript-eslint/no-deprecated, no-restricted-syntax
export const l10 = (list: readonly string[]) => list.map(String.prototype.localeCompare, 'b'); // expect: no-restricted-properties, no-restricted-syntax
const { localeCompare } = ''; // expect: no-restricted-syntax
const { toLocaleString: spell } = 1; // expect: no-restricted-syntax
export const l11 = (a: string): number => localeCompare.call(a, spell.call(1)); // expect: @typescript-eslint/no-deprecated, @typescript-eslint/no-deprecated
export const l12 = (list: readonly number[]): string => list['toLocaleString'](); // expect: @typescript-eslint/dot-notation, no-restricted-syntax
export const l13 = ['toLocaleString', 'localeCompare', `toLocaleString`, `localeCompare`]; // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
