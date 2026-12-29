declare const Date: { now(): number }; // expect: no-restricted-syntax, @typescript-eslint/method-signature-style, no-restricted-syntax
export const d1 = () => Date.now(); // expect: no-restricted-syntax
declare function fetch(path: string): Promise<unknown>; // expect: no-restricted-syntax
export const d2 = () => fetch('/api');
declare class Function { constructor(text: string); } // expect: no-restricted-syntax, no-restricted-syntax, no-restricted-syntax, no-restricted-syntax
export const d3 = () => new Function('return 1');
declare const mark: unique symbol;
export type Legal = string & { readonly [mark]: true };
